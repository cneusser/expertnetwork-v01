/**
 * v1.2.0 — Öffentliche Routen (KEIN Login):
 * - Projektseite per Referenz (nur offene Projekte, Whitelist-Felder)
 * - Bewerbung ohne Konto (Piquano-Muster: Satz, Verfügbar-ab, Referenzprojekte, CV, AGB)
 * - Hidden-Link /api/public/share/:token: Projekt + kuratierte Profilkarten + PDF
 */
const express = require('express');
const multer = require('multer');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { db } = require('../db/knex');
const storage = require('../providers/storage');
const { isPdfBuffer } = require('../utils/isPdf');
const { buildShortlistPdf } = require('../utils/profilePdf');
const { CONSENT_VERSION, CONSENT_ZWECK, consentExpiry } = require('../consent');

const router = express.Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

const publicProject = (p, skills) => ({
  referenz: p.referenz,
  name: p.name,
  beschreibung: p.beschreibung,
  start: p.start,
  ende: p.ende,
  ort: p.ort,
  arbeitsmodell: p.arbeitsmodell,
  auslastung_prozent: p.auslastung_prozent,
  remote_anteil: p.remote_anteil,
  bewerbungsfrist: p.bewerbungsfrist,
  tagessatz_von_eur: p.tagessatz_von_eur,
  tagessatz_bis_eur: p.tagessatz_bis_eur,
  gebuehr_modell: p.gebuehr_modell,
  gebuehr_prozent: p.gebuehr_prozent,
  skills,
});

/** Öffentliche Projektseite. */
router.get('/projects/:referenz', async (req, res) => {
  const p = await db('projects').where({ referenz: String(req.params.referenz).toUpperCase(), status: 'offen' }).first();
  if (!p) return res.status(404).json({ error: 'Projekt nicht gefunden' });
  const skills = await db('project_skills').join('skills', 'skills.id', 'project_skills.skill_id')
    .where('project_id', p.id).pluck('skills.name');
  res.json({ project: publicProject(p, skills) });
});

/** Bewerbung ohne Konto — legt Experte (Status 'eingeladen') + Bewerbung an. */
router.post('/projects/:referenz/apply', upload.single('cv'), async (req, res) => {
  const p = await db('projects').where({ referenz: String(req.params.referenz).toUpperCase(), status: 'offen' }).first();
  if (!p) return res.status(404).json({ error: 'Projekt nicht gefunden' });
  if (p.bewerbungsfrist && new Date(p.bewerbungsfrist) < new Date()) {
    return res.status(400).json({ error: 'Die Bewerbungsfrist ist abgelaufen.' });
  }
  const b = req.body || {};
  const email = String(b.email || '').toLowerCase().trim();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return res.status(400).json({ error: 'Ungültige E-Mail-Adresse' });
  if (!b.vorname || !b.nachname) return res.status(400).json({ error: 'Vor- und Nachname erforderlich' });
  if (b.consent !== 'true' && b.consent !== true) return res.status(400).json({ error: 'Zustimmung zu AGB/Datenschutz erforderlich' });
  if (req.file && !isPdfBuffer(req.file.buffer)) return res.status(400).json({ error: 'CV muss ein gültiges PDF sein' });

  // Experte anlegen oder wiederverwenden (Key: E-Mail)
  let user = await db('users').where({ email }).first();
  if (!user) {
    [user] = await db('users').insert({
      tenant_id: p.tenant_id,
      email,
      password_hash: await bcrypt.hash(crypto.randomBytes(24).toString('hex'), 10),
      role: 'expert',
      is_approved: true,
    }).returning('*');
  }
  let expert = await db('experts').where({ user_id: user.id }).first();
  if (!expert) {
    [expert] = await db('experts').insert({
      tenant_id: p.tenant_id,
      user_id: user.id,
      status: 'eingeladen',
      vorname: String(b.vorname).slice(0, 100),
      nachname: String(b.nachname).slice(0, 100),
      email,
      kurzprofil: b.referenzprojekte ? `[Referenzprojekte aus Bewerbung ${p.referenz}]\n${String(b.referenzprojekte).slice(0, 2500)}` : null,
    }).returning('*');
  }

  // Einwilligung (AGB/Datenschutz-Checkbox der öffentlichen Bewerbung)
  await db('consents').insert({
    tenant_id: p.tenant_id, user_id: user.id, zweck: CONSENT_ZWECK,
    text_version: `${CONSENT_VERSION}-public-apply`, expires_at: consentExpiry(),
  });

  if (b.tagessatz && Number(b.tagessatz) > 0) {
    await db('rates').insert({
      tenant_id: p.tenant_id, expert_id: expert.id, kategorie: 'interim',
      satz_von_eur: Number(b.tagessatz), gueltig_ab: new Date().toISOString().slice(0, 10),
    });
  }
  if (b.verfuegbar_ab) {
    await db('availabilities').insert({
      tenant_id: p.tenant_id, expert_id: expert.id, status: 'ab_datum',
      ab_datum: String(b.verfuegbar_ab).slice(0, 10), confirmed_at: db.fn.now(), source: 'self',
      kommentar: `Aus Bewerbung ${p.referenz}`,
    });
  }
  if (req.file) {
    const last = await db('documents').where({ expert_id: expert.id, kategorie: 'cv' }).max('version as v').first();
    const version = (last?.v || 0) + 1;
    const relPath = `experts/${expert.id}/cv-bewerbung-v${version}-${Date.now()}.pdf`;
    await storage.save(relPath, req.file.buffer);
    await db('documents').insert({
      tenant_id: p.tenant_id, expert_id: expert.id, kategorie: 'cv', filename: req.file.originalname,
      version, storage_ref: relPath, mimetype: 'application/pdf', size_bytes: req.file.size,
    });
  }

  const existing = await db('applications').where({ project_id: p.id, expert_id: expert.id }).first();
  if (existing) return res.status(409).json({ error: 'Sie haben sich bereits beworben.' });
  await db('applications').insert({
    tenant_id: p.tenant_id, project_id: p.id, expert_id: expert.id, status: 'beworben',
    nachricht: String(b.nachricht || '').slice(0, 2000) || null,
  });
  await db('audit_log').insert({
    tenant_id: p.tenant_id, action: 'application.public_apply', resource: 'applications',
    new_value_json: JSON.stringify({ projekt: p.referenz, email }), ip: req.ip,
  });
  res.status(201).json({ ok: true, message: 'Bewerbung eingegangen — die Phalanx GmbH meldet sich innerhalb von 48 Stunden.' });
});

/** Hidden-Link: Projekt + kuratierte Profile für den Token laden. */
async function loadShare(token) {
  const link = await db('share_links').where({ token }).whereNull('revoked_at').first();
  if (!link) return null;
  if (link.expires_at && new Date(link.expires_at) < new Date()) return null;
  const project = await db('projects').where({ id: link.project_id }).first();
  const releases = await db('project_releases').where({ project_id: link.project_id });
  const profiles = [];
  for (const r of releases) {
    const e = await db('experts').where({ id: r.expert_id }).first();
    if (!e) continue;
    const skills = await db('expert_skills').join('skills', 'skills.id', 'expert_skills.skill_id')
      .where('expert_id', e.id).select('skills.name', 'skills.kategorie');
    const avail = await db('availabilities').where({ expert_id: e.id }).orderBy('created_at', 'desc').first();
    profiles.push({
      anzeige_name: r.anonymized ? `Experte ${String.fromCharCode(65 + profiles.length)}` : `${e.vorname} ${e.nachname}`,
      rolle: e.berufsbezeichnung,
      hintergrund: e.kurzprofil,
      projekterfahrung: (skills.filter((s) => s.kategorie === 'branche').map((s) => s.name).join(', ') || null)
        ? `Branchenerfahrung: ${skills.filter((s) => s.kategorie === 'branche').map((s) => s.name).join(', ')}`
        : null,
      schwerpunkte: skills.filter((s) => ['kompetenz', 'rolle'].includes(s.kategorie)).map((s) => s.name).slice(0, 10),
      verfuegbarkeit: avail
        ? `${avail.status === 'ausgebucht' ? 'Auf Anfrage' : avail.ab_datum ? `ab ${new Date(avail.ab_datum).toLocaleDateString('de-DE')}` : 'kurzfristig'}${avail.auslastung_prozent ? ` (${avail.auslastung_prozent} %)` : ''}`
        : null,
    });
  }
  return { link, project, profiles };
}

router.get('/share/:token', async (req, res) => {
  const data = await loadShare(String(req.params.token));
  if (!data) return res.status(404).json({ error: 'Link ungültig, abgelaufen oder widerrufen' });
  await db('share_links').where({ id: data.link.id }).increment('zugriffe', 1);
  await db('audit_log').insert({
    tenant_id: data.link.tenant_id, action: 'share.view', resource: 'share_links',
    resource_id: data.link.id, ip: req.ip,
  });
  res.json({
    project: { name: data.project.name, referenz: data.project.referenz, beschreibung: data.project.beschreibung, start: data.project.start, ort: data.project.ort },
    profiles: data.profiles,
    expires_at: data.link.expires_at,
  });
});

router.get('/share/:token/pdf', async (req, res) => {
  const data = await loadShare(String(req.params.token));
  if (!data) return res.status(404).json({ error: 'Link ungültig, abgelaufen oder widerrufen' });
  await db('audit_log').insert({
    tenant_id: data.link.tenant_id, action: 'share.pdf_download', resource: 'share_links',
    resource_id: data.link.id, ip: req.ip,
  });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="Phalanx-Shortlist-${data.project.referenz || data.project.id}.pdf"`);
  buildShortlistPdf({
    projektName: data.project.name,
    referenz: data.project.referenz,
    profiles: data.profiles,
    ansprechpartner: 'Dr. Christian Neusser\nPhalanx GmbH\nHelene-Lange-Straße 28 · 91056 Erlangen\n+49 9131 920 60 75 · +49 151 625 00 802\nneusser@phalanx.de · https://phalanx.de',
  }).pipe(res);
});

/** v1.5.0 — PPTX-Download am Hidden-Link: identische Freigabe-Schranke wie PDF. */
router.get('/share/:token/pptx', async (req, res) => {
  const data = await loadShare(String(req.params.token));
  if (!data) return res.status(404).json({ error: 'Link ungültig, abgelaufen oder widerrufen' });
  const { buildProfilePptx } = require('../utils/profilePptx');
  const { ANSPRECHPARTNER } = require('../utils/profileData');
  await db('audit_log').insert({
    tenant_id: data.link.tenant_id, action: 'share.pptx_download', resource: 'share_links',
    resource_id: data.link.id, ip: req.ip,
  });
  const buf = await buildProfilePptx({
    projektName: data.project.name, referenz: data.project.referenz,
    profiles: data.profiles, ansprechpartner: ANSPRECHPARTNER,
  });
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.presentationml.presentation');
  res.setHeader('Content-Disposition', `attachment; filename="Phalanx-Profile-${data.project.referenz || data.project.id}.pptx"`);
  res.send(buf);
});

/**
 * v1.11.0 — Assoziierte Partner: öffentliche Interessensanfrage.
 * Speichert die Anfrage und informiert den Admin per Mail (landet in der Outbox).
 */
router.post('/partner-bewerbung', async (req, res) => {
  const b = req.body || {};
  const email = String(b.email || '').toLowerCase().trim();
  if (!b.vorname || !b.nachname) return res.status(400).json({ error: 'Vor- und Nachname erforderlich' });
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return res.status(400).json({ error: 'Ungültige E-Mail-Adresse' });
  if (b.consent !== true) return res.status(400).json({ error: 'Zustimmung zur Datenverarbeitung erforderlich' });
  const fokus = Array.isArray(b.fokus) ? b.fokus.filter((f) => ['recruiting', 'akquise', 'delivery'].includes(f)) : [];

  const tenant = await db('tenants').where({ slug: 'phalanx' }).first();
  const [row] = await db('partner_applications').insert({
    tenant_id: tenant.id,
    vorname: String(b.vorname).slice(0, 100),
    nachname: String(b.nachname).slice(0, 100),
    email,
    telefon: b.telefon ? String(b.telefon).slice(0, 40) : null,
    fokus_json: JSON.stringify(fokus),
    nachricht: b.nachricht ? String(b.nachricht).slice(0, 3000) : null,
  }).returning('*');

  await db('audit_log').insert({
    tenant_id: tenant.id, action: 'partner.anfrage', resource: 'partner_applications',
    resource_id: row.id, new_value_json: JSON.stringify({ email, fokus }), ip: req.ip,
  });

  // Admin informieren; Fehler beim Versand blockieren die Anfrage nicht.
  try {
    const admin = await db('users').where({ tenant_id: tenant.id, role: 'admin' }).orderBy('id').first();
    if (admin) {
      const { getMailProvider } = require('../providers/mail');
      await getMailProvider().send({
        to: admin.email,
        subject: `Neue Partneranfrage: ${row.vorname} ${row.nachname}`,
        html: `<p>Neue Anfrage als assoziierter Partner:</p>
<p><strong>${row.vorname} ${row.nachname}</strong><br />${email}${row.telefon ? `<br />${row.telefon}` : ''}</p>
<p>Interesse: ${fokus.join(', ') || 'keine Angabe'}</p>
${row.nachricht ? `<p>${row.nachricht}</p>` : ''}
<p>Zur Prüfung: Admin-Konsole, Menüpunkt Partner.</p>`,
        text: `Neue Partneranfrage von ${row.vorname} ${row.nachname} (${email}), Interesse: ${fokus.join(', ')}`,
      }, { tenantId: tenant.id, templateKey: 'partner_anfrage_intern' });
    }
  } catch (e) { console.error('Partner-Anfrage-Mail fehlgeschlagen:', e.message); }

  res.status(201).json({ ok: true, message: 'Danke für Ihre Anfrage. Wir melden uns persönlich, meist innerhalb von zwei Werktagen.' });
});

/** v1.15.0 — Kundenbewertung einlösen (Token-Link, einmalig). */
router.get('/bewertung/:token', async (req, res) => {
  const row = await db('ratings').where({ token: String(req.params.token), typ: 'kunde' }).first();
  if (!row) return res.status(404).json({ error: 'Link ungültig' });
  if (row.eingeloest_at) return res.status(410).json({ error: 'Diese Bewertung wurde bereits abgegeben. Vielen Dank!' });
  const expert = await db('experts').where({ id: row.expert_id }).first();
  const meta = typeof row.kriterien_json === 'string' ? JSON.parse(row.kriterien_json || '{}') : (row.kriterien_json || {});
  res.json({ experte: expert ? `${expert.vorname} ${expert.nachname}` : 'unser Experte', projekt: meta.projekt || null });
});

router.post('/bewertung/:token', async (req, res) => {
  const row = await db('ratings').where({ token: String(req.params.token), typ: 'kunde' }).first();
  if (!row) return res.status(404).json({ error: 'Link ungültig' });
  if (row.eingeloest_at) return res.status(410).json({ error: 'Diese Bewertung wurde bereits abgegeben.' });
  const sterne = Number(req.body?.sterne);
  if (!Number.isInteger(sterne) || sterne < 1 || sterne > 5) return res.status(400).json({ error: 'Bitte 1 bis 5 Sterne vergeben' });
  await db('ratings').where({ id: row.id }).update({
    sterne,
    kommentar: req.body?.kommentar ? String(req.body.kommentar).slice(0, 2000) : null,
    eingeloest_at: db.fn.now(),
  });
  await db('audit_log').insert({
    tenant_id: row.tenant_id, action: 'rating.kunde_abgegeben', resource: 'ratings',
    resource_id: row.id, new_value_json: JSON.stringify({ sterne }), ip: req.ip,
  });
  res.json({ ok: true, message: 'Vielen Dank für Ihre Bewertung!' });
});

/**
 * v1.31.0 — Bewerbung als Kapitalpartner, ohne Konto.
 *
 * Die Gegenseite ist ein Finanzierer, kein Bewerber. Entsprechend kurz ist das
 * Formular: Firma, Ansprechpartner, was finanziert wird, in welcher Größe, und
 * die eine Frage, auf die es ankommt, nämlich bis zu welcher Bonitätslage.
 * Es geht keine automatische Mail an den Absender raus, nur eine interne
 * Benachrichtigung an das Büro. Sie-Form, weil das die Kundenseite ist.
 */
/* ======== v1.61.0 Abmelden, Profil pflegen, austragen (ohne Login) ======= */

const mailrechte = require('../utils/mailrechte');

/** Wer gehört zu diesem Schlüssel? */
async function perSchluessel(k) {
  if (!k || String(k).length < 20) return null;
  return db('experts').where({ mail_schluessel: String(k) }).first();
}

/** Was die Seite anzeigt: Name, aktueller Stand. */
router.get('/abmelden/:k', async (req, res) => {
  const e = await perSchluessel(req.params.k);
  if (!e) return res.status(404).json({ error: 'Diesen Link kennen wir nicht.' });
  res.json({
    vorname: e.vorname,
    rundmails: !e.rundmail_abgemeldet_am,
    alle_mails: !e.alle_mails_abgemeldet_am,
    loeschung_angefragt: Boolean(e.loeschung_angefragt_am),
  });
});

/**
 * Abmelden, in drei Stufen.
 *
 * Die Unterscheidung ist der ganze Punkt. Gregor wollte im November
 * weniger Mails und drohte mit Abmeldung, weil es nur alles oder nichts
 * gab. Wer heute "abmelden" klickt, meint meistens die erste Stufe.
 */
router.post('/abmelden/:k', async (req, res) => {
  const e = await perSchluessel(req.params.k);
  if (!e) return res.status(404).json({ error: 'Diesen Link kennen wir nicht.' });

  const was = String(req.body?.was || 'rundmail');
  const jetzt = new Date();

  if (was === 'rundmail') {
    await db('experts').where({ id: e.id }).update({ rundmail_abgemeldet_am: jetzt });
    await db('audit_log').insert({
      tenant_id: e.tenant_id, action: 'mail.rundmail_abgemeldet',
      resource: 'experts', resource_id: e.id,
    }).catch(() => {});
    return res.json({
      ok: true,
      message: 'Erledigt. Du bekommst keine Rundmails mehr. '
        + 'Projektanfragen und die Verfügbarkeitsfrage laufen weiter.',
    });
  }

  if (was === 'alle') {
    await db('experts').where({ id: e.id })
      .update({ alle_mails_abgemeldet_am: jetzt, rundmail_abgemeldet_am: jetzt });
    await db('audit_log').insert({
      tenant_id: e.tenant_id, action: 'mail.alle_abgemeldet',
      resource: 'experts', resource_id: e.id,
    }).catch(() => {});
    return res.json({
      ok: true,
      message: 'Erledigt. Von uns kommt keine Mail mehr. '
        + 'Dein Profil bleibt bestehen, falls du es dir anders überlegst.',
    });
  }

  if (was === 'wieder_an') {
    await db('experts').where({ id: e.id })
      .update({ rundmail_abgemeldet_am: null, alle_mails_abgemeldet_am: null });
    return res.json({ ok: true, message: 'Willkommen zurück. Du bekommst wieder alles.' });
  }

  /*
   * Die Löschung wird angefragt, nicht vollzogen.
   *
   * Ein Klick aus einer Mail heraus darf kein Profil vernichten, an dem
   * jemand zwanzig Jahre gebaut hat. Zumal Mailprogramme Links beim
   * Scannen vorab aufrufen: Was auf einen reinen Klick hin löscht, löscht
   * irgendwann ohne Klick.
   *
   * Also: anfragen, Mails sofort abstellen, und Christian meldet sich.
   * Innerhalb der Frist aus Art. 12 DSGVO, aber von einem Menschen.
   */
  if (was === 'loeschen') {
    await db('experts').where({ id: e.id }).update({
      loeschung_angefragt_am: jetzt,
      alle_mails_abgemeldet_am: jetzt,
      rundmail_abgemeldet_am: jetzt,
    });
    await db('audit_log').insert({
      tenant_id: e.tenant_id, action: 'dsgvo.loeschung_angefragt',
      resource: 'experts', resource_id: e.id,
    }).catch(() => {});
    return res.json({
      ok: true,
      message: 'Deine Anfrage ist da. Wir löschen dein Profil und melden uns, '
        + 'sobald es erledigt ist. Ab sofort bekommst du keine Mails mehr von uns.',
    });
  }

  return res.status(400).json({ error: 'Unbekannte Auswahl.' });
});

/**
 * Der Ein-Klick-Weg für Gmail und Outlook.
 *
 * Die zeigen neben dem Absender einen eigenen Abmeldeknopf, wenn die Mail
 * den List-Unsubscribe-Kopf trägt, und schicken dann ein POST hierher.
 * Ohne diese Route liefe ihr Knopf ins Leere, und das wäre schlimmer als
 * gar keiner.
 */
router.post('/abmelden/:k/sofort', async (req, res) => {
  const e = await perSchluessel(req.params.k);
  if (!e) return res.status(404).send('unbekannt');
  await db('experts').where({ id: e.id }).update({ rundmail_abgemeldet_am: new Date() });
  res.status(200).send('ok');
});

/**
 * Profil pflegen, ohne sich anzumelden.
 *
 * Der häufigste Grund, eine Mail von uns zu öffnen, und bisher der
 * umständlichste Weg: anmelden, Passwort suchen, zurücksetzen. Der
 * Schlüssel aus der Mail reicht; mehr als das eigene Profil erreicht man
 * damit nicht.
 */
router.get('/mein-profil/:k', async (req, res) => {
  const e = await perSchluessel(req.params.k);
  if (!e) return res.status(404).json({ error: 'Diesen Link kennen wir nicht.' });
  if (e.alle_mails_abgemeldet_am || e.loeschung_angefragt_am) {
    // Wer gehen wollte, soll nicht über einen alten Link wieder im
    // Formular stehen, als wäre nichts gewesen.
    return res.status(410).json({ error: 'Dieser Zugang ist nicht mehr aktiv. Melde dich bei uns, wenn das ein Versehen war.' });
  }

  const { signPurposeToken } = require('../utils/tokens');
  res.json({
    vorname: e.vorname,
    nachname: e.nachname,
    // Für die Verfügbarkeit gibt es die Strecke schon seit Sprint 2.
    verfuegbarkeit_token: signPurposeToken(e.id, 'confirm-availability', '30d'),
  });
});

/* ============ v1.58.0 Referenz bestätigen (ohne Anmeldung) ============== */

const bestaetigung = require('../utils/referenzbestaetigung');

/**
 * Was der damalige Auftraggeber sieht.
 *
 * Eine Referenz, ein Name, ein Zeitraum. Nicht das Profil, nicht die
 * anderen Mandate, nicht den Tagessatz. Wer per Link hereinkommt, hat
 * keinen Anspruch auf mehr, und der Experte hat ein Interesse daran, dass
 * es dabei bleibt.
 */
router.get('/referenz/:token', async (req, res) => {
  const r = await bestaetigung.ansicht(db, req.params.token);
  if (!r.ok) {
    const texte = {
      nicht_gefunden: [404, 'Dieser Link ist uns nicht bekannt.'],
      schon_beantwortet: [409, 'Diese Anfrage wurde bereits beantwortet. Vielen Dank.'],
      abgelaufen: [410, 'Dieser Link ist abgelaufen. Bitte fordern Sie einen neuen an.'],
    };
    const [code, text] = texte[r.grund] || [400, 'Der Link gilt nicht.'];
    return res.status(code).json({ error: text });
  }
  res.json(r.referenz);
});

/** Die Antwort. Ein Nein wird genauso festgehalten wie ein Ja. */
router.post('/referenz/:token', async (req, res) => {
  const r = await bestaetigung.antwortVerbuchen(db, {
    token: req.params.token,
    bestaetigt: req.body?.bestaetigt === true,
    name: req.body?.name,
    rolle: req.body?.rolle,
    kommentar: req.body?.kommentar,
  });

  if (!r.ok) {
    const texte = {
      nicht_gefunden: [404, 'Dieser Link ist uns nicht bekannt.'],
      schon_beantwortet: [409, 'Diese Anfrage wurde bereits beantwortet.'],
      abgelaufen: [410, 'Dieser Link ist abgelaufen.'],
      kein_name: [400, 'Bitte nennen Sie uns Ihren Namen.'],
    };
    const [code, text] = texte[r.grund] || [400, 'Das hat nicht geklappt.'];
    return res.status(code).json({ error: text });
  }

  // Protokolliert wird beides. Ein Widerspruch ist die wichtigere Auskunft.
  await db('audit_log').insert({
    tenant_id: r.referenz.tenant_id,
    action: r.bestaetigt ? 'referenz.bestaetigt' : 'referenz.widersprochen',
    resource: 'projektreferenzen',
    resource_id: r.referenz.id,
    new_value_json: JSON.stringify({ titel: r.referenz.titel }),
  }).catch(() => {});

  res.json({
    ok: true,
    message: r.bestaetigt
      ? 'Vielen Dank. Wir haben Ihre Bestätigung vermerkt.'
      : 'Danke für Ihre Rückmeldung. Wir gehen der Sache nach.',
  });
});

router.post('/kapitalpartner-bewerbung', async (req, res) => {
  const { FINANZIERUNGSARTEN, BONITAET } = require('./kapitalpartner');
  const b = req.body || {};
  const firmenname = String(b.firmenname || '').trim();
  const email = String(b.email || '').toLowerCase().trim();

  if (firmenname.length < 2) return res.status(400).json({ error: 'Firmenname erforderlich' });
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return res.status(400).json({ error: 'Ungültige E-Mail-Adresse' });
  if (b.consent !== true) return res.status(400).json({ error: 'Zustimmung zur Datenverarbeitung erforderlich' });

  const nurBekannte = (wert, erlaubt) => (Array.isArray(wert)
    ? [...new Set(wert.map((x) => String(x).toLowerCase()).filter((x) => erlaubt.includes(x)))].slice(0, 20)
    : []);
  const frei = (wert) => (Array.isArray(wert)
    ? [...new Set(wert.map((x) => String(x).trim().slice(0, 60)).filter(Boolean))].slice(0, 20)
    : []);
  const zahl = (wert) => {
    const n = Number(wert);
    return Number.isFinite(n) && n >= 0 && n <= 1000000000 ? Math.round(n) : null;
  };

  const tenant = await db('tenants').where({ slug: 'phalanx' }).first();
  const [row] = await db('kapitalpartner').insert({
    tenant_id: tenant.id,
    firmenname: firmenname.slice(0, 200),
    anrede: b.anrede ? String(b.anrede).slice(0, 20) : null,
    vorname: b.vorname ? String(b.vorname).slice(0, 100) : null,
    nachname: b.nachname ? String(b.nachname).slice(0, 100) : null,
    email,
    telefon: b.telefon ? String(b.telefon).slice(0, 40) : null,
    webseite: b.webseite ? String(b.webseite).slice(0, 300) : null,
    linkedin: b.linkedin ? String(b.linkedin).slice(0, 300) : null,
    finanzierungsarten_json: JSON.stringify(nurBekannte(b.finanzierungsarten, FINANZIERUNGSARTEN)),
    bonitaet_json: JSON.stringify(nurBekannte(b.bonitaet, BONITAET)),
    objektarten_json: JSON.stringify(frei(b.objektarten)),
    branchen_json: JSON.stringify(frei(b.branchen)),
    volumen_von_eur: zahl(b.volumen_von_eur),
    volumen_bis_eur: zahl(b.volumen_bis_eur),
    regionen: b.regionen ? String(b.regionen).slice(0, 200) : null,
    entscheidung_tage: zahl(b.entscheidung_tage),
    beschreibung: b.beschreibung ? String(b.beschreibung).slice(0, 3000) : null,
    quelle: 'landingpage',
  }).returning('*');

  await db('audit_log').insert({
    tenant_id: tenant.id, action: 'kapitalpartner.anfrage', resource: 'kapitalpartner',
    resource_id: row.id, new_value_json: JSON.stringify({ firmenname: row.firmenname, email }), ip: req.ip,
  });

  try {
    const admin = await db('users').where({ tenant_id: tenant.id, role: 'admin' }).orderBy('id').first();
    if (admin) {
      const { getMailProvider } = require('../providers/mail');
      const bon = JSON.parse(row.bonitaet_json || '[]');
      await getMailProvider().send({
        to: admin.email,
        subject: `Neuer Kapitalpartner: ${row.firmenname}`,
        html: `<p>Neue Anfrage als Kapitalpartner:</p>
<p><strong>${row.firmenname}</strong><br />${[row.vorname, row.nachname].filter(Boolean).join(' ')}<br />${email}${row.telefon ? `<br />${row.telefon}` : ''}</p>
<p>Finanzierung: ${JSON.parse(row.finanzierungsarten_json || '[]').join(', ') || 'keine Angabe'}</p>
<p>Bonitätslagen: ${bon.join(', ') || 'keine Angabe'}</p>
<p>Volumen: ${row.volumen_von_eur || '?'} bis ${row.volumen_bis_eur || '?'} Euro</p>
${row.beschreibung ? `<p>${row.beschreibung}</p>` : ''}
<p>Zur Prüfung: Admin-Konsole, Menüpunkt Kapitalpartner.</p>`,
        text: `Neuer Kapitalpartner ${row.firmenname} (${email}), Bonitätslagen: ${bon.join(', ')}`,
      }, { tenantId: tenant.id, templateKey: 'kapitalpartner_anfrage_intern' });
    }
  } catch (e) { console.error('Kapitalpartner-Anfrage-Mail fehlgeschlagen:', e.message); }

  res.status(201).json({
    ok: true,
    message: 'Danke, Ihre Angaben sind angekommen. Wir melden uns persönlich, meist innerhalb von zwei Werktagen.',
  });
});

module.exports = router;
