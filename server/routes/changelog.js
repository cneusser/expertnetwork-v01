/**
 * v1.62.0 — Der Changelog, lesbar aus der Anwendung heraus.
 *
 * Bisher stand in der Fußzeile eine Zahl, und was hinter ihr steckte,
 * wusste nur, wer die Datei im Repository aufschlug. Jetzt ist die Zahl
 * ein Knopf.
 *
 * Zwei Entscheidungen, die hier festgehalten gehören:
 *
 *   Nur für die Verwaltung. Der Changelog ist hausintern geschrieben. Er
 *   nennt Beschwerden beim Namen, erklärt Fehlentscheidungen und
 *   beschreibt Innenleben. Das ist seine Stärke und der Grund, ihn nicht
 *   an Experten und Kunden auszuliefern: Sonst müsste er künftig für
 *   fremde Augen geschrieben werden, und dann taugt er für niemanden mehr.
 *
 *   Nicht ins Bündel gebacken. Die Datei hat achtundsiebzig Kilobyte und
 *   wächst mit jedem Release. Sie in den Client zu packen hieße, sie bei
 *   jedem Seitenaufruf mitzuladen, damit sie einmal im Quartal jemand
 *   anschaut. Also wird sie geholt, wenn jemand klickt.
 */
const express = require('express');
const fs = require('node:fs/promises');
const path = require('node:path');

const { requireAuth, requireRole } = require('../middleware/auth');

const router = express.Router();
router.use(requireAuth, requireRole('admin'));

/*
 * Wo die Datei liegt. Im Repository eine Ebene über dem Server, in einem
 * Container je nach Bauweise auch daneben. Beide Wege probieren ist
 * billiger, als sich auf einen zu verlassen und im Betrieb einen leeren
 * Dialog zu zeigen.
 */
const KANDIDATEN = [
  path.join(__dirname, '..', '..', 'CHANGELOG.md'),
  path.join(__dirname, '..', 'CHANGELOG.md'),
];

/** Wie viele Abschnitte ohne ausdrückliche Nachfrage. */
const VORGABE_ABSCHNITTE = 12;

async function lies() {
  for (const p of KANDIDATEN) {
    try { return await fs.readFile(p, 'utf8'); } catch { /* nächster Versuch */ }
  }
  return null;
}

/**
 * Den Text in Einträge zerlegen.
 *
 * Ein Eintrag beginnt mit "## v1.61.3 — Überschrift". Die Kopfzeilen
 * davor (Titel und Versionsschema) gehören zu keinem Eintrag und
 * fallen weg; im Dialog interessiert niemanden die Erklärung des
 * Schemas, die im Repository am richtigen Platz steht.
 */
function zerlege(text) {
  const raus = [];
  let aktuell = null;
  for (const zeile of text.split('\n')) {
    const m = zeile.match(/^##\s+(v[\d.]+)\s*(?:[—–-]\s*)?(.*)$/);
    if (m) {
      if (aktuell) raus.push(aktuell);
      aktuell = { version: m[1], titel: m[2].trim(), text: '' };
    } else if (aktuell) {
      aktuell.text += `${zeile}\n`;
    }
  }
  if (aktuell) raus.push(aktuell);
  return raus.map((e) => ({ ...e, text: e.text.trim() }));
}

/**
 * GET /api/changelog?alle=1
 *
 * Ohne `alle` die letzten zwölf Einträge. Das deckt ein paar Monate ab
 * und hält den Dialog lesbar; wer weiter zurück will, bekommt alles.
 */
router.get('/', async (req, res) => {
  const text = await lies();
  if (!text) {
    return res.status(404).json({ error: 'Der Changelog liegt in dieser Umgebung nicht vor.' });
  }
  const alle = zerlege(text);
  const zeigen = req.query.alle === '1' ? alle : alle.slice(0, VORGABE_ABSCHNITTE);
  res.json({ eintraege: zeigen, gesamt: alle.length, vollstaendig: zeigen.length === alle.length });
});

module.exports = { router, zerlege, VORGABE_ABSCHNITTE };
