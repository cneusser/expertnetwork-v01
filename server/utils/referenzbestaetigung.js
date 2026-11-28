/**
 * v1.58.0 — Eine Referenz bestätigen lassen.
 *
 * Die Strecke in vier Schritten:
 *
 *   1. Du erzeugst einen Link für eine Referenz und nennst die Adresse des
 *      damaligen Auftraggebers.
 *   2. Er öffnet ihn, ohne Konto, und sieht genau eine Frage: Hat diese
 *      Person das bei Ihnen gemacht?
 *   3. Er antwortet ja oder nein, mit Namen und optional einem Satz.
 *   4. Die Referenz trägt ab dann "vom Auftraggeber bestätigt".
 *
 * Was dabei NICHT passiert, ist genauso wichtig:
 *
 *   - Der Link geht nicht von allein raus. Einen ehemaligen Auftraggeber
 *     anzuschreiben ist eine Beziehungsentscheidung, keine Systemfunktion.
 *     Du formulierst die Mail, das System schickt sie auf deinen Klick.
 *   - Der Bestätigende sieht nur diese eine Referenz. Nicht das Profil,
 *     nicht die anderen Mandate, nicht den Tagessatz.
 *   - Sein Name geht nicht in den Profilvorschlag. Er ist der Beleg, falls
 *     jemand nachfragt, nicht das Verkaufsargument.
 *
 * Eine Verweigerung wird genauso festgehalten wie eine Zustimmung. Wer
 * "das war nicht so" antwortet, hat etwas Wichtiges gesagt, und es
 * wegzuwerfen wäre die teuerste Art, es zu ignorieren.
 */
const crypto = require('crypto');

/** Die Stufen, aufsteigend. Was weiter unten steht, wiegt mehr. */
const STUFEN = ['offen', 'selbst', 'haus', 'auftraggeber'];

const GUELTIG_TAGE = 30;

/** Wie viel eine Stufe wiegt, für Sortierung und Vergleich. */
const gewicht = (status) => Math.max(0, STUFEN.indexOf(status));

/**
 * Einen Bestätigungslink erzeugen.
 *
 * Gibt den Link zurück, verschickt aber nichts. Das Verschicken ist ein
 * eigener Schritt mit eigenem Klick, denn hier wird jemand angeschrieben,
 * der mit der Plattform nichts zu tun hat.
 */
async function linkErzeugen(db, { referenzId, tenantId, email }) {
  const ref = await db('projektreferenzen')
    .where({ id: referenzId, tenant_id: tenantId }).first();
  if (!ref) return { ok: false, grund: 'nicht_gefunden' };
  if (ref.bestaetigt_am) return { ok: false, grund: 'schon_bestaetigt' };

  const token = crypto.randomBytes(24).toString('hex');
  const bis = new Date(Date.now() + GUELTIG_TAGE * 24 * 3600 * 1000);

  await db('projektreferenzen').where({ id: ref.id }).update({
    token, token_email: email || null, token_am: new Date(), token_gueltig_bis: bis,
  });

  return { ok: true, token, gueltig_bis: bis, referenz: ref };
}

/**
 * Was der Bestätigende zu sehen bekommt.
 *
 * Bewusst karg: eine Referenz, ein Name, ein Zeitraum. Wer per Link
 * hereinkommt, hat keinen Anspruch darauf, das ganze Profil zu sehen, und
 * der Experte hat ein Interesse daran, dass es dabei bleibt.
 */
async function ansicht(db, token) {
  const ref = await db('projektreferenzen as r')
    .join('experts as e', 'e.id', 'r.expert_id')
    .where('r.token', token)
    .select('r.*', 'e.vorname', 'e.nachname')
    .first();

  if (!ref) return { ok: false, grund: 'nicht_gefunden' };
  if (ref.bestaetigt_am) return { ok: false, grund: 'schon_beantwortet' };
  if (ref.token_gueltig_bis && new Date(ref.token_gueltig_bis) < new Date()) {
    return { ok: false, grund: 'abgelaufen' };
  }

  const { jahresSpanne } = require('./projektreferenzen');
  return {
    ok: true,
    referenz: {
      person: `${ref.vorname} ${ref.nachname}`,
      titel: ref.titel,
      rolle: ref.rolle,
      zeitraum: jahresSpanne(ref),
      ergebnis: ref.ergebnis,
    },
  };
}

/**
 * Die Antwort verbuchen.
 *
 * `bestaetigt` false heißt nicht "nichts passiert": Der Status bleibt
 * offen, aber der Widerspruch steht in der Akte. Du sollst es erfahren,
 * bevor die Referenz im nächsten Profilvorschlag steht.
 */
async function antwortVerbuchen(db, { token, bestaetigt, name, rolle, kommentar }) {
  const ref = await db('projektreferenzen').where({ token }).first();
  if (!ref) return { ok: false, grund: 'nicht_gefunden' };
  if (ref.bestaetigt_am) return { ok: false, grund: 'schon_beantwortet' };
  if (ref.token_gueltig_bis && new Date(ref.token_gueltig_bis) < new Date()) {
    return { ok: false, grund: 'abgelaufen' };
  }
  if (!name || String(name).trim().length < 2) {
    return { ok: false, grund: 'kein_name' };
  }

  const jetzt = new Date();
  await db('projektreferenzen').where({ id: ref.id }).update({
    status: bestaetigt ? 'auftraggeber' : ref.status,
    bestaetigt_am: jetzt,
    bestaetigt_durch: String(name).trim().slice(0, 200),
    bestaetigt_rolle: rolle ? String(rolle).trim().slice(0, 150) : null,
    bestaetigung_kommentar: kommentar ? String(kommentar).slice(0, 2000) : null,
    // Der Token ist verbraucht. Ein zweites Mal antworten geht nicht, und
    // der Link in der Mail führt ab jetzt ins Leere statt in ein Formular.
    token: null,
    updated_at: jetzt,
  });

  return { ok: true, bestaetigt: Boolean(bestaetigt), referenz: ref };
}

/**
 * Den Stand über alle Referenzen einer Person.
 *
 * "4 von 6 bestätigt" ist die Zahl, die in den Profilvorschlag gehört. Sie
 * sagt mehr als jede Selbstbeschreibung, und sie lässt sich nicht behaupten.
 */
function stand(referenzen) {
  const zaehler = { offen: 0, selbst: 0, haus: 0, auftraggeber: 0 };
  for (const r of referenzen) zaehler[r.status] = (zaehler[r.status] || 0) + 1;

  // Als "bestätigt" zählt, wofür jemand anderes geradesteht: das Haus oder
  // der damalige Auftraggeber. Die Selbstauskunft zählt nicht mit, sonst
  // wäre die Zahl wertlos.
  const bestaetigt = zaehler.haus + zaehler.auftraggeber;
  return {
    gesamt: referenzen.length,
    bestaetigt,
    vom_auftraggeber: zaehler.auftraggeber,
    offen: zaehler.offen,
    text: referenzen.length
      ? `${bestaetigt} von ${referenzen.length} Referenzen bestätigt`
      : null,
  };
}

module.exports = {
  STUFEN, GUELTIG_TAGE, gewicht, linkErzeugen, ansicht, antwortVerbuchen, stand,
};
