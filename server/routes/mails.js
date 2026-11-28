/**
 * v1.8.0 — Mailvorlagen (einsehen, anpassen, zurücksetzen, Testversand)
 * und Outbox (Protokoll aller ausgehenden Mails). Nur Admin.
 */
const express = require('express');
const { db } = require('../db/knex');
const { requireAuth, requireRole } = require('../middleware/auth');
const { DEFAULTS, EDITABLE_KEYS, getTemplate, render } = require('../utils/mailTemplates');
const { getMailProvider } = require('../providers/mail');

const router = express.Router();
router.use(requireAuth, requireRole('admin'));

/** Alle Vorlagen (wirksamer Stand + Standardtext zum Vergleich). */
router.get('/templates', async (req, res) => {
  const out = [];
  for (const key of EDITABLE_KEYS) {
    const tpl = await getTemplate(req.user.tenantId, key);
    out.push({ ...tpl, standard_subject: DEFAULTS[key].subject, standard_body: DEFAULTS[key].body_text });
  }
  res.json({ templates: out, platzhalter: ['{{vorname}}', '{{nachname}}', '{{link}}'] });
});

/** Vorlage anpassen (Subject + Text mit Platzhaltern). */
router.put('/templates/:key', async (req, res) => {
  const key = String(req.params.key);
  if (!EDITABLE_KEYS.includes(key)) return res.status(404).json({ error: 'Unbekannte Vorlage' });
  const subject = String(req.body?.subject || '').trim().slice(0, 200);
  const body = String(req.body?.body_text || '').trim().slice(0, 8000);
  if (!subject || !body) return res.status(400).json({ error: 'Betreff und Text erforderlich' });
  if (!body.includes('{{link}}')) return res.status(400).json({ error: 'Der Platzhalter {{link}} muss enthalten sein, sonst fehlt der Einladungslink.' });
  await db('mail_templates')
    .insert({ tenant_id: req.user.tenantId, key, subject, body_text: body, updated_by: req.user.id, updated_at: db.fn.now() })
    .onConflict(['tenant_id', 'key'])
    .merge({ subject, body_text: body, updated_by: req.user.id, updated_at: db.fn.now() });
  await req.audit({ action: 'mail_template.update', resource: 'mail_templates', resourceId: null, newValue: { key } });
  res.locals.auditLogged = true;
  res.json({ ok: true, message: 'Vorlage gespeichert.' });
});

/** Zurück auf den Standardtext. */
router.post('/templates/:key/reset', async (req, res) => {
  const key = String(req.params.key);
  if (!EDITABLE_KEYS.includes(key)) return res.status(404).json({ error: 'Unbekannte Vorlage' });
  await db('mail_templates').where({ tenant_id: req.user.tenantId, key }).delete();
  await req.audit({ action: 'mail_template.reset', resource: 'mail_templates', resourceId: null, newValue: { key } });
  res.locals.auditLogged = true;
  res.json({ ok: true, message: 'Vorlage auf Standard zurückgesetzt.' });
});

/** Testversand an die eigene Admin-Adresse (mit Beispieldaten). */
router.post('/templates/:key/test', async (req, res) => {
  const key = String(req.params.key);
  if (!EDITABLE_KEYS.includes(key)) return res.status(404).json({ error: 'Unbekannte Vorlage' });
  const tpl = await getTemplate(req.user.tenantId, key);
  const msg = render(tpl, { vorname: 'Max', nachname: 'Mustermann', link: 'https://example.org/einladung?token=TEST', link_label: 'Profil anlegen' });
  try {
    await getMailProvider().send({ to: req.user.email, ...msg }, { tenantId: req.user.tenantId, templateKey: `${key} (test)` });
  } catch (e) {
    return res.status(502).json({ error: `Testversand fehlgeschlagen: ${e.message}` });
  }
  res.json({ ok: true, message: `Testmail an ${req.user.email} versendet.` });
});

/** Outbox: die letzten 200 ausgehenden Mails, optional Volltext einer Mail. */
router.get('/outbox', async (req, res) => {
  const rows = await db('mail_outbox').orderBy('created_at', 'desc').limit(200)
    .select('id', 'to_email', 'subject', 'template_key', 'status', 'fehler', 'created_at');
  res.json({ outbox: rows });
});

router.get('/outbox/:id(\\d+)', async (req, res) => {
  const row = await db('mail_outbox').where({ id: Number(req.params.id) }).first();
  if (!row) return res.status(404).json({ error: 'Eintrag nicht gefunden' });
  res.json({ mail: row });
});

/* ============================== v1.14.0 Posteingang + Rundmail ============================== */

/** Posteingang: neueste zuerst, mit Ungelesen-Zähler. */
router.get('/inbox', async (_req, res) => {
  const rows = await db('mail_inbox').orderBy('created_at', 'desc').limit(200)
    .select('id', 'from_email', 'from_name', 'subject', 'expert_id', 'gelesen', 'beantwortet_at', 'created_at');
  const ungelesen = await db('mail_inbox').where({ gelesen: false }).count('* as c').first();
  res.json({ inbox: rows, ungelesen: Number(ungelesen.c) });
});

/** Einzelne Mail lesen (markiert als gelesen). */
router.get('/inbox/:id(\\d+)', async (req, res) => {
  const row = await db('mail_inbox').where({ id: Number(req.params.id) }).first();
  if (!row) return res.status(404).json({ error: 'Nachricht nicht gefunden' });
  if (!row.gelesen) await db('mail_inbox').where({ id: row.id }).update({ gelesen: true });
  res.json({ mail: row });
});

/** Antwort direkt aus der Plattform (landet beim Absender, protokolliert in der Outbox). */
router.post('/inbox/:id(\\d+)/antwort', async (req, res) => {
  const row = await db('mail_inbox').where({ id: Number(req.params.id) }).first();
  if (!row) return res.status(404).json({ error: 'Nachricht nicht gefunden' });
  const text = String(req.body?.text || '').trim();
  if (text.length < 2) return res.status(400).json({ error: 'Antworttext erforderlich' });
  const subject = row.subject?.startsWith('Re:') ? row.subject : `Re: ${row.subject || 'Ihre Nachricht'}`;
  const msg = render({ subject, body_text: text }, {});
  try {
    await getMailProvider().send({ to: row.from_email, ...msg }, { tenantId: req.user.tenantId, templateKey: 'antwort', einzelkorrespondenz: true });
  } catch (e) {
    return res.status(502).json({ error: `Versand fehlgeschlagen: ${e.message}` });
  }
  await db('mail_inbox').where({ id: row.id }).update({ beantwortet_at: db.fn.now(), gelesen: true });
  await req.audit({ action: 'mail.antwort', resource: 'mail_inbox', resourceId: row.id, newValue: { an: row.from_email } });
  res.locals.auditLogged = true;
  res.json({ ok: true, message: `Antwort an ${row.from_email} versendet.` });
});

router.delete('/inbox/:id(\\d+)', async (req, res) => {
  await db('mail_inbox').where({ id: Number(req.params.id) }).delete();
  res.json({ ok: true });
});

/**
 * Rundmail an Segmente. DSGVO-Schranke: geht IMMER nur an Experten mit
 * aktiver Einwilligung. Platzhalter {{vorname}}, {{nachname}}.
 */
async function rundmailEmpfaenger(tenantId, statusFilter) {
  let q = db('experts').where({ tenant_id: tenantId }).whereNotNull('email').whereNotNull('user_id');
  if (statusFilter && statusFilter !== 'alle') q = q.where({ status: statusFilter });
  const experten = await q;
  const out = [];
  const { darfMail } = require('../utils/mailrechte');
  for (const e of experten) {
    // v1.61.0: Abmeldung zählt genauso wie die fehlende Einwilligung.
    if (!darfMail(e, 'rundmail')) continue;
    const consent = await db('consents')
      .where({ user_id: e.user_id, zweck: 'talentpool' })
      .whereNull('revoked_at').where('expires_at', '>', db.fn.now()).first();
    if (consent) out.push(e);
  }
  return out;
}

router.get('/rundmail/empfaenger', async (req, res) => {
  const empfaenger = await rundmailEmpfaenger(req.user.tenantId, String(req.query.status || 'freigegeben'));
  res.json({ anzahl: empfaenger.length, emails: empfaenger.map((e) => e.email) });
});

router.post('/rundmail', async (req, res) => {
  const subject = String(req.body?.subject || '').trim().slice(0, 200);
  const body = String(req.body?.body_text || '').trim().slice(0, 8000);
  if (!subject || !body) return res.status(400).json({ error: 'Betreff und Text erforderlich' });
  const empfaenger = await rundmailEmpfaenger(req.user.tenantId, String(req.body?.status || 'freigegeben'));
  if (!empfaenger.length) return res.status(400).json({ error: 'Keine Empfänger mit aktiver Einwilligung im gewählten Segment.' });
  if (empfaenger.length > 500) return res.status(400).json({ error: 'Mehr als 500 Empfänger, bitte Segment verkleinern.' });

  let gesendet = 0;
  const fehler = [];
  const { links, unsubscribeKopf } = require('../utils/mailrechte');
  for (const e of empfaenger) {
    const mailLinks = await links(db, e);
    const msg = render({ subject, body_text: body },
      { vorname: e.vorname, nachname: e.nachname, mailLinks });
    try {
      await getMailProvider().send(
        { to: e.email, ...msg, headers: unsubscribeKopf(mailLinks) },
        { tenantId: req.user.tenantId, templateKey: 'rundmail' },
      );
      gesendet++;
    } catch (err) { fehler.push(`${e.email}: ${err.message}`); }
  }
  await req.audit({ action: 'mail.rundmail', resource: 'mail_outbox', resourceId: null, newValue: { subject, gesendet, fehler: fehler.length } });
  res.locals.auditLogged = true;
  res.json({ ok: true, gesendet, fehler, message: `Rundmail an ${gesendet} Empfänger versendet.` });
});

/* ======================= v1.54.0 Geplante Rundmail ========================= */

const plan = require('../utils/rundmailPlan');

/**
 * Einen Versand planen.
 *
 * Er wird als Entwurf angelegt, nicht als freigegeben. Zwei Schritte, weil
 * eine Rundmail hunderte Menschen auf einmal erreicht und sich nicht
 * zurückholen lässt: Erst schreiben und sehen, wer sie bekommt — dann
 * freigeben.
 */
router.post('/rundmail/plan', async (req, res) => {
  const betreff = String(req.body?.betreff || '').trim().slice(0, 200);
  const body = String(req.body?.body_text || '').trim().slice(0, 8000);
  const segment = String(req.body?.segment || 'freigegeben');
  const wann = new Date(req.body?.geplant_fuer);

  if (!betreff || !body) return res.status(400).json({ error: 'Betreff und Text erforderlich' });
  if (Number.isNaN(wann.getTime())) return res.status(400).json({ error: 'Zeitpunkt nicht lesbar' });
  if (wann < new Date()) return res.status(400).json({ error: 'Der Zeitpunkt liegt in der Vergangenheit.' });

  const [zeile] = await db('rundmail_plan').insert({
    tenant_id: req.user.tenantId, betreff, body_text: body, segment, geplant_fuer: wann,
  }).returning('*');

  res.status(201).json({
    ok: true, plan: zeile,
    empfaenger: await plan.anzahl(db, req.user.tenantId, segment),
  });
});

/**
 * v1.61.0 — Die Mail ansehen, bevor sie rausgeht.
 *
 * Eine Rundmail erreicht hunderte Menschen und lässt sich nicht
 * zurückholen. Sie freizugeben, ohne sie gesehen zu haben, ist die
 * teuerste Art, sich auf eine Vorlage zu verlassen.
 *
 * Gerendert wird mit echten Werten eines Empfängers aus dem gewählten
 * Segment, nicht mit "Max Mustermann": Ein Platzhalter, der falsch
 * geschrieben ist, fällt nur auf, wenn ein echter Name danebensteht.
 */
router.post('/rundmail/vorschau', async (req, res) => {
  const betreff = String(req.body?.betreff || '').trim();
  const body = String(req.body?.body_text || '').trim();
  if (!body) return res.status(400).json({ error: 'Ohne Text keine Vorschau.' });

  const segment = String(req.body?.segment || 'freigegeben');
  const empfaenger = await plan.empfaenger(db, req.user.tenantId, segment);
  const beispiel = empfaenger[0] || { vorname: 'Vorname', nachname: 'Nachname' };

  /*
   * v1.61.1 — Die Vorschau zeigt auch die Fußzeile und den Pflegeknopf.
   *
   * Vorher wurde ohne Links gerendert, also fehlten in der Vorschau
   * genau die Teile, die beim Empfänger stehen: der große Knopf, die
   * Abmeldung, der Weg zu phalanx.de. Eine Vorschau, die etwas anderes
   * zeigt als die Mail, ist schlimmer als keine.
   */
  const { links } = require('../utils/mailrechte');
  const mailLinks = beispiel.id ? await links(db, beispiel) : null;

  const gerendert = render(
    { subject: betreff || '(kein Betreff)', body_text: body },
    { vorname: beispiel.vorname, nachname: beispiel.nachname, mailLinks },
  );

  res.json({
    betreff: gerendert.subject,
    html: gerendert.html,
    text: gerendert.text,
    beispiel: `${beispiel.vorname} ${beispiel.nachname}`,
    empfaenger: empfaenger.length,
    // Was einem beim Lesen entgeht und in der Mailbox auffällt.
    hinweise: pruefeText(betreff, body),
  });
});

/**
 * Was an einem Rundmailtext auffällt.
 *
 * Keine Rechtschreibprüfung, sondern die drei Dinge, die bei einer Mail
 * an hunderte Empfänger wirklich wehtun.
 */
function pruefeText(betreff, body) {
  const raus = [];

  // Ein Platzhalter, den niemand ersetzt, kommt als geschweifte Klammer an.
  const unbekannt = [...String(body + betreff).matchAll(/\{\{(\w+)\}\}/g)]
    .map((m) => m[1]).filter((n) => !['vorname', 'nachname'].includes(n));
  if (unbekannt.length) {
    raus.push(`Unbekannte Platzhalter: ${[...new Set(unbekannt)].join(', ')}. `
      + 'Ersetzt werden nur {{vorname}} und {{nachname}}.');
  }

  // Markdown im Text landet als Zeichen in der Mail.
  if (/\*\*/.test(body)) {
    raus.push('Im Text stehen Sternchen. Die kommen als Sternchen an; '
      + 'für Überschriften "## " am Zeilenanfang benutzen.');
  }

  /*
   * v1.61.2 — Zeigen die Links überhaupt irgendwohin?
   *
   * Ist weder APP_URL noch die Railway-Domain gesetzt, rät die Anwendung
   * die eigene Adresse. Auf dem Entwicklungsrechner rät sie localhost,
   * und dann gehen Abmelde- und Profillinks an hunderte Empfänger ins
   * Leere. Das fällt beim Lesen der Vorschau nicht auf, weil die Links
   * dort anklickbar aussehen wie immer.
   */
  const { geraten, appUrl } = require('../utils/appUrl');
  if (geraten()) {
    raus.push(`Die Adresse der Anwendung ist nicht gesetzt, geraten wird ${appUrl()}. `
      + 'Alle Links in dieser Mail zeigen dorthin. Bitte APP_URL setzen, bevor das rausgeht.');
  }

  if (!betreff) raus.push('Kein Betreff.');
  else if (betreff.length > 70) {
    raus.push(`Der Betreff hat ${betreff.length} Zeichen. Auf dem Handy sind nach etwa 40 Schluss.`);
  }

  return raus;
}

/** Was ist geplant, was ist raus? */
router.get('/rundmail/plan', async (req, res) => {
  const plaene = await db('rundmail_plan').where({ tenant_id: req.user.tenantId })
    .orderBy('geplant_fuer', 'desc').limit(50);
  res.json({
    plaene: plaene.map((p) => ({
      ...p,
      fehler: p.fehler_json ? JSON.parse(p.fehler_json) : [],
      fehler_json: undefined,
    })),
  });
});

/** Einen Entwurf ändern, solange er nicht freigegeben ist. */
router.put('/rundmail/plan/:id(\\d+)', async (req, res) => {
  const p = await db('rundmail_plan').where({ id: req.params.id, tenant_id: req.user.tenantId }).first();
  if (!p) return res.status(404).json({ error: 'Nicht gefunden' });
  if (p.status !== 'entwurf') {
    return res.status(409).json({ error: 'Nur Entwürfe lassen sich ändern. Bitte zuerst die Freigabe zurücknehmen.' });
  }
  const aenderung = {};
  if (req.body?.betreff !== undefined) aenderung.betreff = String(req.body.betreff).trim().slice(0, 200);
  if (req.body?.body_text !== undefined) aenderung.body_text = String(req.body.body_text).trim().slice(0, 8000);
  if (req.body?.segment !== undefined) aenderung.segment = String(req.body.segment);
  if (req.body?.geplant_fuer !== undefined) {
    const wann = new Date(req.body.geplant_fuer);
    if (Number.isNaN(wann.getTime())) return res.status(400).json({ error: 'Zeitpunkt nicht lesbar' });
    aenderung.geplant_fuer = wann;
  }
  if (!Object.keys(aenderung).length) return res.status(400).json({ error: 'Nichts zu ändern' });
  await db('rundmail_plan').where({ id: p.id }).update(aenderung);
  res.json({ ok: true });
});

/**
 * Freigeben. Ab hier geht die Mail zum geplanten Zeitpunkt wirklich raus.
 *
 * Die Empfängerzahl muss mitgeschickt werden und zum Stand passen. Das ist
 * keine Förmlichkeit: Zwischen Schreiben und Freigeben können Experten
 * dazugekommen sein oder ihre Einwilligung widerrufen haben. Wer "an 412
 * Leute" freigibt, soll nicht an 530 verschicken.
 */
router.post('/rundmail/plan/:id(\\d+)/freigeben', async (req, res) => {
  const p = await db('rundmail_plan').where({ id: req.params.id, tenant_id: req.user.tenantId }).first();
  if (!p) return res.status(404).json({ error: 'Nicht gefunden' });
  if (p.status !== 'entwurf') return res.status(409).json({ error: 'Dieser Versand ist nicht mehr im Entwurf.' });
  if (new Date(p.geplant_fuer) < new Date()) {
    return res.status(400).json({ error: 'Der Zeitpunkt ist vorbei. Bitte einen neuen setzen.' });
  }

  const jetzt = await plan.anzahl(db, req.user.tenantId, p.segment);
  const gesehen = Number(req.body?.empfaenger);
  if (!Number.isFinite(gesehen)) {
    return res.status(400).json({ error: 'Bitte die Empfängerzahl bestätigen.' });
  }
  if (gesehen !== jetzt) {
    return res.status(409).json({
      error: `Der Kreis hat sich geändert: ${jetzt} statt ${gesehen} Empfänger. Bitte noch einmal ansehen.`,
      empfaenger: jetzt,
    });
  }

  await db('rundmail_plan').where({ id: p.id }).update({
    status: 'freigegeben', freigegeben_von: req.user.id, freigegeben_am: new Date(),
  });
  await req.audit({
    action: 'mail.rundmail_freigegeben', resource: 'rundmail_plan', resourceId: p.id,
    newValue: { betreff: p.betreff, empfaenger: jetzt, geplant_fuer: p.geplant_fuer },
  });
  res.locals.auditLogged = true;
  res.json({ ok: true, message: `Freigegeben. Geht an ${jetzt} Empfänger.` });
});

/**
 * Abbrechen oder die Freigabe zurücknehmen.
 *
 * Bis zur letzten Minute. Ein laufender Versand lässt sich nicht mehr
 * zurückholen — was raus ist, ist raus —, aber der Rest bleibt stehen.
 */
router.post('/rundmail/plan/:id(\\d+)/abbrechen', async (req, res) => {
  const p = await db('rundmail_plan').where({ id: req.params.id, tenant_id: req.user.tenantId }).first();
  if (!p) return res.status(404).json({ error: 'Nicht gefunden' });
  if (p.status === 'versendet') return res.status(409).json({ error: 'Dieser Versand ist durch.' });

  /*
   * Drei Lagen, drei Ergebnisse — und sie auseinanderzuhalten ist wichtiger,
   * als es aussieht:
   *
   *   läuft schon    abgebrochen. Was raus ist, ist raus, der Rest bleibt.
   *   freigegeben    zurück in den Entwurf. Du wolltest es noch einmal ansehen.
   *   Entwurf        verworfen. Du willst ihn los sein.
   *
   * Hätte ich die letzten beiden zusammengefasst, wäre "verwerfen" bei einem
   * Entwurf wirkungslos geblieben: Er wäre Entwurf geblieben und am nächsten
   * Tag wieder in der Liste gestanden.
   */
  const neuerStand = p.versand_begonnen_am ? 'abgebrochen'
    : p.status === 'freigegeben' ? 'entwurf' : 'abgebrochen';

  await db('rundmail_plan').where({ id: p.id }).update({
    status: neuerStand, freigegeben_am: null, freigegeben_von: null,
  });
  await req.audit({
    action: 'mail.rundmail_abgebrochen', resource: 'rundmail_plan', resourceId: p.id,
    oldValue: { status: p.status }, newValue: { status: neuerStand },
  });
  res.locals.auditLogged = true;
  res.json({
    ok: true,
    message: p.versand_begonnen_am
      ? `Gestoppt. ${p.gesendet} Mails waren schon raus und bleiben es.`
      : p.status === 'freigegeben'
        ? 'Freigabe zurückgenommen. Der Entwurf bleibt stehen.'
        : 'Entwurf verworfen.',
  });
});

module.exports = router;
