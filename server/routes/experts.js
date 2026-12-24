const express = require('express');
const multer = require('multer');
const { z } = require('zod');
const { db } = require('../db/knex');
const { requireAuth, requireRole } = require('../middleware/auth');
const { anzeigeZeilen } = require('../utils/adresse');
const storage = require('../providers/storage');
const { isPdfBuffer } = require('../utils/isPdf');
const { signPurposeToken } = require('../utils/tokens');
const { getMailProvider } = require('../providers/mail');
const { inviteMail } = require('../providers/mail/templates');
const { freshness } = require('../utils/freshness');
const { ersterFehler } = require('../utils/eingabefehler');

const router = express.Router();
router.use(requireAuth);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 }, // 10 MB
  fileFilter: (_req, file, cb) =>
    file.mimetype === 'application/pdf' ? cb(null, true) : cb(new Error('Nur PDF erlaubt')),
});

/* ---------------- v1.4.0 Profilbild ---------------- */
const fotoUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 3 * 1024 * 1024 } });
const isImageBuffer = (b) =>
  b && b.length > 8 &&
  ((b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) || // JPEG
   (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47)); // PNG

async function storeFoto(expert, file, req, res) {
  if (!file) return res.status(400).json({ error: 'Keine Datei übertragen' });
  if (!isImageBuffer(file.buffer)) return res.status(400).json({ error: 'Nur JPEG oder PNG erlaubt' });
  const ext = file.buffer[0] === 0x89 ? 'png' : 'jpg';
  if (expert.foto_pfad) { try { await storage.remove(expert.foto_pfad); } catch { /* alt weg */ } }
  const relPath = `fotos/expert-${expert.id}-${Date.now()}.${ext}`;
  await storage.save(relPath, file.buffer);
  await db('experts').where({ id: expert.id }).update({ foto_pfad: relPath });
  await req.audit({ action: 'expert.foto_upload', resource: 'experts', resourceId: expert.id });
  res.locals.auditLogged = true;
  res.status(201).json({ ok: true });
}

/** Eigenes Profilbild hochladen (Experte). */
router.post('/me/foto', fotoUpload.single('file'), async (req, res) => {
  const expert = await db('experts').where({ user_id: req.user.id }).first();
  if (!expert) return res.status(404).json({ error: 'Kein Expertenprofil vorhanden' });
  return storeFoto(expert, req.file, req, res);
});

/** Profilbild hochladen (Admin). */
router.post('/:id(\\d+)/foto', requireRole('admin'), fotoUpload.single('file'), async (req, res) => {
  const expert = await db('experts').where({ id: Number(req.params.id), tenant_id: req.user.tenantId }).first();
  if (!expert) return res.status(404).json({ error: 'Experte nicht gefunden' });
  return storeFoto(expert, req.file, req, res);
});

/** Profilbild abrufen (Admin oder eigenes Profil). */
router.get('/:id(\\d+)/foto', async (req, res) => {
  const expert = await db('experts').where({ id: Number(req.params.id) }).first();
  if (!expert || !expert.foto_pfad || !storage.exists(expert.foto_pfad)) return res.status(404).json({ error: 'Kein Foto' });
  const isAdmin = ['admin', 'tenant_owner'].includes(req.user.role);
  if (!isAdmin && expert.user_id !== req.user.id) return res.status(403).json({ error: 'Kein Zugriff' });
  res.setHeader('Content-Type', expert.foto_pfad.endsWith('.png') ? 'image/png' : 'image/jpeg');
  res.setHeader('Cache-Control', 'private, max-age=60');
  storage.createReadStream(expert.foto_pfad).pipe(res);
});

/** Aktuelle Verfügbarkeit + aktuelle Sätze je Experte anreichern. */
async function enrich(expertIds) {
  if (!expertIds.length) return { avail: {}, rates: {} };
  const avails = await db('availabilities')
    .whereIn('expert_id', expertIds)
    .orderBy([{ column: 'expert_id' }, { column: 'ab_datum', order: 'asc' }, { column: 'created_at', order: 'desc' }]);
  const rates = await db('rates')
    .whereIn('expert_id', expertIds)
    .orderBy([{ column: 'expert_id' }, { column: 'kategorie' }, { column: 'created_at', order: 'desc' }]);
  const avail = {};
  for (const a of avails) (avail[a.expert_id] = avail[a.expert_id] || []).push(a);
  const rateMap = {};
  for (const r of rates) {
    rateMap[r.expert_id] = rateMap[r.expert_id] || {};
    if (!rateMap[r.expert_id][r.kategorie]) rateMap[r.expert_id][r.kategorie] = r; // jüngste je Kategorie
  }
  return { avail, rates: rateMap };
}

/**
 * v1.42.1 — Frische für viele Profile auf einmal.
 *
 * Die Einzelfassung darunter macht zwei Abfragen je Person. In einer Liste
 * über den ganzen Bestand sind das bei 780 Profilen 1.560 Abfragen, alle
 * gleichzeitig abgeschickt. Der Verbindungspool hat zehn Verbindungen, und
 * die Liste lud irgendwann gar nicht mehr.
 *
 * Genau dieser Fehler war in den Kennzahlen schon einmal behoben worden, in
 * der Liste aber übersehen. Jetzt hier: zwei Abfragen für alle zusammen.
 */
async function freshnessAlle(ids, availMap) {
  if (!ids.length) return {};

  const [rates, cvs, takte] = await Promise.all([
    db('rates').whereIn('expert_id', ids).orderBy([{ column: 'expert_id' }, { column: 'created_at', order: 'desc' }]),
    db('documents').whereIn('expert_id', ids).andWhere('kategorie', 'cv')
      .orderBy([{ column: 'expert_id' }, { column: 'uploaded_at', order: 'desc' }]),
    // v1.53.0: Der gewählte Rhythmus entscheidet mit, ob eine Angabe noch
    // gilt. Eine Abfrage für alle — in der Expertenliste hat mich die
    // Abfrage-je-Person schon einmal eingeholt.
    db('experts').whereIn('id', ids).select('id', 'rhythmus_tage'),
  ]);
  const taktMap = Object.fromEntries(takte.map((t) => [t.id, t]));

  const juengste = (zeilen) => {
    const m = {};
    for (const z of zeilen) if (!m[z.expert_id]) m[z.expert_id] = z; // sortiert, also der erste
    return m;
  };
  const rateMap = juengste(rates);
  const cvMap = juengste(cvs);

  const out = {};
  for (const id of ids) {
    const avails = availMap[id] || [];
    const latestAvail = avails.slice().sort((a, b) => new Date(b.created_at) - new Date(a.created_at))[0];
    out[id] = freshness({
      availabilityConfirmedAt: latestAvail?.confirmed_at,
      rateCreatedAt: rateMap[id]?.created_at,
      cvUploadedAt: cvMap[id]?.uploaded_at,
      availability: latestAvail,
      experte: taktMap[id],
    });
  }
  return out;
}

/** Frische-Score je Experte (dynamisch, nie gespeichert). Für Einzelabrufe. */
async function freshnessFor(expertId, avails) {
  const latestAvail = (avails || []).slice().sort((a, b) => new Date(b.created_at) - new Date(a.created_at))[0];
  const [latestRate, latestCv, takt] = await Promise.all([
    db('rates').where({ expert_id: expertId }).orderBy('created_at', 'desc').first(),
    db('documents').where({ expert_id: expertId, kategorie: 'cv' }).orderBy('uploaded_at', 'desc').first(),
    db('experts').where({ id: expertId }).select('id', 'rhythmus_tage').first(),
  ]);
  return freshness({
    availabilityConfirmedAt: latestAvail?.confirmed_at,
    rateCreatedAt: latestRate?.created_at,
    cvUploadedAt: latestCv?.uploaded_at,
    availability: latestAvail, // v1.33.0: eine Angabe, die noch gilt, wertet nicht ab
    experte: takt,             // v1.53.0: und zwar so lange, wie er gewählt hat
  });
}

/** Liste (Admin). */
router.get('/', requireRole('admin'), async (req, res) => {
  const experts = await db('experts').where({ tenant_id: req.user.tenantId }).orderBy('nachname');
  const ids = experts.map((e) => e.id);
  const skills = ids.length
    ? await db('expert_skills')
        .join('skills', 'skills.id', 'expert_skills.skill_id')
        .whereIn('expert_id', ids)
        .select('expert_id', 'skills.name', 'skills.kategorie')
    : [];
  const { avail, rates } = await enrich(ids);
  const frische = await freshnessAlle(ids, avail);

  // Skills vorsortieren: filter() in der Schleife ist bei 780 Profilen und
  // ein paar tausend Skills quadratisch.
  const skillMap = {};
  for (const s of skills) (skillMap[s.expert_id] = skillMap[s.expert_id] || []).push(s);

  res.json({
    experts: experts.map((e) => ({
      ...e,
      skills: skillMap[e.id] || [],
      availabilities: avail[e.id] || [],
      rates: Object.values(rates[e.id] || {}),
      freshness: frische[e.id],
    })),
  });
});

/**
 * v1.45.0 — Wo steht gerade wer?
 *
 * Die Pipeline zeigt ein Projekt mit seinen Kandidaten. Diese Ansicht dreht
 * das um: ein Mensch, und in welchen Projekten er gerade hängt. Das ist die
 * Frage, die man sich stellt, wenn jemand anruft, und bisher musste man dafür
 * jedes Projekt einzeln aufmachen.
 *
 * Sortiert wird nicht alphabetisch, sondern nach Handlungsbedarf. Eine Liste
 * nach Namen liest man einmal und nie wieder.
 */
const LAUFEND = ['vorgeschlagen', 'angefragt', 'interessiert', 'vorgelegt', 'im_gespraech', 'angeboten'];

/** Was als Nächstes zu tun wäre, und wie dringend. */
function naechsterSchritt(zeile, jetzt = new Date()) {
  const tage = (d) => (d ? Math.floor((jetzt - new Date(d)) / 86400000) : null);

  if (zeile.status === 'angefragt') {
    const t = tage(zeile.anfrage_am);
    const ueberfaellig = Boolean(zeile.anfrage_frist && new Date(zeile.anfrage_frist) < jetzt);
    return {
      text: ueberfaellig ? `wartet seit ${t} Tagen, Frist ist um` : `gefragt vor ${t} Tagen, wartet`,
      dringend: ueberfaellig, rang: ueberfaellig ? 0 : 1, tage: t,
    };
  }
  if (zeile.status === 'interessiert') {
    const t = tage(zeile.antwort_am);
    // Eine Zusage, die liegen bleibt, ist der teuerste Zustand: Der Mensch
    // wartet, und irgendwann nimmt er etwas anderes.
    return {
      text: t >= 3 ? `hat vor ${t} Tagen zugesagt, noch nicht vorgelegt` : 'hat zugesagt, kann vorgelegt werden',
      dringend: t >= 3, rang: t >= 3 ? 0 : 2, tage: t,
    };
  }
  if (zeile.status === 'vorgelegt') {
    const t = tage(zeile.stage_changed_at || zeile.updated_at);
    return { text: `beim Kunden seit ${t} Tagen`, dringend: t >= 10, rang: t >= 10 ? 1 : 3, tage: t };
  }
  if (zeile.status === 'im_gespraech') return { text: 'im Gespräch', dringend: false, rang: 3, tage: tage(zeile.stage_changed_at || zeile.updated_at) };
  if (zeile.status === 'angeboten') return { text: 'Angebot liegt vor', dringend: false, rang: 2, tage: tage(zeile.stage_changed_at || zeile.updated_at) };
  if (zeile.status === 'vorgeschlagen') return { text: 'noch nicht gefragt', dringend: false, rang: 4, tage: tage(zeile.created_at) };
  return { text: zeile.status, dringend: false, rang: 5, tage: null };
}

/**
 * Je Experte alle laufenden Beteiligungen.
 *
 * Zwei Abfragen für alles, nicht zwei je Person: Diese Liste wächst mit dem
 * Bestand, und genau dieser Fehler ist hier schon zweimal passiert.
 */
router.get('/wo-stehen-sie', requireRole('admin'), async (req, res) => {
  const t = req.user.tenantId;
  const jetzt = new Date();

  const zeilen = await db('applications as a')
    .join('experts as e', 'e.id', 'a.expert_id')
    .join('projects as p', 'p.id', 'a.project_id')
    .where('a.tenant_id', t)
    .whereIn('a.status', LAUFEND)
    .select('a.id', 'a.status', 'a.created_at', 'a.updated_at', 'a.stage_changed_at',
      'a.anfrage_am', 'a.anfrage_frist',
      'a.antwort', 'a.antwort_am', 'a.verfuegbar_ab', 'a.auslastung', 'a.matching_score',
      'e.id as expert_id', 'e.vorname', 'e.nachname', 'e.berufsbezeichnung', 'e.firma',
      'p.id as projekt_id', 'p.name as projekt_name', 'p.start as projekt_start');

  // Laufende Mandate dazu: Wer im Einsatz ist, ist nicht frei, und das ist
  // die wichtigste Information über einen Interim Manager überhaupt.
  const mandate = await db('engagements as g')
    .join('experts as e', 'e.id', 'g.expert_id')
    .join('projects as p', 'p.id', 'g.project_id')
    .where('g.tenant_id', t).andWhere('g.status', 'aktiv')
    .select('g.id', 'g.start', 'g.ende', 'e.id as expert_id', 'e.vorname', 'e.nachname',
      'e.berufsbezeichnung', 'e.firma', 'p.id as projekt_id', 'p.name as projekt_name');

  const nach = new Map();
  const eintrag = (id) => {
    if (!nach.has(id)) nach.set(id, { expert: null, beteiligungen: [], mandate: [], dringend: false, rang: 9 });
    return nach.get(id);
  };
  const person = (z) => ({
    id: z.expert_id, vorname: z.vorname, nachname: z.nachname,
    berufsbezeichnung: z.berufsbezeichnung, firma: z.firma,
  });

  for (const z of zeilen) {
    const e = eintrag(z.expert_id);
    e.expert = e.expert || person(z);
    const schritt = naechsterSchritt(z, jetzt);
    e.beteiligungen.push({
      application_id: z.id, projekt_id: z.projekt_id, projekt_name: z.projekt_name,
      projekt_start: z.projekt_start, status: z.status, matching_score: z.matching_score,
      verfuegbar_ab: z.verfuegbar_ab, auslastung: z.auslastung, schritt,
    });
    if (schritt.dringend) e.dringend = true;
    e.rang = Math.min(e.rang, schritt.rang);
  }

  for (const m of mandate) {
    const e = eintrag(m.expert_id);
    e.expert = e.expert || person(m);
    e.mandate.push({
      engagement_id: m.id, projekt_id: m.projekt_id, projekt_name: m.projekt_name,
      start: m.start, ende: m.ende,
    });
  }

  const liste = [...nach.values()]
    .filter((e) => e.expert)
    .sort((a, b) => a.rang - b.rang
      || (b.dringend ? 1 : 0) - (a.dringend ? 1 : 0)
      || String(a.expert.nachname).localeCompare(String(b.expert.nachname), 'de'));

  res.json({
    personen: liste,
    zahlen: {
      insgesamt: liste.length,
      dringend: liste.filter((e) => e.dringend).length,
      wartet_auf_antwort: zeilen.filter((z) => z.status === 'angefragt').length,
      hat_zugesagt: zeilen.filter((z) => z.status === 'interessiert').length,
      beim_kunden: zeilen.filter((z) => z.status === 'vorgelegt').length,
      im_gespraech: zeilen.filter((z) => z.status === 'im_gespraech').length,
      im_einsatz: new Set(mandate.map((m) => m.expert_id)).size,
    },
  });
});

/**
 * Dashboard-Kennzahlen (Admin).
 *
 * v1.28.0: Die Kennzahlen zählen nur noch Menschen mit eigenem Konto, also
 * registriert, freigegeben und inaktiv. Vorbereitete und eingeladene Kontakte
 * stehen getrennt daneben. Vorher liefen die 766 vorregistrierten Kontakte in
 * „Einwilligung fehlt" und ließen den Pool voller aussehen, als er ist.
 *
 * Außerdem lief die Berechnung vorher als Schleife über alle Profile, mit drei
 * Einzelabfragen je Person. Bei 779 Profilen waren das über 2000 Abfragen für
 * einen Dashboard-Aufruf. Jetzt sind es fünf.
 */
const IM_POOL = ['registriert', 'freigegeben', 'inaktiv'];

router.get('/stats', requireRole('admin'), async (req, res) => {
  const t = req.user.tenantId;
  const alle = await db('experts').where({ tenant_id: t }).select('id', 'user_id', 'status');
  const pool = alle.filter((e) => IM_POOL.includes(e.status));
  const ids = pool.map((e) => e.id);
  const today = new Date().toISOString().slice(0, 10);

  // Jüngster Eintrag je Expert, in einer Abfrage statt einer je Person.
  const juengste = async (tabelle, zeitspalte, felder) => {
    if (!ids.length) return new Map();
    const rows = await db.raw(
      `SELECT DISTINCT ON (expert_id) expert_id, ${felder}
         FROM ${tabelle} WHERE expert_id = ANY(?)
        ORDER BY expert_id, ${zeitspalte} DESC`, [ids],
    );
    return new Map(rows.rows.map((r) => [r.expert_id, r]));
  };

  const avails = ids.length
    ? await db('availabilities').whereIn('expert_id', ids).orderBy('created_at', 'desc')
    : [];
  const proExpert = new Map();
  for (const a of avails) {
    if (!proExpert.has(a.expert_id)) proExpert.set(a.expert_id, []);
    proExpert.get(a.expert_id).push(a);
  }
  const rates = await juengste('rates', 'created_at', 'created_at');
  const cvs = ids.length
    ? await db('documents').whereIn('expert_id', ids).where({ kategorie: 'cv' })
      .orderBy('uploaded_at', 'desc').select('expert_id', 'uploaded_at')
    : [];
  const cvProExpert = new Map();
  for (const d of cvs) if (!cvProExpert.has(d.expert_id)) cvProExpert.set(d.expert_id, d);

  const userIds = pool.map((e) => e.user_id).filter(Boolean);
  const consents = userIds.length
    ? await db('consents').whereIn('user_id', userIds).where({ zweck: 'talentpool' })
      .whereNull('revoked_at').orderBy('expires_at', 'desc')
    : [];
  const consentProUser = new Map();
  for (const c of consents) if (!consentProUser.has(c.user_id)) consentProUser.set(c.user_id, c);

  let verfuegbarJetzt = 0;
  let nichtBestaetigt = 0;
  let consentFehlt = 0;
  for (const e of pool) {
    const liste = proExpert.get(e.id) || [];
    const f = freshness({
      availabilityConfirmedAt: liste[0]?.confirmed_at,
      rateCreatedAt: rates.get(e.id)?.created_at,
      cvUploadedAt: cvProExpert.get(e.id)?.uploaded_at,
      availability: liste[0],
      experte: e,
    });
    if (f.nichtBestaetigt) nichtBestaetigt++;
    const current = liste.find((a) => !a.ab_datum || new Date(a.ab_datum).toISOString().slice(0, 10) <= today) || liste[0];
    if (current && ['sofort', 'teilweise'].includes(current.status) && !f.nichtBestaetigt) verfuegbarJetzt++;
    const consent = e.user_id ? consentProUser.get(e.user_id) : null;
    if (!consent || new Date(consent.expires_at) < new Date()) consentFehlt++;
  }

  res.json({
    gesamt: pool.length,
    verfuegbarJetzt,
    nichtBestaetigt,
    consentFehlt,
    vorregistriert: alle.filter((e) => e.status === 'vorregistriert').length,
    eingeladen: alle.filter((e) => e.status === 'eingeladen').length,
  });
});

/**
 * Was zuletzt passiert ist (Admin).
 *
 * Drei kurze Listen fürs Dashboard, je fünf Einträge, alle anklickbar:
 *   neu        — wer neu dazugekommen ist
 *   verfuegbar — wer seine Verfügbarkeit aktualisiert hat
 *   profil     — wer sein Profil angepasst hat
 *
 * Zwei Feinheiten, die sonst ein falsches Bild geben würden:
 *
 * Erstens zählt bei „neu" nicht das Anlagedatum, sondern der Tag, an dem
 * jemand wirklich dazugehört. Wer aus einer Vorregistrierung übernommen wurde,
 * steht seit dem Import in der Datenbank, dabei ist er erst seit der
 * Zusammenführung. Sonst würden die 766 importierten Kontakte diese Liste für
 * immer blockieren.
 *
 * Zweitens sagt jede Zeile, ob die Person selbst gehandelt hat oder das Büro.
 * Für die Frage „pflegen die Leute ihre Profile?" ist genau das der Punkt.
 */
const PROFIL_AKTIONEN = [
  'expert.update', 'expert.foto_upload',
  'expert.skill_add', 'expert.skill_remove',
  'expert.skill_vorschlag', 'expert.skill_remove_self',
  'cv.step_add', 'cv.education_add',
];

const AKTION_TEXT = {
  'expert.update': 'Stammdaten geändert',
  'expert.foto_upload': 'Profilbild gesetzt',
  'expert.skill_add': 'Skill ergänzt',
  'expert.skill_remove': 'Skill entfernt',
  'expert.skill_vorschlag': 'Skill vorgeschlagen',
  'expert.skill_remove_self': 'Skill entfernt',
  'cv.step_add': 'Station im Lebenslauf ergänzt',
  'cv.education_add': 'Ausbildung ergänzt',
};

router.get('/aktivitaet', requireRole('admin'), async (req, res) => {
  const t = req.user.tenantId;
  const anzahl = Math.min(Math.max(Number(req.query.anzahl) || 5, 1), 20);
  const kopf = ['e.id', 'e.vorname', 'e.nachname', 'e.firma', 'e.berufsbezeichnung', 'e.status'];

  const neu = await db('experts as e')
    .where('e.tenant_id', t).whereIn('e.status', IM_POOL)
    .select(...kopf,
      db.raw('COALESCE(e.vorreg_zusammengefuehrt_am, e.created_at) as dabei_seit'),
      db.raw('(e.vorreg_zusammengefuehrt_am IS NOT NULL) as aus_vorregistrierung'))
    .orderByRaw('COALESCE(e.vorreg_zusammengefuehrt_am, e.created_at) DESC NULLS LAST')
    .limit(anzahl);

  // Verfügbarkeiten sind insert-only, der jüngste Eintrag je Person ist der Stand.
  const verfuegbar = (await db.raw(
    `SELECT * FROM (
       SELECT DISTINCT ON (a.expert_id)
              e.id, e.vorname, e.nachname, e.firma, e.berufsbezeichnung, e.status,
              a.status AS verfuegbarkeit, a.ab_datum, a.auslastung_prozent,
              a.source, a.created_at AS wann
         FROM availabilities a JOIN experts e ON e.id = a.expert_id
        WHERE a.tenant_id = ? AND e.status = ANY(?)
        ORDER BY a.expert_id, a.created_at DESC
     ) s ORDER BY wann DESC LIMIT ?`, [t, IM_POOL, anzahl],
  )).rows;

  // Profiländerungen aus dem Audit-Log, je Person nur der jüngste Eintrag.
  const profil = (await db.raw(
    `SELECT * FROM (
       SELECT DISTINCT ON (l.resource_id)
              e.id, e.vorname, e.nachname, e.firma, e.berufsbezeichnung, e.status,
              l.action, l.ts AS wann,
              COALESCE(l.actor_id IS NOT NULL AND l.actor_id = e.user_id, false) AS selbst
         FROM audit_log l JOIN experts e ON e.id = l.resource_id
        WHERE l.tenant_id = ? AND l.resource = 'experts'
          AND l.action = ANY(?) AND e.status = ANY(?)
        ORDER BY l.resource_id, l.ts DESC
     ) s ORDER BY wann DESC LIMIT ?`, [t, PROFIL_AKTIONEN, IM_POOL, anzahl],
  )).rows;

  res.json({
    neu,
    verfuegbar,
    profil: profil.map((r) => ({ ...r, was: AKTION_TEXT[r.action] || 'Profil geändert' })),
  });
});

/**
 * Einladung + Art.-14-Information versenden (Admin).
 * Der Experte erhält transparent die Info, dass sein Profil angelegt wurde,
 * und kann Einwilligung erteilen + Passwort vergeben (Self-Service).
 */
router.post('/:id(\\d+)/invite', requireRole('admin'), async (req, res) => {
  const expert = await db('experts').where({ id: Number(req.params.id), tenant_id: req.user.tenantId }).first();
  if (!expert) return res.status(404).json({ error: 'Experte nicht gefunden' });
  if (!expert.user_id || !expert.email) return res.status(400).json({ error: 'Kein Benutzerkonto/E-Mail hinterlegt' });
  const token = signPurposeToken(expert.user_id, 'expert-invite', '14d');
  const inviteLink = `${process.env.APP_URL || (process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : 'http://localhost:5173')}/einladung?token=${encodeURIComponent(token)}`;
  const { getTemplate: getTpl, render: renderTpl } = require('../utils/mailTemplates');
  const bestandTpl = await getTpl(req.user.tenantId, 'einladung_bestand');
  const bestandMsg = renderTpl(bestandTpl, { vorname: expert.vorname, nachname: expert.nachname, link: inviteLink, link_label: 'Zugang aktivieren' });
  try {
    await getMailProvider().send({ to: expert.email, ...bestandMsg }, { tenantId: req.user.tenantId, templateKey: 'einladung_bestand' });
  } catch (e) {
    console.error('Mail-Versand fehlgeschlagen (Einladung):', e.message);
    return res.status(502).json({ error: `E-Mail-Versand fehlgeschlagen: ${e.message}` });
  }
  await req.audit({ action: 'expert.invite_sent', resource: 'experts', resourceId: expert.id });
  res.json({ ok: true, message: `Einladung an ${expert.email} versendet.` });
});

/**
 * v1.8.0 — Neue Experten einladen (Einzel): Vorname + Nachname + E-Mail genügen.
 * Legt Konto (unbestätigt) + Minimalprofil (Status 'eingeladen') an und sendet
 * die Einladung aus der editierbaren Vorlage 'einladung_neu'. Kein Consent
 * nötig, der entsteht erst, wenn die Person die Einladung annimmt.
 */
async function inviteNewExpert(req, { vorname, nachname, email, sprache }) {
  const lang = String(sprache || 'de').toLowerCase().startsWith('en') ? 'en' : 'de';
  const mail = String(email || '').toLowerCase().trim();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(mail)) return { ok: false, email: mail, grund: 'Ungültige E-Mail-Adresse' };
  if (!vorname || !nachname) return { ok: false, email: mail, grund: 'Vor- und Nachname erforderlich' };
  if (await db('users').where({ email: mail }).first()) return { ok: false, email: mail, grund: 'Konto existiert bereits' };

  const bcrypt = require('bcryptjs');
  const [user] = await db('users').insert({
    tenant_id: req.user.tenantId, email: mail, role: 'expert', is_approved: false,
    password_hash: await bcrypt.hash(require('crypto').randomBytes(24).toString('hex'), 10),
  }).returning('*');
  const [expert] = await db('experts').insert({
    tenant_id: req.user.tenantId, user_id: user.id,
    vorname: String(vorname).slice(0, 100), nachname: String(nachname).slice(0, 100),
    email: mail, status: 'eingeladen',
    invite_cycle_started_at: db.fn.now(), invite_zyklus: 'neu', // v1.12.0: Erinnerung Tag 7/21, Loeschung Tag 28
    ansprache_seit: db.fn.now(), // v1.29.0: zählt im Trichter mit, auch nachdem die Person angekommen ist
  }).returning('*');

  const token = signPurposeToken(user.id, 'expert-invite', '14d');
  const link = `${process.env.APP_URL || (process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : 'http://localhost:5173')}/einladung?token=${encodeURIComponent(token)}${lang === 'en' ? '&lang=en' : ''}`;
  const { getTemplate, render } = require('../utils/mailTemplates');
  const tpl = await getTemplate(req.user.tenantId, lang === 'en' ? 'einladung_neu_en' : 'einladung_neu');
  const msg = render(tpl, { vorname: expert.vorname, nachname: expert.nachname, link, link_label: lang === 'en' ? 'Create profile' : 'Profil anlegen' });
  try {
    await getMailProvider().send({ to: mail, ...msg }, { tenantId: req.user.tenantId, templateKey: lang === 'en' ? 'einladung_neu_en' : 'einladung_neu' });
  } catch (err) {
    return { ok: false, email: mail, grund: `Versand fehlgeschlagen: ${err.message}`, expertId: expert.id };
  }
  await db('audit_log').insert({
    tenant_id: req.user.tenantId, actor_id: req.user.id, action: 'expert.invite_neu',
    resource: 'experts', resource_id: expert.id, new_value_json: JSON.stringify({ email: mail }), ip: req.ip,
  });
  return { ok: true, email: mail, expertId: expert.id };
}

router.post('/invite-neu', requireRole('admin'), async (req, res) => {
  const r = await inviteNewExpert(req, req.body || {});
  if (!r.ok) return res.status(400).json({ error: r.grund });
  res.locals.auditLogged = true;
  res.status(201).json({ ok: true, message: `Einladung an ${r.email} versendet.`, expertId: r.expertId });
});

/**
 * v1.8.0 — Excel-/CSV-Liste einladen. Erwartet Spalten Vorname, Nachname,
 * E-Mail (Reihenfolge egal, Kopfzeile wird erkannt; ohne Kopfzeile werden
 * die ersten drei Spalten angenommen). Dubletten werden übersprungen.
 */
const listUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });
router.post('/invite-bulk', requireRole('admin'), listUpload.single('file'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Keine Datei übertragen' });
  let rows;
  try {
    const XLSX = require('xlsx');
    const wb = XLSX.read(req.file.buffer, { type: 'buffer' });
    rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: '' })
      .map((r) => r.map((c) => String(c).trim())).filter((r) => r.some(Boolean));
  } catch {
    return res.status(400).json({ error: 'Datei konnte nicht gelesen werden (XLSX oder CSV erwartet)' });
  }
  if (!rows.length) return res.status(400).json({ error: 'Datei ist leer' });

  // Spalten erkennen.
  // v1.25.1 — BUGFIX: Die Muster sind jetzt verankert. Vorher traf "name$" auch
  // auf "vorname" zu, dadurch lasen Vor- und Nachname dieselbe Spalte, und in der
  // Liste standen Leute als "Achim Achim".
  const head = rows[0].map((c) => c.toLowerCase().trim());
  const idx = {
    vorname: head.findIndex((c) => /^(vorname|first ?name|given ?name)$/.test(c)),
    nachname: head.findIndex((c) => /^(nachname|last ?name|surname|family ?name)$/.test(c)),
    email: head.findIndex((c) => /^(e-?mail|mail|email(adresse)?)$/.test(c)),
    sprache: head.findIndex((c) => /^(sprache|language|lang)$/.test(c)),
  };

  // v1.25.1 — Schutz vor Verwechslung: Wer eine Vorregistrierungsliste hier
  // hochlaedt, loest sonst ungewollt echte Einladungsmails aus.
  const vorregSpalten = head.filter((c) => /^(linkedin|prio|kanal|quelle)$/.test(c));
  if (vorregSpalten.length >= 2) {
    return res.status(409).json({
      error: `Diese Datei sieht nach einer Vorregistrierungsliste aus (Spalten ${vorregSpalten.join(', ')}). `
        + 'Hier wuerden sofort Einladungsmails rausgehen. Bitte "Liste vorregistrieren" verwenden.',
    });
  }
  const hatKopf = idx.email >= 0;
  const daten = hatKopf ? rows.slice(1) : rows;
  const col = hatKopf ? idx : { vorname: 0, nachname: 1, email: 2 };

  const ergebnis = { eingeladen: [], uebersprungen: [] };
  for (const r of daten.slice(0, 500)) {
    const out = await inviteNewExpert(req, { vorname: r[col.vorname], nachname: r[col.nachname], email: r[col.email], sprache: col.sprache >= 0 ? r[col.sprache] : 'de' });
    if (out.ok) ergebnis.eingeladen.push(out.email);
    else ergebnis.uebersprungen.push({ email: out.email || '(leer)', grund: out.grund });
  }
  res.locals.auditLogged = true;
  res.json({ ok: true, ...ergebnis, message: `${ergebnis.eingeladen.length} Einladung(en) versendet, ${ergebnis.uebersprungen.length} übersprungen.` });
});

/* ====================== v1.25.0: Vorregistrierung aus Listen ====================== */

/**
 * Liste vorregistrieren. Legt Kontakte ohne Konto und ohne Einwilligung an, damit
 * sie beim Anschreiben über LinkedIn schon vorbereitet sind. Es geht ausdrücklich
 * keine Mail raus. Wer schon im Bestand ist, wird nicht angelegt, sondern mit
 * seinem Status gemeldet. Mehrfach aufrufbar.
 */
router.post('/vorregistrierung-import', requireRole('admin'), listUpload.single('file'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Keine Datei übertragen' });
  const { leseDatei, importiereListe, ergebnisCsv } = require('../utils/vorregistrierung');

  let gelesen;
  try {
    gelesen = leseDatei(req.file.buffer);
  } catch {
    return res.status(400).json({ error: 'Datei konnte nicht gelesen werden (XLSX oder CSV erwartet)' });
  }
  if (gelesen.fehlend.length) {
    return res.status(400).json({ error: `Spalten fehlen: ${gelesen.fehlend.join(', ')}. Erwartet werden mindestens Vorname und Nachname.` });
  }
  if (!gelesen.zeilen.length) return res.status(400).json({ error: 'Die Datei enthält keine Datenzeilen' });
  if (gelesen.zeilen.length > 2000) return res.status(400).json({ error: 'Mehr als 2000 Zeilen, bitte aufteilen' });

  const ergebnis = await importiereListe(gelesen.zeilen, {
    tenantId: req.user.tenantId, actorId: req.user.id, ip: req.ip,
  });
  res.locals.auditLogged = true;

  if (String(req.query.format).toLowerCase() === 'csv') {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="vorregistrierung-ergebnis.csv"');
    return res.send(ergebnisCsv(ergebnis));
  }
  const nachStatus = {};
  for (const v of ergebnis.vorhanden) nachStatus[v.status] = (nachStatus[v.status] || 0) + 1;
  return res.json({
    ok: true,
    gelesen: gelesen.zeilen.length,
    angelegt: ergebnis.angelegt.length,
    vorhanden: ergebnis.vorhanden.length,
    vorhanden_nach_status: nachStatus,
    fehler: ergebnis.fehler.length,
    details: ergebnis,
    csv: ergebnisCsv(ergebnis),
    message: `${ergebnis.angelegt.length} neu vorregistriert, ${ergebnis.vorhanden.length} schon vorhanden, ${ergebnis.fehler.length} fehlerhaft.`,
  });
});

/**
 * v1.25.1 — Reparatur nach einem Fehlimport über den Einladungs-Upload.
 * Dieselbe Datei noch einmal hochladen: Namen werden richtiggestellt, Firma,
 * Position und LinkedIn nachgetragen. Optional wird der Einladungszyklus
 * gestoppt (?zyklus_stoppen=1), dann gehen keine Erinnerungen mehr raus und
 * nichts wird nach 28 Tagen automatisch gelöscht. Es geht keine Mail raus.
 */
router.post('/import-reparatur', requireRole('admin'), listUpload.single('file'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Keine Datei übertragen' });
  const { leseDatei, repariereAusListe, reparaturCsv } = require('../utils/vorregistrierung');

  let gelesen;
  try {
    gelesen = leseDatei(req.file.buffer);
  } catch {
    return res.status(400).json({ error: 'Datei konnte nicht gelesen werden (XLSX oder CSV erwartet)' });
  }
  if (gelesen.fehlend.length) return res.status(400).json({ error: `Spalten fehlen: ${gelesen.fehlend.join(', ')}` });

  const zyklusStoppen = ['1', 'true', 'ja'].includes(String(req.query.zyklus_stoppen || req.body?.zyklus_stoppen || '').toLowerCase());
  const ergebnis = await repariereAusListe(gelesen.zeilen, {
    tenantId: req.user.tenantId, actorId: req.user.id, zyklusStoppen, ip: req.ip,
  });
  res.locals.auditLogged = true;
  res.json({
    ok: true,
    gelesen: gelesen.zeilen.length,
    repariert: ergebnis.repariert.length,
    namen_korrigiert: ergebnis.repariert.filter((r) => r.name_korrigiert).length,
    zyklus_gestoppt: ergebnis.repariert.filter((r) => r.zyklus_gestoppt).length,
    unveraendert: ergebnis.unveraendert.length,
    nicht_gefunden: ergebnis.nicht_gefunden.length,
    details: ergebnis,
    csv: reparaturCsv(ergebnis),
    message: `${ergebnis.repariert.length} Profil(e) berichtigt, davon ${ergebnis.repariert.filter((r) => r.name_korrigiert).length} Namen. `
      + `${ergebnis.nicht_gefunden.length} Zeile(n) ohne Treffer.`,
  });
});

/** Vorreg-Felder pflegen, vor allem "angeschrieben am" nach der LinkedIn-Nachricht. */
router.put('/:id(\\d+)/vorreg', requireRole('admin'), async (req, res) => {
  const expert = await db('experts').where({ id: Number(req.params.id), tenant_id: req.user.tenantId }).first();
  if (!expert) return res.status(404).json({ error: 'Experte nicht gefunden' });
  const { datumOderNull } = require('../utils/vorregistrierung');
  const patch = {};
  if (req.body.vorreg_angeschrieben_am !== undefined) {
    patch.vorreg_angeschrieben_am = datumOderNull(req.body.vorreg_angeschrieben_am);
  }
  if (req.body.vorreg_prio !== undefined) patch.vorreg_prio = String(req.body.vorreg_prio || '').toUpperCase().slice(0, 1) || null;
  if (req.body.vorreg_kanal !== undefined) patch.vorreg_kanal = /mail/i.test(req.body.vorreg_kanal || '') ? 'email' : 'linkedin';
  if (!Object.keys(patch).length) return res.status(400).json({ error: 'Nichts zu ändern' });
  await db('experts').where({ id: expert.id }).update(patch);
  await req.audit({ action: 'expert.vorreg_update', resource: 'experts', resourceId: expert.id, newValue: patch });
  res.locals.auditLogged = true;
  res.json({ ok: true, message: 'Gespeichert.' });
});

/**
 * Warteliste "Zuordnung prüfen": frisch registrierte Personen, die noch nicht
 * zusammengeführt sind, zu deren Namen es aber vorbereitete Datensätze gibt.
 * Das trifft die Fälle, in denen der Name mehrdeutig war und wir nicht raten.
 */
router.get('/vorregistrierung/zuordnung-pruefen', requireRole('admin'), async (req, res) => {
  const offen = await db('experts')
    .where({ tenant_id: req.user.tenantId })
    .whereNotNull('user_id').whereNotNull('name_key')
    .whereNull('vorreg_zusammengefuehrt_am')
    .whereIn('status', ['registriert', 'freigegeben'])
    .select('id', 'vorname', 'nachname', 'email', 'name_key', 'created_at');

  const faelle = [];
  for (const person of offen) {
    const kandidaten = await db('experts')
      .where({ tenant_id: req.user.tenantId, status: 'vorregistriert', name_key: person.name_key })
      .whereNull('user_id')
      .select('id', 'vorname', 'nachname', 'firma', 'berufsbezeichnung', 'linkedin', 'vorreg_quelle', 'vorreg_prio');
    if (kandidaten.length) faelle.push({ person, kandidaten });
  }
  res.json({ faelle });
});

/** Zuordnung von Hand bestätigen: vorbereiteter Datensatz gewinnt, Minimalprofil geht. */
router.post('/:id(\\d+)/vorregistrierung-zusammenfuehren', requireRole('admin'), async (req, res) => {
  const { uebernehmen } = require('../utils/vorregistrierung');
  const person = await db('experts').where({ id: Number(req.params.id), tenant_id: req.user.tenantId }).first();
  if (!person || !person.user_id) return res.status(404).json({ error: 'Registriertes Profil nicht gefunden' });
  const vorreg = await db('experts')
    .where({ id: Number(req.body?.vorreg_id), tenant_id: req.user.tenantId, status: 'vorregistriert' })
    .whereNull('user_id').first();
  if (!vorreg) return res.status(404).json({ error: 'Vorregistrierter Datensatz nicht gefunden' });

  const user = await db('users').where({ id: person.user_id }).first();
  const neu = await uebernehmen(vorreg.id, user, {
    vorname: person.vorname, nachname: person.nachname, linkedin: person.linkedin, minimalprofilId: person.id,
  });
  res.locals.auditLogged = true;
  res.json({ ok: true, expert_id: neu.id, message: `${neu.vorname} ${neu.nachname} zusammengeführt.` });
});

/**
 * v1.12.0 — Bestandskontakte: freundlicher Nachfass an alle 'eingeladenen'
 * ohne Einwilligung, startet den Lebenszyklus 'bestand' (Erinnerung nach
 * 7 Tagen, danach DSGVO-Loeschung). Nur fuer Kontakte, die noch in keinem
 * Zyklus stecken, dadurch beliebig oft aufrufbar ohne Doppelmails.
 */
router.post('/invite-zyklus-start', requireRole('admin'), async (req, res) => {
  const { getTemplate, render } = require('../utils/mailTemplates');
  const APP_URL = process.env.APP_URL ||
    (process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : 'http://localhost:5173');
  const kandidaten = await db('experts')
    .where({ tenant_id: req.user.tenantId, status: 'eingeladen' })
    .whereNull('invite_cycle_started_at')
    .whereNotNull('user_id')
    .whereNotNull('email');

  let angeschrieben = 0;
  const fehler = [];
  for (const ex of kandidaten) {
    const consent = await db('consents')
      .where({ user_id: ex.user_id, zweck: 'talentpool' })
      .whereNull('revoked_at').where('expires_at', '>', db.fn.now()).first();
    if (consent) continue;
    const token = signPurposeToken(ex.user_id, 'expert-invite', '14d');
    const link = `${APP_URL}/einladung?token=${encodeURIComponent(token)}`;
    try {
      const tpl = await getTemplate(req.user.tenantId, 'einladung_bestand_nachfass');
      const msg = render(tpl, { vorname: ex.vorname, nachname: ex.nachname, link, link_label: 'Profil anlegen' });
      await getMailProvider().send({ to: ex.email, ...msg }, { tenantId: req.user.tenantId, templateKey: 'einladung_bestand_nachfass' });
      await db('experts').where({ id: ex.id }).update({ invite_cycle_started_at: db.fn.now(), invite_zyklus: 'bestand' });
      angeschrieben++;
    } catch (err) { fehler.push(`${ex.email}: ${err.message}`); }
  }
  await req.audit({ action: 'invite.zyklus_start', resource: 'experts', resourceId: null, newValue: { angeschrieben, fehler: fehler.length } });
  res.locals.auditLogged = true;
  res.json({ ok: true, angeschrieben, fehler,
    message: `${angeschrieben} Bestandskontakt(e) angeschrieben. Erinnerung folgt nach 7 Tagen, danach automatische Löschung.` });
});

/* ============================== v1.13.0 Self-Service komplett ============================== */

/** Eigenes Dokument hochladen (Experte) — gleiche Versionslogik wie beim Admin. */
router.post('/me/documents', upload.single('file'), async (req, res) => {
  const expert = await db('experts').where({ user_id: req.user.id }).first();
  if (!expert) return res.status(404).json({ error: 'Kein Expertenprofil vorhanden' });
  if (!req.file) return res.status(400).json({ error: 'Datei fehlt' });
  if (!isPdfBuffer(req.file.buffer)) return res.status(400).json({ error: 'Datei ist kein gültiges PDF' });
  const erlaubt = ['cv', 'zertifikat', 'referenz', 'projektliste', 'one_pager'];
  const kategorie = erlaubt.includes(String(req.body.kategorie)) ? String(req.body.kategorie) : 'referenz';
  const last = await db('documents').where({ expert_id: expert.id, kategorie }).max('version as v').first();
  const version = (last?.v || 0) + 1;
  const relPath = `experts/${expert.id}/${kategorie}-v${version}-${Date.now()}.pdf`;
  await storage.save(relPath, req.file.buffer);
  const [doc] = await db('documents').insert({
    tenant_id: expert.tenant_id, expert_id: expert.id, kategorie,
    sprache: req.body.sprache || null, filename: req.file.originalname,
    version, storage_ref: relPath, mimetype: req.file.mimetype,
    size_bytes: req.file.size, uploaded_by: req.user.id,
  }).returning(['id', 'kategorie', 'filename', 'version']);
  await req.audit({ action: 'document.upload_self', resource: 'documents', resourceId: doc.id, newValue: doc });
  res.locals.auditLogged = true;
  res.status(201).json({ ok: true, document: doc });
});

/** v1.24.0 — Eigenes Dokument löschen (Experte). Datei und Eintrag verschwinden zusammen. */
router.delete('/me/documents/:docId(\\d+)', async (req, res) => {
  const expert = await db('experts').where({ user_id: req.user.id }).first();
  if (!expert) return res.status(404).json({ error: 'Kein Expertenprofil vorhanden' });
  const doc = await db('documents').where({ id: Number(req.params.docId), expert_id: expert.id }).first();
  if (!doc) return res.status(404).json({ error: 'Dokument nicht gefunden' });
  await storage.remove(doc.storage_ref).catch(() => {});
  await db('documents').where({ id: doc.id }).delete();
  await req.audit({ action: 'document.delete_self', resource: 'documents', resourceId: doc.id, oldValue: doc });
  res.locals.auditLogged = true;
  res.json({ ok: true, message: `${doc.filename} gelöscht.` });
});

/**
 * Skill selbst vorschlagen (Experte). Bekannte, freigegebene Begriffe werden
 * sofort verknüpft; neue Begriffe entstehen als Vorschlag (is_approved=false)
 * und warten auf die Admin-Freigabe, damit die Taxonomie sauber bleibt.
 */
router.post('/me/skills', async (req, res) => {
  const expert = await db('experts').where({ user_id: req.user.id }).first();
  if (!expert) return res.status(404).json({ error: 'Kein Expertenprofil vorhanden' });
  const name = String(req.body?.name || '').trim().slice(0, 80);
  const kategorie = ['kompetenz', 'technologie', 'rolle', 'branche', 'zertifikat'].includes(String(req.body?.kategorie))
    ? String(req.body.kategorie) : 'kompetenz';
  if (name.length < 2) return res.status(400).json({ error: 'Skill-Name erforderlich' });
  let skill = await db('skills').whereRaw('lower(name) = lower(?)', [name]).first();
  if (!skill) [skill] = await db('skills').insert({ name, kategorie, is_approved: false }).returning('*');
  await db('expert_skills').insert({ expert_id: expert.id, skill_id: skill.id }).onConflict(['expert_id', 'skill_id']).ignore();
  await req.audit({ action: 'expert.skill_vorschlag', resource: 'experts', resourceId: expert.id, newValue: { skill: skill.name, neu: !skill.is_approved } });
  res.locals.auditLogged = true;
  res.status(201).json({ ok: true, skill, hinweis: skill.is_approved ? null : 'Neuer Begriff, wird von der Phalanx GmbH kurz geprüft.' });
});

/** Eigenen Skill entfernen (Experte). */
router.delete('/me/skills/:skillId(\\d+)', async (req, res) => {
  const expert = await db('experts').where({ user_id: req.user.id }).first();
  if (!expert) return res.status(404).json({ error: 'Kein Expertenprofil vorhanden' });
  await db('expert_skills').where({ expert_id: expert.id, skill_id: Number(req.params.skillId) }).delete();
  await req.audit({ action: 'expert.skill_remove_self', resource: 'experts', resourceId: expert.id, newValue: { skill_id: Number(req.params.skillId) } });
  res.locals.auditLogged = true;
  res.json({ ok: true });
});

/** Skill-Vorschläge sichten (Admin). */
router.get('/skill-vorschlaege', requireRole('admin'), async (_req, res) => {
  const rows = await db('skills').where({ is_approved: false }).orderBy('name');
  const out = [];
  for (const s of rows) {
    const nutzer = await db('expert_skills').where({ skill_id: s.id }).count('* as c').first();
    out.push({ ...s, verwendungen: Number(nutzer.c) });
  }
  res.json({ vorschlaege: out });
});

/** Skill-Vorschlag freigeben oder ablehnen (Admin). Ablehnen entfernt Skill + Verknüpfungen. */
router.post('/skill-vorschlaege/:skillId(\\d+)', requireRole('admin'), async (req, res) => {
  const skill = await db('skills').where({ id: Number(req.params.skillId), is_approved: false }).first();
  if (!skill) return res.status(404).json({ error: 'Vorschlag nicht gefunden' });
  if (req.body?.aktion === 'freigeben') {
    await db('skills').where({ id: skill.id }).update({ is_approved: true });
  } else {
    await db('expert_skills').where({ skill_id: skill.id }).delete();
    await db('skills').where({ id: skill.id }).delete();
  }
  await req.audit({ action: `skill.${req.body?.aktion === 'freigeben' ? 'freigegeben' : 'abgelehnt'}`, resource: 'skills', resourceId: skill.id, newValue: { name: skill.name } });
  res.locals.auditLogged = true;
  res.json({ ok: true });
});

/**
 * v1.17.0 — Opt-in zur anonymisierten Weitergabe an Partnerprovider
 * (Consent-Erweiterung, jederzeit widerrufbar, auditiert).
 */
router.post('/me/provider-optin', async (req, res) => {
  const expert = await db('experts').where({ user_id: req.user.id }).first();
  if (!expert) return res.status(404).json({ error: 'Kein Expertenprofil vorhanden' });
  const optin = req.body?.optin === true;
  await db('experts').where({ id: expert.id }).update({
    provider_optin: optin, provider_optin_at: optin ? db.fn.now() : null,
  });
  await req.audit({ action: optin ? 'expert.provider_optin' : 'expert.provider_optout', resource: 'experts', resourceId: expert.id });
  res.locals.auditLogged = true;
  res.json({ ok: true, optin });
});

/** Eigenes Beraterprofil als PPTX (Experte). */
router.get('/me/profil-pptx', async (req, res) => {
  const expert = await db('experts').where({ user_id: req.user.id }).first();
  if (!expert) return res.status(404).json({ error: 'Kein Expertenprofil vorhanden' });
  const { expertToProfile, ANSPRECHPARTNER } = require('../utils/profileData');
  const { buildProfilePptx } = require('../utils/profilePptx');
  const profil = await expertToProfile(expert, { mitFoto: true });
  const buf = await buildProfilePptx({ profiles: [profil], ansprechpartner: ANSPRECHPARTNER });
  await req.audit({ action: 'expert.pptx_export_self', resource: 'experts', resourceId: expert.id });
  res.locals.auditLogged = true;
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.presentationml.presentation');
  res.setHeader('Content-Disposition', `attachment; filename="Phalanx-Profil-${encodeURIComponent(expert.nachname)}.pptx"`);
  res.send(buf);
});

/**
 * v1.17.1 — Experte zu Provider umwandeln: Konto bleibt bestehen (gleiche
 * Zugangsdaten), bekommt die Rolle provider samt Provider-Profil aus den
 * Stammdaten. Die Talentpool-Daten (Profil, Skills, Dokumente, Einwilligung)
 * werden DSGVO-konform entfernt, denn der Zweck entfaellt.
 */
router.post('/:id(\\d+)/zu-provider', requireRole('admin'), async (req, res) => {
  const expert = await db('experts').where({ id: Number(req.params.id), tenant_id: req.user.tenantId }).first();
  if (!expert) return res.status(404).json({ error: 'Experte nicht gefunden' });
  if (!expert.user_id) return res.status(400).json({ error: 'Kein Benutzerkonto vorhanden, bitte regulär als Provider registrieren.' });

  await db('provider_profiles').insert({
    tenant_id: req.user.tenantId,
    user_id: expert.user_id,
    firmenname: expert.firma || `${expert.vorname} ${expert.nachname}`,
    ansprechpartner: `${expert.vorname} ${expert.nachname}`,
    telefon: expert.telefon || expert.mobil || null,
    webseite: expert.webseite || null,
    fokus_json: JSON.stringify([]),
  }).onConflict(['user_id']).ignore();

  await db('users').where({ id: expert.user_id }).update({ role: 'provider', is_approved: true });
  await db('consents').where({ user_id: expert.user_id, zweck: 'talentpool' }).delete();

  const { deleteExpertCascade } = require('../utils/expertDeletion');
  await deleteExpertCascade({ ...expert, user_id: null }, {
    tenantId: req.user.tenantId, actorId: req.user.id,
    grund: 'Umwandlung in Provider-Konto, Talentpool-Daten entfernt (Zweckfortfall)', ip: req.ip,
  });

  await db('audit_log').insert({
    tenant_id: req.user.tenantId, actor_id: req.user.id, action: 'expert.zu_provider',
    resource: 'users', resource_id: expert.user_id,
    new_value_json: JSON.stringify({ email: expert.email }), ip: req.ip,
  });
  res.json({ ok: true, message: `${expert.vorname} ${expert.nachname} ist jetzt Provider (gleiche Zugangsdaten, direkt freigegeben). Das Firmenprofil kann er im Provider-Portal vervollständigen.` });
});

/** v1.19.1 — Verfuegbarkeits-Erinnerung manuell ausloesen (Admin). */
router.post('/:id(\\d+)/verfuegbarkeit-erinnerung', requireRole('admin'), async (req, res) => {
  const expert = await db('experts').where({ id: Number(req.params.id), tenant_id: req.user.tenantId }).first();
  if (!expert) return res.status(404).json({ error: 'Experte nicht gefunden' });
  if (!expert.email) return res.status(400).json({ error: 'Keine E-Mail-Adresse hinterlegt' });
  if (expert.user_id) {
    const consent = await db('consents')
      .where({ user_id: expert.user_id, zweck: 'talentpool' })
      .whereNull('revoked_at').where('expires_at', '>', db.fn.now()).first();
    if (!consent) return res.status(400).json({ error: 'Keine aktive Einwilligung, daher keine Erinnerung möglich. Bitte zuerst die Einladung senden.' });
  }
  const { availabilityReminderMail } = require('../providers/mail/templates');
  const token = signPurposeToken(expert.id, 'confirm-availability', '7d');
  try {
    const { rhythmusVon } = require('../utils/verfuegbarkeit');
    await getMailProvider().send(
      { to: expert.email, ...availabilityReminderMail(token, expert.vorname, rhythmusVon(expert)) },
      { tenantId: req.user.tenantId, templateKey: 'verfuegbarkeit_erinnerung', einzelkorrespondenz: true });
  } catch (err) {
    return res.status(502).json({ error: `Versand fehlgeschlagen: ${err.message}` });
  }
  await db('experts').where({ id: expert.id }).update({ last_availability_reminder_at: db.fn.now() });
  await req.audit({ action: 'reminder.availability_manuell', resource: 'experts', resourceId: expert.id });
  res.locals.auditLogged = true;
  res.json({ ok: true, message: `Erinnerung an ${expert.email} versendet.` });
});

/**
 * v1.20.0 — Direktmail an ausgewaehlte Experten (Admin). Freier Text mit
 * Platzhaltern {{vorname}} und {{nachname}}, geht an die uebergebenen IDs.
 * DSGVO: An Personen mit Konto nur mit aktiver Einwilligung; rein
 * administrativ importierte Kontakte (noch kein Konto) duerfen im Rahmen
 * der Anbahnung angeschrieben werden, das protokolliert die Outbox.
 */
router.post('/direktmail', requireRole('admin'), async (req, res) => {
  const ids = Array.isArray(req.body?.expert_ids) ? req.body.expert_ids.map(Number).filter(Boolean) : [];
  const subject = String(req.body?.subject || '').trim().slice(0, 200);
  const body = String(req.body?.body_text || '').trim().slice(0, 8000);
  if (!ids.length) return res.status(400).json({ error: 'Keine Empfänger ausgewählt' });
  if (!subject || !body) return res.status(400).json({ error: 'Betreff und Text erforderlich' });
  if (ids.length > 200) return res.status(400).json({ error: 'Maximal 200 Empfänger auf einmal' });

  const { render } = require('../utils/mailTemplates');
  const experten = await db('experts').whereIn('id', ids).where({ tenant_id: req.user.tenantId }).whereNotNull('email');
  let gesendet = 0;
  const uebersprungen = [];
  for (const ex of experten) {
    if (ex.user_id) {
      const consent = await db('consents')
        .where({ user_id: ex.user_id, zweck: 'talentpool' })
        .whereNull('revoked_at').where('expires_at', '>', db.fn.now()).first();
      if (!consent && ex.status !== 'eingeladen' && ex.status !== 'registriert') {
        uebersprungen.push(`${ex.email}: keine aktive Einwilligung`);
        continue;
      }
    }
    const msg = render({ subject, body_text: body }, { vorname: ex.vorname, nachname: ex.nachname });
    try {
      await getMailProvider().send({ to: ex.email, ...msg }, { tenantId: req.user.tenantId, templateKey: 'direktmail', einzelkorrespondenz: true });
      await db('audit_log').insert({
        tenant_id: req.user.tenantId, actor_id: req.user.id, action: 'expert.direktmail',
        resource: 'experts', resource_id: ex.id, new_value_json: JSON.stringify({ subject }), ip: req.ip,
      });
      gesendet++;
    } catch (err) { uebersprungen.push(`${ex.email}: ${err.message}`); }
  }
  res.locals.auditLogged = true;
  res.json({ ok: true, gesendet, uebersprungen,
    message: `${gesendet} Mail(s) versendet${uebersprungen.length ? `, ${uebersprungen.length} übersprungen` : ''}.` });
});

/**
 * v1.20.1 — Experten freigeben (einzeln oder mehrere). Selbstregistrierte
 * bleiben nach der Anmeldung auf 'registriert' und warten auf die Pruefung;
 * dieser Endpunkt schaltet sie frei (Status + Konto-Freigabe) oder setzt sie
 * wieder zurueck.
 */
router.post('/freigeben', requireRole('admin'), async (req, res) => {
  const ids = Array.isArray(req.body?.expert_ids) ? req.body.expert_ids.map(Number).filter(Boolean) : [];
  if (!ids.length) return res.status(400).json({ error: 'Keine Auswahl' });
  const freigeben = req.body?.freigeben !== false;
  const experten = await db('experts').whereIn('id', ids).where({ tenant_id: req.user.tenantId });
  for (const ex of experten) {
    await db('experts').where({ id: ex.id }).update({ status: freigeben ? 'freigegeben' : 'registriert' });
    if (ex.user_id) await db('users').where({ id: ex.user_id }).update({ is_approved: freigeben });
    await db('audit_log').insert({
      tenant_id: req.user.tenantId, actor_id: req.user.id,
      action: freigeben ? 'expert.freigegeben' : 'expert.freigabe_zurueck',
      resource: 'experts', resource_id: ex.id,
      old_value_json: JSON.stringify({ status: ex.status }), ip: req.ip,
    });
  }
  res.locals.auditLogged = true;
  res.json({ ok: true, anzahl: experten.length,
    message: `${experten.length} Profil(e) ${freigeben ? 'freigegeben' : 'zurückgesetzt'}.` });
});

/**
 * v1.21.0 — Regelkommunikation: Standardmail aus dem Expertenprofil senden
 * (Vorlage aus der Mailverwaltung, Platzhalter gefuellt, Outbox + Audit).
 */
router.post('/:id(\\d+)/standardmail', requireRole('admin'), async (req, res) => {
  const expert = await db('experts').where({ id: Number(req.params.id), tenant_id: req.user.tenantId }).first();
  if (!expert) return res.status(404).json({ error: 'Experte nicht gefunden' });
  if (!expert.email) return res.status(400).json({ error: 'Keine E-Mail-Adresse hinterlegt' });
  const key = String(req.body?.key || '');
  const { getTemplate, render, EDITABLE_KEYS } = require('../utils/mailTemplates');
  if (!EDITABLE_KEYS.includes(key)) return res.status(400).json({ error: 'Unbekannte Vorlage' });

  const APP_URL = process.env.APP_URL ||
    (process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : 'http://localhost:5173');
  const tpl = await getTemplate(req.user.tenantId, key);
  const msg = render(tpl, {
    vorname: expert.vorname, nachname: expert.nachname,
    link: `${APP_URL}/profil`, link_label: 'Profil vervollständigen',
  });
  try {
    await getMailProvider().send({ to: expert.email, ...msg }, { tenantId: req.user.tenantId, templateKey: key, einzelkorrespondenz: true });
  } catch (err) {
    return res.status(502).json({ error: `Versand fehlgeschlagen: ${err.message}` });
  }
  await req.audit({ action: 'expert.standardmail', resource: 'experts', resourceId: expert.id, newValue: { vorlage: key } });
  res.locals.auditLogged = true;
  res.json({ ok: true, message: `"${tpl.name}" an ${expert.email} versendet.` });
});

/**
 * v1.22.0 — Speicher-Pruefung: findet Dokumente, deren Datei fehlt
 * (typisch nach Deploys ohne Volume) und schreibt die Betroffenen an.
 * GET liefert den Befund, POST verschickt die Bitte um erneuten Upload.
 */
async function fehlendeDateien(tenantId) {
  const docs = await db('documents as d')
    .join('experts as e', 'e.id', 'd.expert_id')
    .where('e.tenant_id', tenantId)
    .select('d.id', 'd.filename', 'd.kategorie', 'd.version', 'd.storage_ref', 'd.uploaded_at',
      'e.id as expert_id', 'e.vorname', 'e.nachname', 'e.email');
  const betroffen = new Map();
  for (const d of docs) {
    if (storage.exists(d.storage_ref)) continue;
    const eintrag = betroffen.get(d.expert_id) || {
      expert_id: d.expert_id, vorname: d.vorname, nachname: d.nachname, email: d.email, dateien: [],
    };
    eintrag.dateien.push({ id: d.id, filename: d.filename, kategorie: d.kategorie, version: d.version, uploaded_at: d.uploaded_at });
    betroffen.set(d.expert_id, eintrag);
  }
  return { gesamt: docs.length, betroffen: [...betroffen.values()] };
}

/**
 * v1.35.0 — Wer hängt fest?
 *
 * Eingeladene Konten, die nie ein Passwort vergeben haben. Solange das so ist,
 * kommt die Person nicht hinein, und auf der Anmeldeseite sieht sie nur
 * "E-Mail oder Passwort falsch". Bisher musste man jede Akte einzeln öffnen,
 * um das zu bemerken. Hier steht es auf einen Blick, mit der Möglichkeit,
 * mehrere auf einmal noch einmal einzuladen.
 *
 * Sortiert nach Wartezeit, denn wer am längsten feststeckt, hat die Nachricht
 * am ehesten vergessen und braucht sie am dringendsten neu.
 */
router.get('/haengen-fest', requireRole('admin'), async (req, res) => {
  const rows = await db('experts as e')
    .join('users as u', 'u.id', 'e.user_id')
    .where('e.tenant_id', req.user.tenantId)
    .where('e.status', 'eingeladen')
    .leftJoin('consents as c', function beitritt() {
      this.on('c.user_id', 'u.id').andOn('c.zweck', db.raw('?', ['talentpool'])).andOnNull('c.revoked_at');
    })
    .whereNull('c.id')
    .select(
      'e.id', 'e.user_id', 'e.vorname', 'e.nachname', 'e.firma', 'e.email', 'e.linkedin',
      'e.vorreg_prio', 'e.vorreg_angeschrieben_am', 'e.invite_cycle_started_at',
      'e.invite_reminders_sent', 'e.pool_contact_id',
      'u.email as konto_email', 'u.email_verified_at', 'u.created_at as konto_seit',
    )
    .orderBy('u.created_at', 'asc');

  const userIds = rows.map((r) => r.user_id).filter(Boolean);

  // Am Passwort-Hash lässt sich nichts ablesen: Beim Einladen wird ein echter
  // bcrypt-Hash über einen Zufallswert gesetzt, damit die Spalte nicht leer
  // bleibt. Ob jemand selbst ein Passwort vergeben hat, steht deshalb im
  // Audit-Log, genauso wie es die Expertenakte seit v1.24.2 bestimmt.
  // Beide Abfragen laufen einmal für alle, nicht einmal je Kontakt.
  const holeActor = (aktionen) => (userIds.length
    ? db('audit_log').whereIn('action', aktionen).whereIn('actor_id', userIds)
      .distinct('actor_id').pluck('actor_id')
    : Promise.resolve([]));

  const [mitPasswort, angemeldet] = await Promise.all([
    holeActor(['auth.reset_password', 'auth.accept_invite']).then((x) => new Set(x)),
    holeActor(['auth.login']).then((x) => new Set(x)),
  ]);

  const liste = rows
    .filter((r) => !(mitPasswort.has(r.user_id) && angemeldet.has(r.user_id)))
    .map((r) => ({
      ...r,
      passwort_gesetzt: mitPasswort.has(r.user_id),
      jemals_angemeldet: angemeldet.has(r.user_id),
      wartet_tage: Math.floor((Date.now() - new Date(r.konto_seit).getTime()) / 86400000),
    }));

  res.json({
    kontakte: liste,
    zahlen: {
      gesamt: liste.length,
      ohne_passwort: liste.filter((x) => !x.passwort_gesetzt).length,
      nie_angemeldet: liste.filter((x) => !x.jemals_angemeldet).length,
      aus_dem_pool: liste.filter((x) => x.pool_contact_id).length,
    },
  });
});

/** Mehrere auf einmal erneut einladen. Gedrosselt, damit keine Welle rausgeht. */
router.post('/erneut-einladen', requireRole('admin'), async (req, res) => {
  const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(Number).filter(Boolean).slice(0, 50) : [];
  if (!ids.length) return res.status(400).json({ error: 'Keine Kontakte ausgewählt' });

  const { getTemplate, render } = require('../utils/mailTemplates');
  const APP_URL = process.env.APP_URL
    || (process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : 'http://localhost:5173');

  const ergebnis = { verschickt: [], uebersprungen: [] };
  for (const id of ids) {
    const e = await db('experts').where({ id, tenant_id: req.user.tenantId, status: 'eingeladen' }).first();
    if (!e || !e.user_id || !e.email) { ergebnis.uebersprungen.push({ id, grund: 'kein Konto oder keine Adresse' }); continue; }
    const consent = await db('consents')
      .where({ user_id: e.user_id, zweck: 'talentpool' }).whereNull('revoked_at').first();
    if (consent) { ergebnis.uebersprungen.push({ id, grund: 'hat bereits eingewilligt' }); continue; }
    try {
      const token = signPurposeToken(e.user_id, 'expert-invite', '14d');
      const tpl = await getTemplate(req.user.tenantId, 'einladung_bestand');
      const msg = render(tpl, {
        vorname: e.vorname, nachname: e.nachname,
        link: `${APP_URL}/einladung?token=${encodeURIComponent(token)}`, link_label: 'Zugang aktivieren',
      });
      await getMailProvider().send({ to: e.email, ...msg },
        { tenantId: req.user.tenantId, templateKey: 'einladung_bestand', einzelkorrespondenz: true });
      ergebnis.verschickt.push({ id, email: e.email });
    } catch (err) {
      ergebnis.uebersprungen.push({ id, grund: err.message });
    }
  }

  await req.audit({
    action: 'expert.erneut_eingeladen', resource: 'experts',
    newValue: { verschickt: ergebnis.verschickt.length, uebersprungen: ergebnis.uebersprungen.length },
  });
  res.locals.auditLogged = true;
  res.json({
    ok: true, ...ergebnis,
    message: `${ergebnis.verschickt.length} Einladung(en) erneut verschickt, ${ergebnis.uebersprungen.length} übersprungen.`,
  });
});

router.get('/speicher-check', requireRole('admin'), async (req, res) => {
  const befund = await fehlendeDateien(req.user.tenantId);
  res.json({
    ...befund,
    fehlend: befund.betroffen.reduce((s, b) => s + b.dateien.length, 0),
    hinweis: befund.betroffen.length
      ? 'Fehlende Dateien deuten auf ein fehlendes Railway-Volume hin (STORAGE_DIR). Bitte zuerst Volume einrichten, dann die Betroffenen anschreiben.'
      : 'Alle hinterlegten Dateien sind vorhanden.',
  });
});

router.post('/speicher-check/anschreiben', requireRole('admin'), async (req, res) => {
  const { betroffen } = await fehlendeDateien(req.user.tenantId);
  const { getTemplate, render } = require('../utils/mailTemplates');
  const APP_URL = process.env.APP_URL ||
    (process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : 'http://localhost:5173');
  const tpl = await getTemplate(req.user.tenantId, 'datei_erneut_hochladen');

  let gesendet = 0;
  const fehler = [];
  for (const b of betroffen) {
    if (!b.email) { fehler.push(`${b.vorname} ${b.nachname}: keine E-Mail`); continue; }
    const liste = b.dateien.map((d) => `${d.filename} (${d.kategorie})`).join('\n');
    const msg = render(tpl, {
      vorname: b.vorname, nachname: b.nachname, dateien: liste,
      link: `${APP_URL}/profil`, link_label: 'Datei erneut hochladen',
    });
    try {
      await getMailProvider().send({ to: b.email, ...msg }, { tenantId: req.user.tenantId, templateKey: 'datei_erneut_hochladen', einzelkorrespondenz: true });
      await db('audit_log').insert({
        tenant_id: req.user.tenantId, actor_id: req.user.id, action: 'expert.datei_nachforderung',
        resource: 'experts', resource_id: b.expert_id,
        new_value_json: JSON.stringify({ dateien: b.dateien.map((d) => d.filename) }), ip: req.ip,
      });
      gesendet++;
    } catch (err) { fehler.push(`${b.email}: ${err.message}`); }
  }
  res.locals.auditLogged = true;
  res.json({ ok: true, gesendet, fehler,
    message: `${gesendet} Person(en) um erneuten Upload gebeten${fehler.length ? `, ${fehler.length} Fehler` : ''}.` });
});

/**
 * v1.24.0 — Verwaiste Einträge aufräumen: Dokumente, deren Datei im Speicher
 * fehlt, werden gelöscht. Sie sind für niemanden mehr nutzbar und blockieren
 * nur die Ansicht. Jede Löschung landet im Audit-Log.
 */
router.post('/speicher-check/aufraeumen', requireRole('admin'), async (req, res) => {
  const { betroffen } = await fehlendeDateien(req.user.tenantId);
  let geloescht = 0;
  for (const b of betroffen) {
    const ids = b.dateien.map((d) => d.id);
    await db('documents').whereIn('id', ids).delete();
    geloescht += ids.length;
    await db('audit_log').insert({
      tenant_id: req.user.tenantId, actor_id: req.user.id, action: 'document.delete_verwaist',
      resource: 'experts', resource_id: b.expert_id,
      old_value_json: JSON.stringify({ dateien: b.dateien.map((d) => d.filename) }), ip: req.ip,
    });
  }
  res.locals.auditLogged = true;
  res.json({
    ok: true, geloescht, profile: betroffen.length,
    message: geloescht
      ? `${geloescht} verwaiste Einträge bei ${betroffen.length} Profil(en) gelöscht.`
      : 'Es gab nichts aufzuräumen.',
  });
});

/** Eigenes Profil (Experte). */
router.get('/me', async (req, res) => {
  const expert = await db('experts').where({ user_id: req.user.id }).first();
  if (!expert) return res.status(404).json({ error: 'Kein Expertenprofil vorhanden' });
  req.params.id = expert.id;
  return detail(req, res, expert);
});

/** Detail (Admin oder Inhaber). */
router.get('/:id(\\d+)', async (req, res) => {
  const expert = await db('experts')
    .where({ id: Number(req.params.id), tenant_id: req.user.tenantId })
    .first();
  if (!expert) return res.status(404).json({ error: 'Experte nicht gefunden' });
  if (req.user.role !== 'admin' && expert.user_id !== req.user.id) {
    return res.status(403).json({ error: 'Keine Berechtigung' });
  }
  if (expert.user_id !== req.user.id) {
    await db('experts').where({ id: expert.id }).increment('profil_views', 1); // aggregierter Zähler
  }
  return detail(req, res, expert);
});

/** Die laufenden Beteiligungen und Mandate einer Person, für die Akte. */
async function laeuftGerade(expertId, tenantId) {
  const beteiligungen = await db('applications as a')
    .join('projects as p', 'p.id', 'a.project_id')
    .where({ 'a.expert_id': expertId, 'a.tenant_id': tenantId })
    .whereIn('a.status', LAUFEND)
    .select('a.id', 'a.status', 'a.stage_changed_at', 'a.updated_at', 'a.created_at',
      'a.anfrage_am', 'a.anfrage_frist', 'a.antwort_am', 'a.verfuegbar_ab', 'a.auslastung',
      'p.id as projekt_id', 'p.name as projekt_name');

  const mandate = await db('engagements as g')
    .join('projects as p', 'p.id', 'g.project_id')
    .where({ 'g.expert_id': expertId, 'g.tenant_id': tenantId, 'g.status': 'aktiv' })
    .select('g.id', 'g.start', 'g.ende', 'p.id as projekt_id', 'p.name as projekt_name');

  const jetzt = new Date();
  return {
    beteiligungen: beteiligungen.map((b) => ({ ...b, schritt: naechsterSchritt(b, jetzt) })),
    mandate,
  };
}

async function detail(req, res, expert) {
  const [educations, careerSteps, referenzen, refVorschlaege] = await Promise.all([
    db('educations').where({ expert_id: expert.id }).orderBy('id'),
    db('career_steps').where({ expert_id: expert.id }).orderBy('id'),
    // v1.57.0: Die dritte Gattung. Ein Mandat ist weder Anstellung noch
    // Ausbildung, und für einen Interim-Manager ist es das Verkaufsargument.
    require('../utils/projektreferenzen').liste(db, expert.id),
    require('../utils/projektreferenzen').vorschlaege(db, expert.id),
  ]);
  const watch = await db('watchlist').where({ user_id: req.user.id, expert_id: expert.id }).first();
  // v1.24.2: Zustand des Logins sichtbar machen. Ohne das sieht man von außen
  // nicht, warum jemand nicht hereinkommt.
  const kontoUser = expert.user_id ? await db('users').where({ id: expert.user_id }).first() : null;
  const letzterLogin = kontoUser
    ? await db('audit_log').where({ action: 'auth.login', actor_id: kontoUser.id }).orderBy('id', 'desc').first()
    : null;
  const konto = kontoUser ? {
    email: kontoUser.email,
    email_bestaetigt: Boolean(kontoUser.email_verified_at),
    passwort_gesetzt: Boolean(await db('audit_log')
      .whereIn('action', ['auth.reset_password', 'auth.accept_invite']).andWhere('actor_id', kontoUser.id).first()),
    letzter_login: letzterLogin?.created_at || null,
    email_weicht_ab: expert.email && String(expert.email).trim().toLowerCase() !== String(kontoUser.email).trim().toLowerCase()
      ? kontoUser.email : null,
  } : null;
  const block = await db('blocklist').where({ user_id: req.user.id, expert_id: expert.id }).first();
  const [skills, documents, availabilities, rates, consent] = await Promise.all([
    db('expert_skills')
      .join('skills', 'skills.id', 'expert_skills.skill_id')
      .where('expert_id', expert.id)
      .select('skills.id', 'skills.name', 'skills.kategorie', 'skills.is_approved', 'expert_skills.level', 'expert_skills.jahre'),
    db('documents').where({ expert_id: expert.id }).orderBy([{ column: 'kategorie' }, { column: 'version', order: 'desc' }]),
    db('availabilities').where({ expert_id: expert.id }).orderBy('ab_datum', 'asc'),
    db('rates').where({ expert_id: expert.id }).orderBy('created_at', 'desc'),
    expert.user_id
      ? db('consents').where({ user_id: expert.user_id, zweck: 'talentpool' }).whereNull('revoked_at').orderBy('granted_at', 'desc').first()
      : null,
  ]);
  res.json({
    expert,
    // v1.41.0: Die Anschrift getrennt, plus die gerechnete Anzeige. Die Zeile
    // wird nirgends gespeichert, sonst wäre sie nach der ersten Korrektur falsch.
    anschrift: {
      strasse: expert.strasse, hausnummer: expert.hausnummer,
      adresszusatz: expert.adresszusatz, plz: expert.plz,
      ort: expert.adresse_ort, land: expert.adresse_land,
      quelle: expert.adresse_quelle, am: expert.adresse_am,
    },
    anschrift_zeilen: anzeigeZeilen({
      strasse: expert.strasse, hausnummer: expert.hausnummer,
      adresszusatz: expert.adresszusatz, plz: expert.plz,
      ort: expert.adresse_ort, land: expert.adresse_land,
    }),
    konto,
    // v1.45.0: Woran der Mensch gerade hängt. Steht in der Akte, weil die
    // Frage dort aufkommt: Man schlägt jemanden auf und will wissen, ob er
    // überhaupt zu haben ist.
    laeuft: await laeuftGerade(expert.id, req.user.tenantId),
    educations,
    career_steps: careerSteps,
    projektreferenzen: referenzen,
    referenz_vorschlaege: refVorschlaege,
    watch: watch ? { notiz: watch.notiz } : null,
    blocked: Boolean(block),
    skills,
    // interne Pfade nicht leaken, aber sichtbar machen, wenn die Datei im Speicher fehlt
    documents: documents.map(({ storage_ref, ...d }) => ({ ...d, datei_fehlt: !storage.exists(storage_ref) })),
    availabilities,
    rates,
    consent: consent
      ? { granted_at: consent.granted_at, expires_at: consent.expires_at, text_version: consent.text_version }
      : null,
  });
}

/** Dokument herunterladen (Admin oder Inhaber) — der "Tresor"-Zugriff. */
router.get('/:id(\\d+)/documents/:docId(\\d+)/download', async (req, res) => {
  const expert = await db('experts').where({ id: Number(req.params.id), tenant_id: req.user.tenantId }).first();
  if (!expert) return res.status(404).json({ error: 'Experte nicht gefunden' });
  if (req.user.role !== 'admin' && expert.user_id !== req.user.id) {
    return res.status(403).json({ error: 'Keine Berechtigung' });
  }
  const doc = await db('documents').where({ id: Number(req.params.docId), expert_id: expert.id }).first();
  if (!doc) return res.status(404).json({ error: 'Dokument nicht gefunden' });
  if (!storage.exists(doc.storage_ref)) {
    return res.status(410).json({
      error: 'Die Datei liegt nicht mehr im Speicher. Meist fehlt in Railway das Volume (STORAGE_DIR), dann gehen Uploads bei jedem Deploy verloren. Bitte Volume einrichten und die Datei erneut hochladen.',
    });
  }
  await req.audit({ action: 'document.download', resource: 'documents', resourceId: doc.id });
  res.setHeader('Content-Type', doc.mimetype || 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(doc.filename)}"`);
  storage.createReadStream(doc.storage_ref).pipe(res);
});

/** v1.4.0 — Dokument im Browser ansehen (inline statt Download), gleicher Tresor-Zugriffsschutz. */
router.get('/:id(\\d+)/documents/:docId(\\d+)/view', async (req, res) => {
  const expert = await db('experts').where({ id: Number(req.params.id), tenant_id: req.user.tenantId }).first();
  if (!expert) return res.status(404).json({ error: 'Experte nicht gefunden' });
  if (req.user.role !== 'admin' && expert.user_id !== req.user.id) {
    return res.status(403).json({ error: 'Keine Berechtigung' });
  }
  const doc = await db('documents').where({ id: Number(req.params.docId), expert_id: expert.id }).first();
  if (!doc) return res.status(404).json({ error: 'Dokument nicht gefunden' });
  if (!storage.exists(doc.storage_ref)) {
    return res.status(410).json({
      error: 'Die Datei liegt nicht mehr im Speicher. Meist fehlt in Railway das Volume (STORAGE_DIR), dann gehen Uploads bei jedem Deploy verloren. Bitte Volume einrichten und die Datei erneut hochladen.',
    });
  }
  await req.audit({ action: 'document.view', resource: 'documents', resourceId: doc.id });
  res.setHeader('Content-Type', doc.mimetype || 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(doc.filename)}"`);
  storage.createReadStream(doc.storage_ref).pipe(res);
});

/** v1.5.0 — Beraterprofil als PPTX im Phalanx-Format (Admin). */
router.get('/:id(\\d+)/profil-pptx', requireRole('admin'), async (req, res) => {
  const expert = await db('experts').where({ id: Number(req.params.id), tenant_id: req.user.tenantId }).first();
  if (!expert) return res.status(404).json({ error: 'Experte nicht gefunden' });
  const { expertToProfile, ANSPRECHPARTNER } = require('../utils/profileData');
  const { buildProfilePptx } = require('../utils/profilePptx');
  const profil = await expertToProfile(expert, { mitFoto: true });
  const buf = await buildProfilePptx({ profiles: [profil], ansprechpartner: ANSPRECHPARTNER });
  await req.audit({ action: 'expert.pptx_export', resource: 'experts', resourceId: expert.id });
  res.locals.auditLogged = true;
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.presentationml.presentation');
  res.setHeader('Content-Disposition', `attachment; filename="Phalanx-Profil-${encodeURIComponent(expert.nachname)}.pptx"`);
  res.send(buf);
});

/** Dokument hochladen (Admin) — neue Version, nie überschreiben. */
router.post('/:id(\\d+)/documents', requireRole('admin'), upload.single('file'), async (req, res) => {
  const expert = await db('experts').where({ id: Number(req.params.id), tenant_id: req.user.tenantId }).first();
  if (!expert) return res.status(404).json({ error: 'Experte nicht gefunden' });
  if (!req.file) return res.status(400).json({ error: 'Datei fehlt' });
  if (!isPdfBuffer(req.file.buffer)) return res.status(400).json({ error: 'Datei ist kein gültiges PDF' });
  const kategorie = String(req.body.kategorie || 'referenz');
  const last = await db('documents').where({ expert_id: expert.id, kategorie }).max('version as v').first();
  const version = (last?.v || 0) + 1;
  const relPath = `experts/${expert.id}/${kategorie}-v${version}-${Date.now()}.pdf`;
  await storage.save(relPath, req.file.buffer);
  const [doc] = await db('documents')
    .insert({
      tenant_id: req.user.tenantId,
      expert_id: expert.id,
      kategorie,
      sprache: req.body.sprache || null,
      filename: req.file.originalname,
      version,
      storage_ref: relPath,
      mimetype: req.file.mimetype,
      size_bytes: req.file.size,
      uploaded_by: req.user.id,
    })
    .returning(['id', 'kategorie', 'filename', 'version']);
  await req.audit({ action: 'document.upload', resource: 'documents', resourceId: doc.id, newValue: doc });
  res.status(201).json({ ok: true, document: doc });
});

/**
 * v1.24.2 — Zugang einrichten: schickt dem Experten einen Link, mit dem er sich
 * ein Passwort setzen kann. Gedacht für administrativ importierte Konten, die nie
 * ein Passwort bekommen haben, und als Nothilfe, wenn jemand nicht hereinkommt.
 * Der Link gilt sieben Tage, das Setzen bestätigt zugleich die Adresse.
 */
router.post('/:id(\\d+)/konto/zugang-link', requireRole('admin'), async (req, res) => {
  const expert = await db('experts').where({ id: Number(req.params.id), tenant_id: req.user.tenantId }).first();
  if (!expert) return res.status(404).json({ error: 'Experte nicht gefunden' });
  if (!expert.user_id) return res.status(400).json({ error: 'Zu diesem Profil gehört kein Benutzerkonto' });
  const user = await db('users').where({ id: expert.user_id }).first();
  if (!user) return res.status(404).json({ error: 'Benutzerkonto nicht gefunden' });

  const ziel = String(req.body?.email || user.email || expert.email || '').trim().toLowerCase();
  if (!ziel) return res.status(400).json({ error: 'Keine E-Mail-Adresse hinterlegt' });
  if (ziel !== String(user.email).trim().toLowerCase()) {
    const belegt = await db('users').whereRaw('lower(trim(email)) = ?', [ziel]).whereNot('id', user.id).first();
    if (belegt) return res.status(409).json({ error: 'Diese Adresse gehört bereits zu einem anderen Konto' });
    await db('users').where({ id: user.id }).update({ email: ziel });
  }

  const APP_URL = process.env.APP_URL ||
    (process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : 'http://localhost:5173');
  const token = signPurposeToken(user.id, 'reset-password', '7d');
  const link = `${APP_URL}/reset-password?token=${encodeURIComponent(token)}`;
  const text = `Hallo ${expert.vorname},

hier ist dein Zugang zum Phalanx Expert Network. Über diesen Link vergibst du dir ein eigenes Passwort:

${link}

Der Link gilt sieben Tage. Danach meldest du dich mit ${ziel} und deinem neuen Passwort an.

Herzliche Grüße
Christian`;
  await getMailProvider().send({
    to: ziel,
    subject: 'Dein Zugang zum Phalanx Expert Network',
    text,
    html: text.split(/\n{2,}/).map((abs) => `<p>${abs.replace(/\n/g, '<br />')}</p>`).join('\n'),
  }, { tenantId: req.user.tenantId, templateKey: 'zugang_link' });

  await req.audit({ action: 'expert.zugang_link', resource: 'experts', resourceId: expert.id, newValue: { an: ziel } });
  res.locals.auditLogged = true;
  res.json({ ok: true, message: `Zugangslink an ${ziel} verschickt, gültig für sieben Tage.` });
});

/** v1.24.0 — Dokument löschen (Admin). Auch möglich, wenn die Datei fehlt. */
router.delete('/:id(\\d+)/documents/:docId(\\d+)', requireRole('admin'), async (req, res) => {
  const expert = await db('experts').where({ id: Number(req.params.id), tenant_id: req.user.tenantId }).first();
  if (!expert) return res.status(404).json({ error: 'Experte nicht gefunden' });
  const doc = await db('documents').where({ id: Number(req.params.docId), expert_id: expert.id }).first();
  if (!doc) return res.status(404).json({ error: 'Dokument nicht gefunden' });
  await storage.remove(doc.storage_ref).catch(() => {});
  await db('documents').where({ id: doc.id }).delete();
  await req.audit({ action: 'document.delete', resource: 'documents', resourceId: doc.id, oldValue: doc });
  res.locals.auditLogged = true;
  res.json({ ok: true, message: `${doc.filename} gelöscht.` });
});

/* ============================== Sprint 4: Audit & DSGVO ============================== */

/** Änderungsverlauf eines Experten (Admin) — über alle verknüpften Ressourcen. */
router.get('/:id(\\d+)/audit', requireRole('admin'), async (req, res) => {
  const expertId = Number(req.params.id);
  const expert = await db('experts').where({ id: expertId, tenant_id: req.user.tenantId }).first();
  if (!expert) return res.status(404).json({ error: 'Experte nicht gefunden' });
  const rows = await db('audit_log as a')
    .leftJoin('users as u', 'u.id', 'a.actor_id')
    .where('a.tenant_id', req.user.tenantId)
    .whereNot('a.action', 'auth.login')
    .where(function () {
      this.where(function () { this.where('a.resource', 'experts').andWhere('a.resource_id', expertId); })
        .orWhere(function () { this.where('a.resource', 'rates').whereIn('a.resource_id', db('rates').select('id').where('expert_id', expertId)); })
        .orWhere(function () { this.where('a.resource', 'documents').whereIn('a.resource_id', db('documents').select('id').where('expert_id', expertId)); })
        .orWhere(function () { this.where('a.resource', 'availabilities').whereIn('a.resource_id', db('availabilities').select('id').where('expert_id', expertId)); });
      if (expert.user_id) {
        this.orWhere(function () { this.whereIn('a.resource', ['users', 'consents']).andWhere('a.actor_id', expert.user_id); });
      }
    })
    .select('a.*', 'u.email as actor_email')
    .orderBy('a.ts', 'desc')
    .limit(300);
  res.json({ rows });
});

/** DSGVO-Datenexport (Art. 20) — ZIP mit Profil-JSON und allen Dokumenten. */
router.get('/me/export', async (req, res) => {
  const archiver = require('archiver');
  const expert = await db('experts').where({ user_id: req.user.id }).first();
  if (!expert) return res.status(404).json({ error: 'Kein Expertenprofil vorhanden' });
  const [skills, documents, availabilities, rates, consents, ratings] = await Promise.all([
    db('expert_skills').join('skills', 'skills.id', 'expert_skills.skill_id').where('expert_id', expert.id).select('skills.name', 'skills.kategorie'),
    db('documents').where({ expert_id: expert.id }),
    db('availabilities').where({ expert_id: expert.id }),
    db('rates').where({ expert_id: expert.id }),
    db('consents').where({ user_id: req.user.id }),
    db('ratings').where({ expert_id: expert.id }).select('typ', 'sterne', 'kriterien_json', 'kommentar', 'created_at').catch(() => []),
  ]);
  await req.audit({ action: 'expert.data_export', resource: 'experts', resourceId: expert.id });

  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', 'attachment; filename="meine-daten-phalanx-expert-network.zip"');
  const zip = archiver('zip');
  zip.pipe(res);
  const { storage_refs, docsMeta } = documents.reduce(
    (acc, d) => {
      acc.storage_refs.push(d);
      const { storage_ref, ...meta } = d;
      acc.docsMeta.push(meta);
      return acc;
    },
    { storage_refs: [], docsMeta: [] }
  );
  zip.append(
    JSON.stringify({ profil: expert, skills, verfuegbarkeiten: availabilities, tagessaetze: rates, einwilligungen: consents, bewertungen: ratings, dokumente: docsMeta }, null, 2),
    { name: 'meine-daten.json' }
  );
  for (const d of storage_refs) {
    if (storage.exists(d.storage_ref)) zip.append(storage.createReadStream(d.storage_ref), { name: `dokumente/${d.kategorie}-v${d.version}-${d.filename}` });
  }
  await zip.finalize();
});

/* ============================== Sprint 3: Pflege ============================== */

const profileSchema = z.object({
  anrede: z.enum(['herr', 'frau', 'divers']).nullable().optional(),
  titel: z.string().max(60).nullable().optional(),
  vorname: z.string().min(1).max(100).optional(),
  nachname: z.string().min(1).max(100).optional(),
  firma: z.string().max(150).nullable().optional(),
  berufsbezeichnung: z.string().max(200).nullable().optional(),
  kurzprofil: z.string().max(3000).nullable().optional(),
  // v1.41.0: Getrennte Felder nach gemeinsamem Standard. plz und hausnummer
  // sind Text: 01067 wäre als Zahl 1067, und "28a" ist keine Zahl.
  strasse: z.string().max(200).nullable().optional(),
  hausnummer: z.string().max(20).nullable().optional(),
  adresszusatz: z.string().max(200).nullable().optional(),
  plz: z.string().max(10).nullable().optional(),
  adresse_ort: z.string().max(120).nullable().optional(),
  adresse_land: z.string().length(2).nullable().optional(),
  // Das alte Feld bleibt annehmbar, solange nicht alles umgestellt ist.
  adresse_json: z.object({
    strasse: z.string().max(150).optional(),
    plz: z.string().max(12).optional(),
    ort: z.string().max(100).optional(),
    land: z.string().max(60).optional(),
  }).optional(),
  telefon: z.string().max(40).nullable().optional(),
  mobil: z.string().max(40).nullable().optional(),
  email: z.string().email().optional(),
  linkedin: z.string().max(250).nullable().optional(),
  webseite: z.string().max(250).nullable().optional(),
  ust_id: z.string().max(30).nullable().optional(),
  steuernummer: z.string().max(30).nullable().optional(),
  iban: z.string().max(40).nullable().optional(),
  bic: z.string().max(15).nullable().optional(),
  ort: z.string().max(100).nullable().optional(),
  land: z.string().max(60).nullable().optional(),
  reisebereitschaft: z.string().max(100).nullable().optional(),
  arbeitsmodell: z.enum(['remote', 'hybrid', 'vor_ort']).nullable().optional(),
  sprachen_json: z.array(z.object({ sprache: z.string().max(40), niveau: z.string().max(40) })).optional(),
  status: z.enum(['eingeladen', 'registriert', 'freigegeben', 'inaktiv']).optional(), // nur Admin
  // v1.53.0: Wie oft nach der Verfügbarkeit gefragt wird. Null nimmt die
  // eigene Wahl zurück, dann gilt wieder der Standard.
  rhythmus_tage: z.union([z.literal(28), z.literal(56), z.literal(84)]).nullable().optional(),
});

const rateSchema = z.object({
  kategorie: z.enum(['remote', 'vor_ort', 'interim', 'projektleitung', 'beratung']),
  satz_von_eur: z.number().int().min(1).max(20000),
  satz_bis_eur: z.number().int().min(1).max(20000).nullable().optional(),
  gueltig_ab: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

const skillSchema = z.object({
  name: z.string().min(2).max(80),
  kategorie: z.enum(['kompetenz', 'technologie', 'rolle', 'branche', 'zertifikat']),
});

async function updateProfile(req, res, expert, { allowStatus }) {
  const parsed = profileSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: ersterFehler(parsed.error) });
  const data = { ...parsed.data };
  if (!allowStatus) delete data.status; // Experten können sich nicht selbst freigeben
  if (data.adresse_json) data.adresse_json = JSON.stringify(data.adresse_json);
  // Wer die Adresse von Hand ändert, setzt damit auch die Herkunft: Ab jetzt
  // ist sie erfasst und nicht mehr zerlegt oder aus dem Pool.
  const adressfeld = ['strasse', 'hausnummer', 'adresszusatz', 'plz', 'adresse_ort', 'adresse_land'];
  if (adressfeld.some((f) => data[f] !== undefined)) {
    data.adresse_quelle = 'erfasst';
    data.adresse_am = new Date();
    if (data.adresse_land) data.adresse_land = String(data.adresse_land).toUpperCase();
  }
  if (data.sprachen_json) data.sprachen_json = JSON.stringify(data.sprachen_json);
  // v1.53.0: Wer den Rhythmus setzt, hinterlässt auch, wann und von wem.
  // Sonst steht in einem halben Jahr bei einem Einzelnen eine andere Zahl,
  // und niemand weiß mehr, ob er darum gebeten hat.
  if (data.rhythmus_tage !== undefined) {
    data.rhythmus_gesetzt_am = data.rhythmus_tage === null ? null : new Date();
    data.rhythmus_quelle = data.rhythmus_tage === null ? null : (allowStatus ? 'admin' : 'experte');
  }
  if (!Object.keys(data).length) return res.status(400).json({ error: 'Keine Änderungen übergeben' });

  const oldValues = {};
  for (const k of Object.keys(data)) oldValues[k] = expert[k];
  const [updated] = await db('experts').where({ id: expert.id }).update(data).returning('*');
  await req.audit({
    action: 'expert.update',
    resource: 'experts',
    resourceId: expert.id,
    oldValue: oldValues,
    newValue: data,
  });
  res.locals.auditLogged = true;
  res.json({ ok: true, expert: updated });
}

/** Profil bearbeiten — Experte (eigenes Profil). */
router.put('/me', async (req, res) => {
  const expert = await db('experts').where({ user_id: req.user.id }).first();
  if (!expert) return res.status(404).json({ error: 'Kein Expertenprofil vorhanden' });
  return updateProfile(req, res, expert, { allowStatus: false });
});

/** Profil bearbeiten — Admin. */
router.put('/:id(\\d+)', requireRole('admin'), async (req, res) => {
  const expert = await db('experts').where({ id: Number(req.params.id), tenant_id: req.user.tenantId }).first();
  if (!expert) return res.status(404).json({ error: 'Experte nicht gefunden' });
  return updateProfile(req, res, expert, { allowStatus: true });
});

async function addRate(req, res, expert) {
  const parsed = rateSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Ungültige Satzangaben' });
  const d = parsed.data;
  if (d.satz_bis_eur && d.satz_bis_eur < d.satz_von_eur) {
    return res.status(400).json({ error: '„bis"-Satz darf nicht unter dem „von"-Satz liegen' });
  }
  const [rate] = await db('rates')
    .insert({
      tenant_id: expert.tenant_id,
      expert_id: expert.id,
      kategorie: d.kategorie,
      satz_von_eur: d.satz_von_eur,
      satz_bis_eur: d.satz_bis_eur || null,
      gueltig_ab: d.gueltig_ab,
      created_by: req.user.id,
    })
    .returning('*');
  await req.audit({ action: 'rate.add', resource: 'rates', resourceId: rate.id, newValue: d });
  res.locals.auditLogged = true;
  res.status(201).json({ ok: true, rate });
}

/** Tagessatz erfassen — Experte (Insert-only, Historie bleibt). */
router.post('/me/rates', async (req, res) => {
  const expert = await db('experts').where({ user_id: req.user.id }).first();
  if (!expert) return res.status(404).json({ error: 'Kein Expertenprofil vorhanden' });
  return addRate(req, res, expert);
});

/** Tagessatz erfassen — Admin. */
router.post('/:id(\\d+)/rates', requireRole('admin'), async (req, res) => {
  const expert = await db('experts').where({ id: Number(req.params.id), tenant_id: req.user.tenantId }).first();
  if (!expert) return res.status(404).json({ error: 'Experte nicht gefunden' });
  return addRate(req, res, expert);
});

/** Skill hinzufügen — Admin (legt Skill bei Bedarf an). */
router.post('/:id(\\d+)/skills', requireRole('admin'), async (req, res) => {
  const parsed = skillSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Ungültige Skill-Angaben' });
  const expert = await db('experts').where({ id: Number(req.params.id), tenant_id: req.user.tenantId }).first();
  if (!expert) return res.status(404).json({ error: 'Experte nicht gefunden' });
  let skill = await db('skills').whereRaw('lower(name) = lower(?)', [parsed.data.name]).first();
  if (!skill) [skill] = await db('skills').insert({ name: parsed.data.name, kategorie: parsed.data.kategorie }).returning('*');
  await db('expert_skills').insert({ expert_id: expert.id, skill_id: skill.id }).onConflict(['expert_id', 'skill_id']).ignore();
  await req.audit({ action: 'expert.skill_add', resource: 'experts', resourceId: expert.id, newValue: { skill: skill.name } });
  res.locals.auditLogged = true;
  res.status(201).json({ ok: true, skill });
});

/** Skill entfernen — Admin. */
router.delete('/:id(\\d+)/skills/:skillId(\\d+)', requireRole('admin'), async (req, res) => {
  const expert = await db('experts').where({ id: Number(req.params.id), tenant_id: req.user.tenantId }).first();
  if (!expert) return res.status(404).json({ error: 'Experte nicht gefunden' });
  const skill = await db('skills').where({ id: Number(req.params.skillId) }).first();
  await db('expert_skills').where({ expert_id: expert.id, skill_id: Number(req.params.skillId) }).delete();
  await req.audit({ action: 'expert.skill_remove', resource: 'experts', resourceId: expert.id, oldValue: { skill: skill?.name } });
  res.locals.auditLogged = true;
  res.json({ ok: true });
});

/**
 * v1.0.2 — Experten LÖSCHEN (Admin, Art. 17 DSGVO):
 * Entfernt Profil, Verknüpfungen, Konto, Einwilligungen und Tresor-Dateien;
 * Audit-Einträge werden anonymisiert (Append-only-Trigger dafür kurzzeitig,
 * protokolliert deaktiviert) und ein Lösch-Nachweis geschrieben.
 */
/**
 * v1.61.0 — Wer gehen möchte.
 *
 * Eine Löschung, die per Mail angefragt wird, muss jemanden erreichen.
 * Ohne diese Liste steht die Anfrage in der Datenbank und sonst nirgends,
 * und die Frist aus Art. 12 DSGVO läuft trotzdem.
 */
router.get('/loeschanfragen', requireRole('admin'), async (req, res) => {
  const zeilen = await db('experts')
    .where({ tenant_id: req.user.tenantId })
    .whereNotNull('loeschung_angefragt_am')
    .select('id', 'vorname', 'nachname', 'email', 'firma', 'loeschung_angefragt_am')
    .orderBy('loeschung_angefragt_am', 'asc');

  res.json({
    anfragen: zeilen.map((z) => {
      const tage = Math.floor((Date.now() - new Date(z.loeschung_angefragt_am)) / 86400000);
      return {
        ...z,
        wartet_tage: tage,
        // Art. 12 Abs. 3 DSGVO: einen Monat. Ab drei Wochen wird es eng.
        dringend: tage >= 21,
      };
    }),
  });
});

router.delete('/:id(\\d+)', requireRole('admin'), async (req, res) => {
  const expert = await db('experts').where({ id: Number(req.params.id), tenant_id: req.user.tenantId }).first();
  if (!expert) return res.status(404).json({ error: 'Experte nicht gefunden' });
  const { deleteExpertCascade } = require('../utils/expertDeletion');
  await deleteExpertCascade(expert, {
    tenantId: req.user.tenantId, actorId: req.user.id,
    grund: 'Löschung durch Admin (Art. 17 DSGVO)', ip: req.ip,
  });
  res.locals.auditLogged = true;
  res.json({ ok: true, message: 'Experte vollständig gelöscht (Audit anonymisiert, Nachweis protokolliert).' });
});

/* ============================== v1.3.0 ============================== */

/** Experten-Dashboard-Kennzahlen (Rolle expert). */
router.get('/me/dashboard', async (req, res) => {
  const expert = await db('experts').where({ user_id: req.user.id }).first();
  if (!expert) return res.status(404).json({ error: 'Kein Expertenprofil vorhanden' });

  // Profil-Vollständigkeit: 10 Bausteine à 10 %
  const [skillCount, rateCount, availCount, cvCount, eduCount, stepCount] = await Promise.all([
    db('expert_skills').where({ expert_id: expert.id }).count('* as c').first(),
    db('rates').where({ expert_id: expert.id }).count('* as c').first(),
    db('availabilities').where({ expert_id: expert.id }).count('* as c').first(),
    db('documents').where({ expert_id: expert.id, kategorie: 'cv' }).count('* as c').first(),
    db('educations').where({ expert_id: expert.id }).count('* as c').first(),
    db('career_steps').where({ expert_id: expert.id }).count('* as c').first(),
  ]);
  const checks = {
    kurzprofil: Boolean(expert.kurzprofil),
    kontakt: Boolean(expert.mobil || expert.telefon),
    // v1.41.0: Vollständig heißt jetzt, dass die getrennten Felder stehen.
    // Das alte Sammelfeld zählt mit, solange die Zerlegung läuft.
    adresse: Boolean((expert.strasse && expert.adresse_ort)
      || (expert.adresse_json && JSON.stringify(expert.adresse_json).length > 10)),
    skills: Number(skillCount.c) >= 5,
    tagessatz: Number(rateCount.c) > 0,
    verfuegbarkeit: Number(availCount.c) > 0,
    cv_dokument: Number(cvCount.c) > 0,
    ausbildung: Number(eduCount.c) > 0,
    stationen: Number(stepCount.c) > 0,
    sprachen: Boolean(expert.sprachen_json && JSON.stringify(expert.sprachen_json).length > 4),
  };
  const vollstaendigkeit = Math.round((Object.values(checks).filter(Boolean).length / 10) * 100);

  // v1.25.0 — Willkommensbanner für übernommene Profile. Es verschwindet, sobald
  // die drei Angaben stehen, die wir für eine Vermittlung wirklich brauchen.
  const vorregBanner = Boolean(expert.vorreg_zusammengefuehrt_am)
    && !(Number(skillCount.c) >= 3 && Number(rateCount.c) > 0 && Number(availCount.c) > 0);

  // Offene + empfohlene Projekte (deterministisches Matching >= 60)
  const projects = await db('projects').where({ tenant_id: expert.tenant_id, status: 'offen' });
  const { computeMatch } = require('../utils/matching');
  const expertSkillIds = await db('expert_skills').where({ expert_id: expert.id }).pluck('skill_id');
  const latestAvail = await db('availabilities').where({ expert_id: expert.id }).orderBy('created_at', 'desc').first();
  const latestRate = await db('rates').where({ expert_id: expert.id }).orderBy('created_at', 'desc').first();
  let empfohlen = 0;
  for (const p of projects) {
    const ids = await db('project_skills').where({ project_id: p.id }).pluck('skill_id');
    const m = computeMatch({ project: p, projectSkillIds: ids, expertSkillIds, latestAvail, latestRate, freshnessScore: 80, nichtBestaetigt: false });
    if (m.score >= 60) empfohlen++;
  }
  const bewerbungen = await db('applications').where({ expert_id: expert.id }).count('* as c').first();

  res.json({
    vollstaendigkeit,
    vorreg_banner: vorregBanner,
    checks,
    offene_projekte: projects.length,
    empfohlene_projekte: empfohlen,
    bewerbungen: Number(bewerbungen.c),
    profil_views: expert.profil_views || 0,
  });
});

/** Strukturierter CV: Ausbildung + Stationen (Self-Service, minimal-CRUD). */
async function ownExpert(req) { return db('experts').where({ user_id: req.user.id }).first(); }

router.post('/me/educations', async (req, res) => {
  const expert = await ownExpert(req);
  if (!expert) return res.status(404).json({ error: 'Kein Expertenprofil' });
  const { abschluss, institution, zeitraum } = req.body || {};
  if (!abschluss) return res.status(400).json({ error: 'Abschluss erforderlich' });
  const [row] = await db('educations').insert({
    tenant_id: expert.tenant_id, expert_id: expert.id,
    abschluss: String(abschluss).slice(0, 200), institution: institution ? String(institution).slice(0, 200) : null,
    zeitraum: zeitraum ? String(zeitraum).slice(0, 60) : null,
  }).returning('*');
  await req.audit({ action: 'cv.education_add', resource: 'experts', resourceId: expert.id, newValue: { abschluss } });
  res.locals.auditLogged = true;
  res.status(201).json({ ok: true, education: row });
});

router.delete('/me/educations/:eid(\\d+)', async (req, res) => {
  const expert = await ownExpert(req);
  if (!expert) return res.status(404).json({ error: 'Kein Expertenprofil' });
  await db('educations').where({ id: Number(req.params.eid), expert_id: expert.id }).delete();
  res.json({ ok: true });
});

router.post('/me/career-steps', async (req, res) => {
  const expert = await ownExpert(req);
  if (!expert) return res.status(404).json({ error: 'Kein Expertenprofil' });
  const { rolle, firma, zeitraum, ergebnis } = req.body || {};
  if (!rolle) return res.status(400).json({ error: 'Rolle erforderlich' });
  const [row] = await db('career_steps').insert({
    tenant_id: expert.tenant_id, expert_id: expert.id,
    rolle: String(rolle).slice(0, 200), firma: firma ? String(firma).slice(0, 200) : null,
    zeitraum: zeitraum ? String(zeitraum).slice(0, 60) : null,
    ergebnis: ergebnis ? String(ergebnis).slice(0, 1000) : null,
  }).returning('*');
  await req.audit({ action: 'cv.step_add', resource: 'experts', resourceId: expert.id, newValue: { rolle } });
  res.locals.auditLogged = true;
  res.status(201).json({ ok: true, step: row });
});

router.delete('/me/career-steps/:sid(\\d+)', async (req, res) => {
  const expert = await ownExpert(req);
  if (!expert) return res.status(404).json({ error: 'Kein Expertenprofil' });
  await db('career_steps').where({ id: Number(req.params.sid), expert_id: expert.id }).delete();
  res.json({ ok: true });
});

/* ============ v1.58.0 Bestätigung und Skill-Stufe ======================== */

const bestaetigung = require('../utils/referenzbestaetigung');
const skillstufe = require('../utils/skillstufe');

/**
 * Einen Bestätigungslink erzeugen.
 *
 * Verschickt wird hier nichts. Einen ehemaligen Auftraggeber anzuschreiben
 * ist eine Beziehungsentscheidung; die Mail formulierst du, und sie geht
 * über den gewohnten Weg raus.
 */
router.post('/:id(\\d+)/referenzen/:rid(\\d+)/bestaetigungslink', requireRole('admin'), async (req, res) => {
  const r = await bestaetigung.linkErzeugen(db, {
    referenzId: Number(req.params.rid), tenantId: req.user.tenantId,
    email: req.body?.email || null,
  });
  if (!r.ok) {
    const texte = {
      nicht_gefunden: [404, 'Referenz nicht gefunden'],
      schon_bestaetigt: [409, 'Diese Referenz ist bereits bestätigt.'],
    };
    const [code, text] = texte[r.grund] || [400, 'Link nicht möglich'];
    return res.status(code).json({ error: text });
  }
  const { APP_URL } = require('../providers/mail/templates');
  res.json({
    ok: true,
    link: `${APP_URL()}/referenz?token=${r.token}`,
    gueltig_bis: r.gueltig_bis,
    hinweis: 'Der Link geht nicht von allein raus. Schick ihn, wenn du so weit bist.',
  });
});

/**
 * Selbst bestätigen oder fürs Haus bestätigen.
 *
 * "haus" heißt: Du hast das Mandat begleitet und stehst dafür ein. Das ist
 * weniger wert als die Auskunft des Auftraggebers, aber mehr als nichts —
 * und bei den Mandaten, die über dich liefen, weißt du es ja wirklich.
 */
router.post('/:id(\\d+)/referenzen/:rid(\\d+)/status', requireRole('admin'), async (req, res) => {
  const status = String(req.body?.status || '');
  if (!['offen', 'selbst', 'haus'].includes(status)) {
    return res.status(400).json({ error: 'Diesen Status gibt es hier nicht. Die Bestätigung durch den Auftraggeber läuft über den Link.' });
  }
  const ref = await db('projektreferenzen')
    .where({ id: Number(req.params.rid), tenant_id: req.user.tenantId }).first();
  if (!ref) return res.status(404).json({ error: 'Referenz nicht gefunden' });
  if (ref.status === 'auftraggeber') {
    return res.status(409).json({ error: 'Der Auftraggeber hat bestätigt. Das überschreiben wir nicht.' });
  }

  await db('projektreferenzen').where({ id: ref.id }).update({ status, updated_at: new Date() });
  await req.audit({
    action: 'referenz.status', resource: 'projektreferenzen', resourceId: ref.id,
    oldValue: { status: ref.status }, newValue: { status },
  });
  res.locals.auditLogged = true;
  res.json({ ok: true });
});

/**
 * Eine Fähigkeit einstufen.
 *
 * Der Hinweis aus den Referenzen kommt mit zurück — nicht als Urteil,
 * sondern als Angebot: "Deine Referenzen sprechen für Stufe 2."
 */
router.put('/me/skills/:sid(\\d+)/stufe', async (req, res) => {
  const expert = await ownExpert(req);
  if (!expert) return res.status(404).json({ error: 'Kein Expertenprofil' });

  const stufe = req.body?.stufe === null ? null : Number(req.body?.stufe);
  if (stufe !== null && !skillstufe.GUELTIGE_STUFEN.includes(stufe)) {
    return res.status(400).json({ error: 'Bitte eine Stufe von 1 bis 3 wählen.' });
  }

  const zuordnung = await db('expert_skills as es')
    .join('skills as s', 's.id', 'es.skill_id')
    .where('es.id', Number(req.params.sid)).andWhere('es.expert_id', expert.id)
    .select('es.id', 's.name').first();
  if (!zuordnung) return res.status(404).json({ error: 'Diese Fähigkeit steht nicht in deinem Profil.' });

  await db('expert_skills').where({ id: zuordnung.id })
    .update({ stufe, stufe_am: stufe === null ? null : new Date() });

  const referenzen = await require('../utils/projektreferenzen').liste(db, expert.id);
  res.json({ ok: true, hinweis: skillstufe.hinweis(referenzen, zuordnung.name, stufe) });
});

/** Was die Oberfläche braucht, um die Skala zu erklären. */
router.get('/skillstufen', async (req, res) => {
  res.json({ stufen: skillstufe.STUFEN });
});

/* ===================== v1.57.0 Projektreferenzen ========================= */

const refs = require('../utils/projektreferenzen');

const referenzSchema = z.object({
  titel: z.string().min(2).max(250),
  rolle: z.string().max(150).nullable().optional(),
  branche: z.string().max(120).nullable().optional(),
  auftraggeber_typ: z.string().max(150).nullable().optional(),
  auftraggeber: z.string().max(200).nullable().optional(),
  von: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  bis: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  ergebnis: z.string().max(2000).nullable().optional(),
  volumen_cent: z.number().int().min(0).max(100000000000).nullable().optional(),
});

/** Die eigenen Referenzen (Experte). */
router.get('/me/referenzen', async (req, res) => {
  const expert = await ownExpert(req);
  if (!expert) return res.status(404).json({ error: 'Kein Expertenprofil' });
  const liste = await refs.liste(db, expert.id);
  res.json({
    referenzen: liste,
    // Die Prüfliste kommt gleich mit: Wer seine Referenzen ansieht, ist
    // in der Stimmung, auch die übrigen einzuordnen.
    vorschlaege: await refs.vorschlaege(db, expert.id),
    // v1.58.0: "4 von 6 bestätigt" — die Zahl, die ein Kunde nicht
    // anzweifeln kann, weil sie sich nicht behaupten lässt.
    stand: bestaetigung.stand(liste),
  });
});

router.post('/me/referenzen', async (req, res) => {
  const expert = await ownExpert(req);
  if (!expert) return res.status(404).json({ error: 'Kein Expertenprofil' });
  const parsed = referenzSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: ersterFehler(parsed.error) });

  // Ein Ende vor dem Anfang ist ein Tippfehler, kein Datensatz.
  const { von, bis } = parsed.data;
  if (von && bis && bis < von) {
    return res.status(400).json({ error: 'Das Ende liegt vor dem Anfang.' });
  }

  const [row] = await db('projektreferenzen').insert({
    ...parsed.data, tenant_id: expert.tenant_id, expert_id: expert.id,
  }).returning('*');
  await req.audit({ action: 'referenz.add', resource: 'experts', resourceId: expert.id, newValue: { titel: row.titel } });
  res.locals.auditLogged = true;
  res.status(201).json({ ok: true, referenz: row });
});

router.put('/me/referenzen/:rid(\\d+)', async (req, res) => {
  const expert = await ownExpert(req);
  if (!expert) return res.status(404).json({ error: 'Kein Expertenprofil' });
  const parsed = referenzSchema.partial().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: ersterFehler(parsed.error) });

  const vorhanden = await db('projektreferenzen')
    .where({ id: Number(req.params.rid), expert_id: expert.id }).first();
  if (!vorhanden) return res.status(404).json({ error: 'Referenz nicht gefunden' });

  const von = parsed.data.von !== undefined ? parsed.data.von : vorhanden.von;
  const bis = parsed.data.bis !== undefined ? parsed.data.bis : vorhanden.bis;
  if (von && bis && new Date(bis) < new Date(von)) {
    return res.status(400).json({ error: 'Das Ende liegt vor dem Anfang.' });
  }

  await db('projektreferenzen').where({ id: vorhanden.id })
    .update({ ...parsed.data, updated_at: new Date() });
  res.json({ ok: true });
});

router.delete('/me/referenzen/:rid(\\d+)', async (req, res) => {
  const expert = await ownExpert(req);
  if (!expert) return res.status(404).json({ error: 'Kein Expertenprofil' });
  const ref = await db('projektreferenzen')
    .where({ id: Number(req.params.rid), expert_id: expert.id }).first();
  if (!ref) return res.status(404).json({ error: 'Referenz nicht gefunden' });

  // Kam sie aus einer Karrierestation, wird die Markierung dort gelöst —
  // sonst verschwindet der Eintrag aus beiden Listen und ist weg.
  if (ref.aus_career_step) {
    await db('career_steps').where({ id: ref.aus_career_step })
      .update({ als_referenz_uebernommen_am: null });
  }
  await db('projektreferenzen').where({ id: ref.id }).delete();
  res.json({ ok: true, zurueck_in_karriere: Boolean(ref.aus_career_step) });
});

/**
 * v1.63.0 — Mehrere Stationen auf einmal übernehmen.
 *
 * Markus Drewes hat auf die Dezember-Rundmail geantwortet: Bei ihm sind
 * alle zehn Stationen Mandate, die Prüfliste hatte drei erkannt, und für
 * die übrigen sieben gab es keinen Weg ausser Abtippen. Wer durchgehend
 * selbstständig ist, soll nicht siebenmal klicken müssen.
 *
 * Ohne Prüfung der Einstufung, mit Absicht: Die Prüfliste schlägt vor,
 * sie entscheidet nicht. Wessen Karriere das ist, weiss der Experte
 * besser als ein Wortvergleich auf Stellenbezeichnungen.
 */
router.post('/me/referenzen/uebernehmen', async (req, res) => {
  const expert = await ownExpert(req);
  if (!expert) return res.status(404).json({ error: 'Kein Expertenprofil' });

  const ids = [...new Set((Array.isArray(req.body?.ids) ? req.body.ids : [])
    .map(Number).filter(Number.isInteger))].slice(0, 100);
  if (!ids.length) return res.status(400).json({ error: 'Keine Stationen ausgewählt.' });

  // Eine nach der anderen, und eine misslungene hält die übrigen nicht
  // auf. Wer zehn Stationen anhakt und beim dritten einen Fehler
  // bekommt, will nicht von vorn anfangen.
  const uebernommen = []; const uebersprungen = [];
  for (const sid of ids) {
    const r = await refs.uebernehmen(db, {
      expertId: expert.id, tenantId: expert.tenant_id, careerStepId: sid, felder: {},
    });
    if (r.ok) uebernommen.push(r.referenz); else uebersprungen.push({ id: sid, grund: r.grund });
  }

  if (uebernommen.length) {
    await req.audit({
      action: 'referenz.uebernommen_sammel', resource: 'experts', resourceId: expert.id,
      newValue: { anzahl: uebernommen.length, uebersprungen: uebersprungen.length },
    });
    res.locals.auditLogged = true;
  }
  res.status(uebernommen.length ? 201 : 409).json({
    ok: uebernommen.length > 0, uebernommen: uebernommen.length, uebersprungen,
  });
});

/** Eine vorgeschlagene Karrierestation als Referenz übernehmen. */
router.post('/me/referenzen/uebernehmen/:sid(\\d+)', async (req, res) => {
  const expert = await ownExpert(req);
  if (!expert) return res.status(404).json({ error: 'Kein Expertenprofil' });
  const r = await refs.uebernehmen(db, {
    expertId: expert.id, tenantId: expert.tenant_id,
    careerStepId: Number(req.params.sid), felder: req.body || {},
  });
  if (!r.ok) {
    const texte = { nicht_gefunden: [404, 'Station nicht gefunden'], schon_uebernommen: [409, 'Diese Station ist bereits übernommen.'] };
    const [code, text] = texte[r.grund] || [400, 'Übernahme nicht möglich'];
    return res.status(code).json({ error: text });
  }
  await req.audit({ action: 'referenz.uebernommen', resource: 'experts', resourceId: expert.id, newValue: { titel: r.referenz.titel } });
  res.locals.auditLogged = true;
  res.status(201).json({ ok: true, referenz: r.referenz });
});

/* --- Dieselben Wege für die Verwaltung, an einer fremden Akte --- */

router.get('/:id(\\d+)/referenzen', requireRole('admin'), async (req, res) => {
  const expert = await db('experts').where({ id: req.params.id, tenant_id: req.user.tenantId }).first();
  if (!expert) return res.status(404).json({ error: 'Experte nicht gefunden' });
  const liste = await refs.liste(db, expert.id);
  res.json({
    referenzen: liste,
    vorschlaege: await refs.vorschlaege(db, expert.id),
    stand: bestaetigung.stand(liste),
  });
});

router.post('/:id(\\d+)/referenzen', requireRole('admin'), async (req, res) => {
  const expert = await db('experts').where({ id: req.params.id, tenant_id: req.user.tenantId }).first();
  if (!expert) return res.status(404).json({ error: 'Experte nicht gefunden' });
  const parsed = referenzSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: ersterFehler(parsed.error) });
  const [row] = await db('projektreferenzen').insert({
    ...parsed.data, tenant_id: expert.tenant_id, expert_id: expert.id,
  }).returning('*');
  await req.audit({ action: 'referenz.add', resource: 'experts', resourceId: expert.id, newValue: { titel: row.titel, durch: 'admin' } });
  res.locals.auditLogged = true;
  res.status(201).json({ ok: true, referenz: row });
});

router.post('/:id(\\d+)/referenzen/uebernehmen/:sid(\\d+)', requireRole('admin'), async (req, res) => {
  const expert = await db('experts').where({ id: req.params.id, tenant_id: req.user.tenantId }).first();
  if (!expert) return res.status(404).json({ error: 'Experte nicht gefunden' });
  const r = await refs.uebernehmen(db, {
    expertId: expert.id, tenantId: expert.tenant_id,
    careerStepId: Number(req.params.sid), felder: req.body || {},
  });
  if (!r.ok) {
    const texte = { nicht_gefunden: [404, 'Station nicht gefunden'], schon_uebernommen: [409, 'Diese Station ist bereits übernommen.'] };
    const [code, text] = texte[r.grund] || [400, 'Übernahme nicht möglich'];
    return res.status(code).json({ error: text });
  }
  res.status(201).json({ ok: true, referenz: r.referenz });
});

/** Merkliste (Admin): setzen/aktualisieren/entfernen mit privater Notiz. */
router.post('/:id(\\d+)/watch', requireRole('admin'), async (req, res) => {
  const notiz = String(req.body?.notiz || '').slice(0, 300) || null;
  const existing = await db('watchlist').where({ user_id: req.user.id, expert_id: Number(req.params.id) }).first();
  if (existing && req.body?.entfernen) {
    await db('watchlist').where({ id: existing.id }).delete();
    return res.json({ ok: true, watch: null });
  }
  if (existing) {
    await db('watchlist').where({ id: existing.id }).update({ notiz });
  } else {
    await db('watchlist').insert({ tenant_id: req.user.tenantId, user_id: req.user.id, expert_id: Number(req.params.id), notiz });
  }
  res.status(201).json({ ok: true, watch: { notiz } });
});

/** Ausschlussliste (Admin): blockierte Experten fliegen aus Matching-Vorschlägen. */
router.post('/:id(\\d+)/block', requireRole('admin'), async (req, res) => {
  const existing = await db('blocklist').where({ user_id: req.user.id, expert_id: Number(req.params.id) }).first();
  if (existing) {
    await db('blocklist').where({ id: existing.id }).delete();
    await req.audit({ action: 'expert.unblock', resource: 'experts', resourceId: Number(req.params.id) });
    res.locals.auditLogged = true;
    return res.json({ ok: true, blocked: false });
  }
  await db('blocklist').insert({
    tenant_id: req.user.tenantId, user_id: req.user.id, expert_id: Number(req.params.id),
    grund: String(req.body?.grund || '').slice(0, 300) || null,
  });
  await req.audit({ action: 'expert.block', resource: 'experts', resourceId: Number(req.params.id) });
  res.locals.auditLogged = true;
  res.status(201).json({ ok: true, blocked: true });
});

module.exports = router;
