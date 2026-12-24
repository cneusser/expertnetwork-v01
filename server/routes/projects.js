/** Sprint 6 — Projekte, Matching-Vorschläge und Bewerbungs-Pipeline. */
const express = require('express');
const { z } = require('zod');
const { db } = require('../db/knex');
const { requireAuth, requireRole } = require('../middleware/auth');
const { computeMatch } = require('../utils/matching');
const { freshness } = require('../utils/freshness');
const absage = require('../utils/kandidatenabsage');
const { ersterFehler } = require('../utils/eingabefehler');

const router = express.Router();
router.use(requireAuth);

/**
 * v1.44.0 — Der Status bildet die ganze Strecke ab, nicht nur das Ende.
 *
 * vorgeschlagen → angefragt → interessiert (oder abgesagt) → vorgelegt →
 * im_gespraech → angeboten → besetzt (oder abgelehnt).
 *
 * "beworben" bleibt für den Fall, dass jemand sich selbst meldet. Die
 * Reihenfolge ist eine Richtung, kein Zwang: Wer jemanden ohne Vorabfrage
 * direkt vorlegen will, soll das können.
 */
const APP_STATUS = ['vorgeschlagen', 'beworben', 'angefragt', 'interessiert', 'abgesagt',
  'vorgelegt', 'im_gespraech', 'angeboten', 'abgelehnt', 'besetzt'];

const projectSchema = z.object({
  name: z.string().min(2).max(150),
  bewerbungsfrist: z.string().nullable().optional(),
  auslastung_prozent: z.number().int().min(10).max(100).nullable().optional(),
  remote_anteil: z.number().int().min(0).max(100).nullable().optional(),
  tagessatz_von_eur: z.number().int().positive().nullable().optional(),
  gebuehr_modell: z.enum(['gu_anteil', 'erfolg']).nullable().optional(),
  gebuehr_prozent: z.number().int().min(0).max(50).nullable().optional(),
  beschreibung: z.string().max(5000).nullable().optional(),
  budget_eur: z.number().int().positive().nullable().optional(),
  tagessatz_bis_eur: z.number().int().positive().nullable().optional(),
  start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  ende: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  ort: z.string().max(100).nullable().optional(),
  arbeitsmodell: z.enum(['remote', 'hybrid', 'vor_ort']).nullable().optional(),
  status: z.enum(['entwurf', 'eingereicht', 'offen', 'besetzt', 'geschlossen']).optional(),
  // v1.55.0: Obergrenze. Ein Projekt mit mehr als 200 Faehigkeiten gibt es
  // nicht; eine Liste mit hunderttausend Zahlen schon, wenn man sie laesst.
  skill_ids: z.array(z.number().int()).max(200).optional(),

  /*
   * v1.60.0 — Satz, Spesen und Termin als Felder.
   *
   * Der Kundensatz ist ausdrücklich der Kundensatz. Das Feld, in dem bei
   * v1.47.1 ein Stundensatz stand, hieß "Tagessatz" und sagte nicht, wessen.
   */
  satz_kunde_cent: z.number().int().min(0).max(100000000).nullable().optional(),
  satz_einheit: z.enum(['tag', 'stunde']).optional(),
  spesen_regel: z.enum(['frei', 'pauschale', 'nach_aufwand', 'im_satz']).nullable().optional(),
  spesen_hinweis: z.string().max(300).nullable().optional(),
  beratungstage: z.number().int().min(0).max(2000).nullable().optional(),
  interview_von: z.string().nullable().optional(),
  interview_bis: z.string().nullable().optional(),
  interview_hinweis: z.string().max(300).nullable().optional(),
});

/**
 * Was an den Sätzen eines Projekts auffällt.
 *
 * Wird beim Anlegen und Ändern zurückgegeben, nicht erst beim Vorlegen.
 * Der 210-Euro-Vorfall aus v1.47.1 wäre hier aufgefallen, zwei Schritte
 * bevor er bei einem Kunden ankam.
 */
function satzWarnungen(project) {
  const { warnungen } = require('../utils/satzrechnung');
  const { STANDARD_AUFSCHLAG } = require('../utils/vorlage');
  return warnungen({
    kundeCent: project.satz_kunde_cent,
    einheit: project.satz_einheit || 'tag',
    aufschlagProzent: STANDARD_AUFSCHLAG,
  });
}

async function expertMatchInput(expertId) {
  const [skills, latestAvail, latestRate, latestCv, takt] = await Promise.all([
    db('expert_skills').where({ expert_id: expertId }).pluck('skill_id'),
    db('availabilities').where({ expert_id: expertId }).orderBy('created_at', 'desc').first(),
    db('rates').where({ expert_id: expertId }).orderBy('created_at', 'desc').first(),
    db('documents').where({ expert_id: expertId, kategorie: 'cv' }).orderBy('uploaded_at', 'desc').first(),
    db('experts').where({ id: expertId }).select('id', 'rhythmus_tage').first(),
  ]);
  const f = freshness({
    availabilityConfirmedAt: latestAvail?.confirmed_at,
    rateCreatedAt: latestRate?.created_at,
    cvUploadedAt: latestCv?.uploaded_at,
    availability: latestAvail,
    experte: takt, // v1.53.0: sein Rhythmus entscheidet mit, ob die Angabe gilt
  });
  /*
   * v1.59.0 — Der Profiltext fürs Matching.
   *
   * Die Pflichtprüfung läuft gegen Text, nicht gegen Skill-IDs: "Zulassung
   * als Wirtschaftsprüfer" legt niemand als Skill an. Was zusammenkommt:
   * Berufsbezeichnung, Kurzprofil, die Namen der Skills und die Titel der
   * Projektreferenzen. Das ist alles, was über jemanden in Worten bekannt ist.
   */
  const [e, skillNamen, referenzen] = await Promise.all([
    db('experts').where({ id: expertId }).first(),
    db('expert_skills').join('skills', 'skills.id', 'expert_skills.skill_id')
      .where('expert_id', expertId).pluck('skills.name'),
    db('projektreferenzen').where({ expert_id: expertId })
      .select('titel', 'rolle', 'branche', 'ergebnis'),
  ]);
  const profilText = [
    e?.berufsbezeichnung, e?.kurzprofil,
    skillNamen.join(' '),
    referenzen.map((r) => [r.titel, r.rolle, r.branche, r.ergebnis].filter(Boolean).join(' ')).join(' '),
  ].filter(Boolean).join(' ').toLowerCase();

  return {
    expertSkillIds: skills, latestAvail, latestRate,
    freshnessScore: f.score, nichtBestaetigt: f.nichtBestaetigt, profilText,
  };
}

/* ---------------- Experte ---------------- */

/** Offene Projekte für Experten (mit eigenem Bewerbungsstatus). */
router.get('/offen', async (req, res) => {
  const expert = await db('experts').where({ user_id: req.user.id }).first();
  if (!expert) return res.status(404).json({ error: 'Kein Expertenprofil vorhanden' });
  const projects = await db('projects').where({ tenant_id: req.user.tenantId, status: 'offen' }).orderBy('start');
  const out = [];
  for (const p of projects) {
    const skills = await db('project_skills').join('skills', 'skills.id', 'project_skills.skill_id')
      .where('project_id', p.id).select('skills.id', 'skills.name');
    const app = await db('applications').where({ project_id: p.id, expert_id: expert.id }).first();
    out.push({ ...p, budget_eur: undefined, skills, application: app ? { status: app.status } : null });
  }
  res.json({ projects: out });
});

/** Bewerbung (Experte). */
router.post('/:id(\\d+)/apply', async (req, res) => {
  const expert = await db('experts').where({ user_id: req.user.id }).first();
  if (!expert) return res.status(404).json({ error: 'Kein Expertenprofil vorhanden' });
  const project = await db('projects').where({ id: Number(req.params.id), tenant_id: req.user.tenantId, status: 'offen' }).first();
  if (!project) return res.status(404).json({ error: 'Projekt nicht gefunden oder nicht offen' });
  if (project.bewerbungsfrist && new Date(project.bewerbungsfrist) < new Date()) {
    return res.status(400).json({ error: 'Die Bewerbungsfrist ist abgelaufen.' });
  }
  const nachricht = String(req.body?.nachricht || '').slice(0, 2000);

  const projectSkillIds = await db('project_skills').where({ project_id: project.id }).pluck('skill_id');
  const match = computeMatch({ project, projectSkillIds, ...(await expertMatchInput(expert.id)) });

  const existing = await db('applications').where({ project_id: project.id, expert_id: expert.id }).first();
  if (existing) {
    if (!['vorgeschlagen'].includes(existing.status)) {
      return res.status(409).json({ error: 'Bewerbung existiert bereits' });
    }
    await db('applications').where({ id: existing.id }).update({ status: 'beworben', nachricht, updated_at: db.fn.now(), stage_changed_at: db.fn.now() });
  } else {
    await db('applications').insert({
      tenant_id: req.user.tenantId,
      project_id: project.id,
      expert_id: expert.id,
      status: 'beworben',
      matching_score: match.score,
      begruendung: match.begruendung,
      nachricht,
    });
  }
  await req.audit({ action: 'application.apply', resource: 'applications', resourceId: project.id, newValue: { projekt: project.name } });
  res.locals.auditLogged = true;
  res.status(201).json({ ok: true, message: 'Bewerbung eingegangen — die Phalanx GmbH meldet sich bei Ihnen.' });
});

/** Meine Bewerbungen (Experte) — Historie inkl. Projekt und Frist. */
router.get('/meine-bewerbungen', async (req, res) => {
  const expert = await db('experts').where({ user_id: req.user.id }).first();
  if (!expert) return res.status(404).json({ error: 'Kein Expertenprofil vorhanden' });
  const rows = await db('applications as a')
    .join('projects as p', 'p.id', 'a.project_id')
    .where('a.expert_id', expert.id)
    .select('a.id', 'a.status', 'a.created_at', 'a.updated_at', 'a.absage_verschickt_am',
      'p.name', 'p.referenz', 'p.bewerbungsfrist')
    .orderBy('a.created_at', 'desc');

  /**
   * v1.52.0 — Niemand erfährt seine Absage aus einer Tabelle.
   *
   * Patrick Scheerer schrieb: "im System steht mittlerweile eine Absage,
   * was sehr schade wäre." Er hatte recht, und die Reihenfolge war falsch.
   * Der Stand stand da, die Nachricht war nicht geschrieben.
   *
   * Solange die Absage nicht hinaus ist, zeigen wir hier "in Prüfung".
   * Das ist nicht geschönt, sondern genau die Lage: Die Entscheidung ist
   * intern gefallen, mitgeteilt wurde sie nicht. Wer das liest, weiß
   * weder zu viel noch zu wenig.
   *
   * Der Nebeneffekt ist gewollt: Eine Absage, die hier verborgen bleibt,
   * steht dir auf der Liste der offenen Absagen und geht dir auf die
   * Nerven, bis du sie schreibst.
   */
  const bewerbungen = rows.map(({ absage_verschickt_am: raus, ...b }) => ({
    ...b,
    status: b.status === 'abgelehnt' && !raus ? 'in_pruefung' : b.status,
  }));

  res.json({ bewerbungen });
});

/** Bewerbung zurückziehen (Experte). */
router.post('/bewerbungen/:appId(\\d+)/zurueckziehen', async (req, res) => {
  const expert = await db('experts').where({ user_id: req.user.id }).first();
  if (!expert) return res.status(404).json({ error: 'Kein Expertenprofil vorhanden' });
  const app1 = await db('applications').where({ id: Number(req.params.appId), expert_id: expert.id }).first();
  if (!app1) return res.status(404).json({ error: 'Bewerbung nicht gefunden' });
  if (['besetzt', 'abgelehnt'].includes(app1.status)) return res.status(400).json({ error: 'Nicht mehr zurückziehbar' });
  await db('applications').where({ id: app1.id }).update({ status: 'zurueckgezogen', updated_at: db.fn.now(), stage_changed_at: db.fn.now() });
  await req.audit({ action: 'application.withdraw', resource: 'applications', resourceId: app1.id });
  res.locals.auditLogged = true;
  res.json({ ok: true, message: 'Bewerbung zurückgezogen.' });
});

/* ---------------- Admin ---------------- */

/**
 * v1.7.0 — Funnel: alle Experten-Projekt-Paare nach Pipeline-Status gruppiert
 * (inkl. Freigaben an Kunden aus project_releases).
 */
router.get('/funnel', requireRole('admin'), async (req, res) => {
  const rows = await db('applications as a')
    .join('projects as p', 'p.id', 'a.project_id')
    .join('experts as e', 'e.id', 'a.expert_id')
    .where('p.tenant_id', req.user.tenantId)
    .whereNotIn('p.status', ['geschlossen'])
    .select('a.id', 'a.status', 'a.matching_score', 'a.updated_at', 'a.stage_changed_at', 'a.next_step',
      'p.id as project_id', 'p.name as projekt', 'p.referenz',
      'e.id as expert_id', 'e.vorname', 'e.nachname', 'e.berufsbezeichnung')
    .orderBy('a.updated_at', 'desc');
  const releases = await db('project_releases as r')
    .join('projects as p', 'p.id', 'r.project_id')
    .join('experts as e', 'e.id', 'r.expert_id')
    .where('p.tenant_id', req.user.tenantId)
    .select('r.project_id', 'r.expert_id', 'p.name as projekt', 'p.referenz',
      'e.vorname', 'e.nachname', 'e.berufsbezeichnung', 'r.created_at');
  const stufen = ['vorgeschlagen', 'beworben', 'angefragt', 'interessiert', 'vorgelegt',
    'im_gespraech', 'angeboten', 'besetzt', 'abgesagt', 'abgelehnt', 'zurueckgezogen'];
  const STAGNANT_TAGE = 30; // Capitalmatch-Regel: laufende Vorgaenge ohne Bewegung markieren
  const funnel = Object.fromEntries(stufen.map((s) => [s, []]));
  const now = Date.now();
  for (const r of rows) {
    const seit = r.stage_changed_at ? new Date(r.stage_changed_at).getTime() : now;
    const tage_in_stufe = Math.max(0, Math.floor((now - seit) / 86400000));
    const laufend = ['vorgeschlagen', 'beworben', 'angefragt', 'interessiert', 'vorgelegt',
      'im_gespraech', 'angeboten'].includes(r.status);
    (funnel[r.status] = funnel[r.status] || []).push({
      ...r, tage_in_stufe, stagnant: laufend && tage_in_stufe > STAGNANT_TAGE,
    });
  }
  // Conversion: wie viele haben Stufe X erreicht (Reihenfolge bis 'besetzt')
  const reihenfolge = ['vorgeschlagen', 'angefragt', 'interessiert', 'vorgelegt',
    'im_gespraech', 'angeboten', 'besetzt'];
  const counts = Object.fromEntries(stufen.map((s) => [s, funnel[s].length]));
  const reached = {};
  reihenfolge.forEach((s, i) => {
    reached[s] = rows.filter((r) => {
      const idx = reihenfolge.indexOf(r.status);
      return idx >= i; // abgelehnt/zurueckgezogen zaehlen nicht als erreicht
    }).length;
  });
  res.json({ funnel, freigegeben_an_kunden: releases, stufen, counts, reached, stagnant_tage: STAGNANT_TAGE });
});

/** v1.12.0 — Funnel-Board: Statuswechsel + naechster Schritt an der Bewerbung. */
router.post('/funnel/:appId(\\d+)', requireRole('admin'), async (req, res) => {
  const app1 = await db('applications').where({ id: Number(req.params.appId), tenant_id: req.user.tenantId }).first();
  if (!app1) return res.status(404).json({ error: 'Eintrag nicht gefunden' });
  const updates = {};
  if (req.body?.status !== undefined) {
    if (!APP_STATUS.concat('zurueckgezogen').includes(String(req.body.status))) {
      return res.status(400).json({ error: 'Ungültiger Status' });
    }
    updates.status = String(req.body.status);
    updates.stage_changed_at = db.fn.now();
  }
  if (req.body?.next_step !== undefined) updates.next_step = String(req.body.next_step || '').slice(0, 200) || null;
  if (!Object.keys(updates).length) return res.status(400).json({ error: 'Nichts zu ändern' });
  updates.updated_at = db.fn.now();
  await db('applications').where({ id: app1.id }).update(updates);
  await req.audit({ action: 'funnel.update', resource: 'applications', resourceId: app1.id, oldValue: { status: app1.status }, newValue: updates });
  res.locals.auditLogged = true;

  /**
   * v1.52.0 — Wer gerade abgelehnt wurde, soll es von dir hören.
   *
   * Es geht nichts von allein raus: Die Antwort sagt nur, dass eine Absage
   * fällig ist, und liefert den Text gleich mit, damit die Oberfläche ihn
   * zeigen kann. Entscheiden tust du.
   *
   * Nur beim Wechsel AUF abgelehnt. Wer schon abgelehnt war und es bleibt,
   * bekommt keine zweite Frage gestellt.
   */
  let faellig = null;
  if (updates.status === 'abgelehnt' && app1.status !== 'abgelehnt') {
    const e = await db('experts').where({ id: app1.expert_id }).first();
    const pr = await db('projects').where({ id: app1.project_id }).first();
    const entwurf = await absage.textBauen(req.user.tenantId, {
      vorname: e?.vorname, projektName: pr?.name,
    });
    faellig = {
      person: `${e?.vorname || ''} ${e?.nachname || ''}`.trim(),
      hat_mail: Boolean(e?.email),
      schon_draussen: Boolean(app1.absage_verschickt_am),
      betreff: entwurf.subject,
      text: entwurf.text,
    };
  }

  res.json({ ok: true, absage_faellig: faellig });
});

/**
 * Die Absage an einen Kandidaten aus der Pipeline verschicken.
 *
 * `zusatz` ist freiwillig. Ohne ihn geht die kurze Fassung raus, und die
 * ist meistens die richtige: Eine Absage, die sich lange erklärt, liest
 * sich wie eine Rechtfertigung.
 */
router.post('/funnel/:appId(\\d+)/absage', requireRole('admin'), async (req, res) => {
  const r = await absage.verschicke(db, {
    applicationId: Number(req.params.appId),
    tenantId: req.user.tenantId,
    zusatz: req.body?.zusatz || null,
  });

  if (!r.ok) {
    const texte = {
      nicht_gefunden: [404, 'Eintrag nicht gefunden'],
      kein_absagestand: [400, 'Dieser Kandidat steht nicht auf abgelehnt.'],
      schon_draussen: [409, 'Diese Absage ist schon raus.'],
      keine_mail: [400, `${r.person} hat keine Mailadresse hinterlegt. Bitte persönlich absagen.`],
    };
    const [code, text] = texte[r.grund] || [400, 'Absage nicht möglich'];
    return res.status(code).json({ error: text });
  }

  await req.audit({
    action: 'kandidat.abgesagt', resource: 'expert', resourceId: r.expertId,
    newValue: { projekt: r.projekt, weg: 'pipeline', mit_zusatz: Boolean(req.body?.zusatz) },
  });
  res.locals.auditLogged = true;
  res.json({ ok: true, message: `Absage an ${r.person} verschickt.` });
});

/** Die Absage zurückhalten: Du sagst selbst ab, telefonisch oder im Termin. */
router.post('/funnel/:appId(\\d+)/absage-selbst', requireRole('admin'), async (req, res) => {
  const r = await absage.selbstErledigt(db, {
    applicationId: Number(req.params.appId), tenantId: req.user.tenantId,
  });
  if (!r.ok) return res.status(404).json({ error: 'Eintrag nicht gefunden' });
  res.json({ ok: true, message: 'Als erledigt vermerkt. Es geht keine Mail hinaus.' });
});

/** Alle Absagen, die noch hinausgehen müssen — über alle Projekte hinweg. */
router.get('/absagen/offen', requireRole('admin'), async (req, res) => {
  res.json({ absagen: await absage.offene(db, req.user.tenantId) });
});

/** v1.5.0 — Sammelprofil als PPTX (Admin): alle für das Projekt freigegebenen Profile. */
router.get('/:id(\\d+)/profile-pptx', requireRole('admin'), async (req, res) => {
  const project = await db('projects').where({ id: Number(req.params.id), tenant_id: req.user.tenantId }).first();
  if (!project) return res.status(404).json({ error: 'Projekt nicht gefunden' });
  const { releasedProfiles, ANSPRECHPARTNER } = require('../utils/profileData');
  const { buildProfilePptx } = require('../utils/profilePptx');
  const profiles = await releasedProfiles(project.id, { mitFoto: true });
  if (!profiles.length) return res.status(400).json({ error: 'Keine freigegebenen Profile — bitte zuerst Profile in der Pipeline freigeben.' });
  const buf = await buildProfilePptx({ projektName: project.name, referenz: project.referenz, profiles, ansprechpartner: ANSPRECHPARTNER });
  await req.audit({ action: 'project.pptx_export', resource: 'projects', resourceId: project.id, newValue: { profile: profiles.length } });
  res.locals.auditLogged = true;
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.presentationml.presentation');
  res.setHeader('Content-Disposition', `attachment; filename="Phalanx-Profile-${project.referenz || project.id}.pptx"`);
  res.send(buf);
});

router.get('/', requireRole('admin'), async (req, res) => {
  const projects = await db('projects').where({ tenant_id: req.user.tenantId }).orderBy('created_at', 'desc');
  const out = [];
  for (const p of projects) {
    const apps = await db('applications').where({ project_id: p.id });
    out.push({ ...p, bewerbungen: apps.filter((a) => a.status !== 'abgelehnt').length });
  }
  res.json({ projects: out });
});

router.post('/', requireRole('admin'), async (req, res) => {
  const parsed = projectSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: ersterFehler(parsed.error) });
  const { skill_ids = [], ...data } = parsed.data;
  const [project] = await db('projects')
    .insert({
      tenant_id: req.user.tenantId,
      created_by: req.user.id,
      referenz: 'PHX-' + require('crypto').randomBytes(2).toString('hex').toUpperCase(),
      ...data,
    })
    .returning('*');
  for (const sid of skill_ids) {
    await db('project_skills').insert({ project_id: project.id, skill_id: sid }).onConflict(['project_id', 'skill_id']).ignore();
  }
  await req.audit({ action: 'project.create', resource: 'projects', resourceId: project.id, newValue: { name: project.name } });
  res.locals.auditLogged = true;
  res.status(201).json({ ok: true, project, warnungen: satzWarnungen(project) });
});

router.get('/:id(\\d+)', requireRole('admin'), async (req, res) => {
  const project = await db('projects').where({ id: Number(req.params.id), tenant_id: req.user.tenantId }).first();
  if (!project) return res.status(404).json({ error: 'Projekt nicht gefunden' });
  const skills = await db('project_skills').join('skills', 'skills.id', 'project_skills.skill_id')
    .where('project_id', project.id).select('skills.id', 'skills.name', 'skills.kategorie');
  const projectSkillIds = skills.map((s) => s.id);

  const applications = await db('applications')
    .join('experts', 'experts.id', 'applications.expert_id')
    .where('applications.project_id', project.id)
    // v1.44.0: Die Mailadresse wird gebraucht, um zu zeigen, wer überhaupt
    // angefragt werden kann. applications.* bringt die Antwortfelder mit.
    .select('applications.*', 'experts.vorname', 'experts.nachname',
      'experts.berufsbezeichnung', 'experts.email');

  // Matching-Vorschläge: freigegebene Experten ohne Bewerbung, sortiert nach Score
  const appliedIds = applications.map((a) => a.expert_id);
  const blockedIds = await db('blocklist').where({ user_id: req.user.id }).pluck('expert_id');
  const excluded = [...appliedIds, ...blockedIds];
  const candidates = await db('experts')
    .where({ tenant_id: req.user.tenantId, status: 'freigegeben' })
    .whereNotIn('id', excluded.length ? excluded : [0]);
  const matches = [];
  for (const e of candidates) {
    const match = computeMatch({ project, projectSkillIds, ...(await expertMatchInput(e.id)) });
    matches.push({ expert: { id: e.id, vorname: e.vorname, nachname: e.nachname, berufsbezeichnung: e.berufsbezeichnung }, ...match });
  }
  /*
   * v1.59.0 — Ausgeschlossene nach unten, nicht hinaus.
   *
   * Wer eine Pflichtanforderung nicht erfüllt, steht nicht oben in der
   * Liste. Er verschwindet aber auch nicht: Mit dem Grund daneben kann man
   * sehen, dass "Zulassung als Wirtschaftsprüfer" drei gute Leute
   * aussortiert — und die Anforderung notfalls streichen.
   */
  matches.sort((a, b) => {
    if (a.ausgeschlossen !== b.ausgeschlossen) return a.ausgeschlossen ? 1 : -1;
    return b.score - a.score;
  });

  const releases = await db('project_releases').where({ project_id: project.id });
  const vendor = project.vendor_id ? await db('users').where({ id: project.vendor_id }).select('id', 'email').first() : null;
  res.json({
    project, skills, applications, matches, releases, vendor,
    // Damit die Oberfläche die Anforderungen zeigen kann, ohne sie selbst
    // aus dem JSON zu puhlen.
    anforderungen: {
      must: require('../utils/matching').alsListe(project.must_json),
      nice: require('../utils/matching').alsListe(project.nice_json),
    },
  });
});

router.put('/:id(\\d+)', requireRole('admin'), async (req, res) => {
  const parsed = projectSchema.partial().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Ungültige Angaben' });
  const project = await db('projects').where({ id: Number(req.params.id), tenant_id: req.user.tenantId }).first();
  if (!project) return res.status(404).json({ error: 'Projekt nicht gefunden' });
  const { skill_ids, ...data } = parsed.data;
  if (Object.keys(data).length) await db('projects').where({ id: project.id }).update(data);
  if (skill_ids) {
    await db('project_skills').where({ project_id: project.id }).delete();
    for (const sid of skill_ids) {
      await db('project_skills').insert({ project_id: project.id, skill_id: sid }).onConflict(['project_id', 'skill_id']).ignore();
    }
  }
  await req.audit({ action: 'project.update', resource: 'projects', resourceId: project.id, oldValue: { status: project.status }, newValue: data });
  res.locals.auditLogged = true;

  // v1.12.0 — Push-Matching: Projekt wird geoeffnet → passende Experten benachrichtigen
  if (data.status === 'offen' && project.status !== 'offen') {
    const aktuell = await db('projects').where({ id: project.id }).first();
    const { sendProjectMatchAlerts } = require('../utils/matchAlert');
    sendProjectMatchAlerts(aktuell).then((r) => {
      if (r.gesendet) console.log(`Match-Alerts fuer Projekt ${aktuell.referenz || aktuell.id}: ${r.gesendet} Mail(s)`);
    }).catch((e) => console.error('Match-Alerts:', e.message));
  }
  // v1.60.0: Auffälligkeiten am Satz zurückgeben, nicht erst beim Vorlegen.
  const aktualisiert = await db('projects').where({ id: project.id }).first();
  res.json({ ok: true, warnungen: satzWarnungen(aktualisiert) });
});

/** Kandidat in die Pipeline aufnehmen (Admin, aus den Matching-Vorschlägen). */
router.post('/:id(\\d+)/applications', requireRole('admin'), async (req, res) => {
  const project = await db('projects').where({ id: Number(req.params.id), tenant_id: req.user.tenantId }).first();
  if (!project) return res.status(404).json({ error: 'Projekt nicht gefunden' });
  const expert = await db('experts').where({ id: Number(req.body?.expert_id), tenant_id: req.user.tenantId }).first();
  if (!expert) return res.status(404).json({ error: 'Experte nicht gefunden' });
  const projectSkillIds = await db('project_skills').where({ project_id: project.id }).pluck('skill_id');
  const match = computeMatch({ project, projectSkillIds, ...(await expertMatchInput(expert.id)) });
  const [app] = await db('applications')
    .insert({
      tenant_id: req.user.tenantId,
      project_id: project.id,
      expert_id: expert.id,
      status: 'vorgeschlagen',
      matching_score: match.score,
      begruendung: match.begruendung,
    })
    .onConflict(['project_id', 'expert_id'])
    .ignore()
    .returning('*');
  if (!app) return res.status(409).json({ error: 'Bereits in der Pipeline' });
  await req.audit({ action: 'application.propose', resource: 'applications', resourceId: app.id, newValue: { expert: `${expert.vorname} ${expert.nachname}`, score: match.score } });
  res.locals.auditLogged = true;
  res.status(201).json({ ok: true, application: app });
});

/** Profil für den Kunden freigeben (Admin) — Standard: anonymisiert. */
router.post('/:id(\\d+)/releases', requireRole('admin'), async (req, res) => {
  const project = await db('projects').where({ id: Number(req.params.id), tenant_id: req.user.tenantId }).first();
  if (!project) return res.status(404).json({ error: 'Projekt nicht gefunden' });
  const expert = await db('experts').where({ id: Number(req.body?.expert_id), tenant_id: req.user.tenantId }).first();
  if (!expert) return res.status(404).json({ error: 'Experte nicht gefunden' });
  const anonymized = req.body?.anonymized !== false;
  const [release] = await db('project_releases')
    .insert({
      tenant_id: req.user.tenantId,
      project_id: project.id,
      expert_id: expert.id,
      anonymized,
      released_by: req.user.id,
    })
    .onConflict(['project_id', 'expert_id'])
    .merge({ anonymized })
    .returning('*');
  await req.audit({
    action: 'project.release',
    resource: 'project_releases',
    resourceId: release.id,
    newValue: { expert: `${expert.vorname} ${expert.nachname}`, anonymized },
  });
  res.locals.auditLogged = true;
  res.status(201).json({ ok: true, release });
});

/** Pipeline-Status ändern (Admin). */
router.put('/:id(\\d+)/applications/:appId(\\d+)', requireRole('admin'), async (req, res) => {
  const status = String(req.body?.status || '');
  if (!APP_STATUS.includes(status)) return res.status(400).json({ error: 'Ungültiger Status' });
  const app = await db('applications').where({ id: Number(req.params.appId), project_id: Number(req.params.id), tenant_id: req.user.tenantId }).first();
  if (!app) return res.status(404).json({ error: 'Bewerbung nicht gefunden' });
  await db('applications').where({ id: app.id }).update({ status, updated_at: db.fn.now(), stage_changed_at: db.fn.now() });
  await req.audit({ action: 'application.status', resource: 'applications', resourceId: app.id, oldValue: { status: app.status }, newValue: { status } });
  res.locals.auditLogged = true;

  // v1.52.0 — Derselbe Hinweis wie am Funnel-Board. Es gibt zwei Stellen,
  // an denen du den Stand änderst; eine davon stumm zu lassen hieße, dass
  // es vom Klickweg abhängt, ob der Kandidat etwas hört.
  let faellig = null;
  if (status === 'abgelehnt' && app.status !== 'abgelehnt') {
    const e = await db('experts').where({ id: app.expert_id }).first();
    const pr = await db('projects').where({ id: app.project_id }).first();
    const entwurf = await absage.textBauen(req.user.tenantId, { vorname: e?.vorname, projektName: pr?.name });
    faellig = {
      person: `${e?.vorname || ''} ${e?.nachname || ''}`.trim(),
      hat_mail: Boolean(e?.email),
      schon_draussen: Boolean(app.absage_verschickt_am),
      betreff: entwurf.subject,
      text: entwurf.text,
    };
  }
  res.json({ ok: true, absage_faellig: faellig });
});

/** v1.2.0 — Hidden-Links (Admin): erzeugen, auflisten, widerrufen. */
router.get('/:id(\\d+)/share', requireRole('admin'), async (req, res) => {
  const links = await db('share_links').where({ project_id: Number(req.params.id), tenant_id: req.user.tenantId }).orderBy('created_at', 'desc');
  res.json({ links });
});

router.post('/:id(\\d+)/share', requireRole('admin'), async (req, res) => {
  const project = await db('projects').where({ id: Number(req.params.id), tenant_id: req.user.tenantId }).first();
  if (!project) return res.status(404).json({ error: 'Projekt nicht gefunden' });
  const tage = Math.min(Math.max(Number(req.body?.gueltig_tage) || 30, 1), 180);
  const token = require('crypto').randomBytes(16).toString('hex');
  const [link] = await db('share_links').insert({
    tenant_id: req.user.tenantId,
    project_id: project.id,
    token,
    expires_at: new Date(Date.now() + tage * 86400000),
    created_by: req.user.id,
  }).returning('*');
  await req.audit({ action: 'share.create', resource: 'share_links', resourceId: link.id, newValue: { projekt: project.referenz, tage } });
  res.locals.auditLogged = true;
  res.status(201).json({ ok: true, link });
});

router.delete('/:id(\\d+)/share/:linkId(\\d+)', requireRole('admin'), async (req, res) => {
  const link = await db('share_links').where({ id: Number(req.params.linkId), project_id: Number(req.params.id), tenant_id: req.user.tenantId }).first();
  if (!link) return res.status(404).json({ error: 'Link nicht gefunden' });
  await db('share_links').where({ id: link.id }).update({ revoked_at: db.fn.now() });
  await req.audit({ action: 'share.revoke', resource: 'share_links', resourceId: link.id });
  res.locals.auditLogged = true;
  res.json({ ok: true });
});

module.exports = router;
