/**
 * Verfügbarkeit — Kern von Sprint 2.
 * Öffentliche Token-Routen (Ein-Klick aus der Erinnerungs-Mail, KEIN Login)
 * + Self-Service für angemeldete Experten. Insert-only: jeder Stand ist eine
 * neue Zeile, die Historie bleibt vollständig (Audit-Prinzip).
 */
const express = require('express');
const { z } = require('zod');
const { db } = require('../db/knex');
const { verifyToken } = require('../utils/tokens');
const { requireAuth } = require('../middleware/auth');
const { WAHL_TAGE, STANDARD_TAGE, rhythmusVon } = require('../utils/verfuegbarkeit');

const router = express.Router();

const updateSchema = z.object({
  status: z.enum(['sofort', 'ab_datum', 'teilweise', 'ausgebucht']),
  ab_datum: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  auslastung_prozent: z.union([z.literal(20), z.literal(40), z.literal(60), z.literal(80), z.literal(100)]).nullable().optional(),
  kommentar: z.string().max(300).optional(),
});

function expertFromToken(token) {
  const payload = verifyToken(token, 'confirm-availability');
  return db('experts').where({ id: payload.sub }).first();
}

async function insertAvailability(expert, data, source) {
  const [row] = await db('availabilities')
    .insert({
      tenant_id: expert.tenant_id,
      expert_id: expert.id,
      status: data.status,
      ab_datum: data.ab_datum || null,
      auslastung_prozent: data.auslastung_prozent || null,
      kommentar: data.kommentar || null,
      confirmed_at: db.fn.now(),
      source,
    })
    .returning('*');
  await db('audit_log').insert({
    tenant_id: expert.tenant_id,
    actor_id: expert.user_id,
    action: 'availability.update',
    resource: 'availabilities',
    resource_id: row.id,
    new_value_json: JSON.stringify(data),
  });
  return row;
}

/**
 * Den Rhythmus setzen und festhalten, wer das wollte.
 *
 * Die Quelle steht dabei, weil sie die Frage beantwortet, die sonst später
 * aufkommt: Warum wird dieser eine alle vier Wochen gefragt und alle
 * anderen alle acht? Weil er es so wollte — oder weil du es eingestellt
 * hast. Ohne diese Spalte ist das in einem halben Jahr nicht mehr zu
 * rekonstruieren.
 */
async function setzeRhythmus(expert, tage, quelle) {
  await db('experts').where({ id: expert.id }).update({
    rhythmus_tage: tage, rhythmus_gesetzt_am: new Date(), rhythmus_quelle: quelle,
  });
  await db('audit_log').insert({
    tenant_id: expert.tenant_id,
    actor_id: quelle === 'experte' ? expert.user_id : null,
    action: 'verfuegbarkeit.rhythmus',
    resource: 'experts',
    resource_id: expert.id,
    new_value_json: JSON.stringify({ tage, quelle }),
  });
}

/** Kontext für die öffentliche Bestätigungsseite. */
router.get('/context', async (req, res) => {
  try {
    const expert = await expertFromToken(req.query.token);
    if (!expert) return res.status(404).json({ error: 'Profil nicht gefunden' });
    const latest = await db('availabilities').where({ expert_id: expert.id }).orderBy('created_at', 'desc').first();
    res.json({
      vorname: expert.vorname,
      latest,
      // v1.53.0: Wie oft gefragt wird, steht jetzt auf der Seite, auf der
      // gefragt wird. Gregor musste erst eine Mail schreiben, um das zu
      // erfahren — und hat in derselben Mail mit Abmeldung gedroht.
      rhythmus: {
        tage: rhythmusVon(expert),
        standard: STANDARD_TAGE,
        wahl: WAHL_TAGE,
        selbst_gesetzt: Boolean(expert.rhythmus_tage),
      },
    });
  } catch {
    res.status(400).json({ error: 'Link ungültig oder abgelaufen' });
  }
});

/** Ein-Klick: „Ja, unverändert" — bestätigt den letzten Stand neu. */
router.post('/confirm', async (req, res) => {
  try {
    const expert = await expertFromToken(req.body.token);
    const latest = await db('availabilities').where({ expert_id: expert.id }).orderBy('created_at', 'desc').first();
    if (!latest) return res.status(400).json({ error: 'Keine Verfügbarkeit hinterlegt — bitte „Ändern" nutzen' });
    await insertAvailability(expert, {
      status: latest.status,
      ab_datum: latest.ab_datum ? new Date(latest.ab_datum).toISOString().slice(0, 10) : null,
      auslastung_prozent: latest.auslastung_prozent,
      kommentar: 'Bestätigt per Ein-Klick-Link',
    }, 'reminder_link');
    res.json({ ok: true, message: 'Vielen Dank — Ihre Verfügbarkeit ist bestätigt.' });
  } catch {
    res.status(400).json({ error: 'Link ungültig oder abgelaufen' });
  }
});

/** „Ändern…" aus der Mail — neuer Stand ohne Login. */
router.post('/update', async (req, res) => {
  const parsed = updateSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Ungültige Angaben' });
  try {
    const expert = await expertFromToken(req.body.token);
    await insertAvailability(expert, parsed.data, 'reminder_link');
    res.json({ ok: true, message: 'Vielen Dank — Ihre Verfügbarkeit ist aktualisiert.' });
  } catch {
    res.status(400).json({ error: 'Link ungültig oder abgelaufen' });
  }
});

/**
 * v1.53.0 — Den eigenen Abfragerhythmus wählen.
 *
 * Ohne Anmeldung, über denselben Link aus der Mail. Das ist der Punkt: Wer
 * die Mail als zu häufig empfindet, hat sie gerade offen — und soll dort
 * umstellen können, statt sich dafür anzumelden, ein Profil zu suchen oder
 * zu schreiben. Jeder Schritt dazwischen ist einer, nach dem stattdessen
 * die Abmeldung kommt.
 *
 * Die Wahl verlängert nicht rückwirkend: Wer heute von 14 Tagen auf 84
 * stellt, wird nicht erst in zwölf Wochen gefragt, sondern zwölf Wochen
 * nach seiner letzten Bestätigung. Meistens ist das sofort, und das ist
 * richtig so — die Umstellung ist keine Pause.
 */
router.post('/rhythmus', async (req, res) => {
  const tage = Number(req.body?.tage);
  if (!WAHL_TAGE.includes(tage)) {
    return res.status(400).json({ error: 'Bitte einen der angebotenen Abstände wählen.' });
  }
  try {
    const expert = await expertFromToken(req.body.token);
    if (!expert) return res.status(404).json({ error: 'Profil nicht gefunden' });
    await setzeRhythmus(expert, tage, 'experte');
    res.json({ ok: true, message: `Alles klar — wir fragen künftig alle ${tage / 7} Wochen.` });
  } catch {
    res.status(400).json({ error: 'Link ungültig oder abgelaufen' });
  }
});

/** Dasselbe für den angemeldeten Experten in seinem Profil. */
router.post('/rhythmus/self', requireAuth, async (req, res) => {
  const tage = Number(req.body?.tage);
  if (!WAHL_TAGE.includes(tage)) {
    return res.status(400).json({ error: 'Bitte einen der angebotenen Abstände wählen.' });
  }
  const expert = await db('experts').where({ user_id: req.user.id }).first();
  if (!expert) return res.status(404).json({ error: 'Kein Expertenprofil vorhanden' });
  await setzeRhythmus(expert, tage, 'experte');
  res.json({ ok: true, message: `Alles klar — wir fragen künftig alle ${tage / 7} Wochen.` });
});

/** Self-Service (angemeldeter Experte). */
router.post('/self', requireAuth, async (req, res) => {
  const parsed = updateSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Ungültige Angaben' });
  const expert = await db('experts').where({ user_id: req.user.id }).first();
  if (!expert) return res.status(404).json({ error: 'Kein Expertenprofil vorhanden' });
  const row = await insertAvailability(expert, parsed.data, 'self');
  res.status(201).json({ ok: true, availability: row });
});

module.exports = router;
