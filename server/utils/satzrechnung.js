/**
 * v1.60.0 — Die Rechnung zwischen Kundensatz und Einkauf.
 *
 * Die Fehlerklasse, die hier zugemacht wird, hat einen Namen: v1.47.1. In
 * einem Tagessatzfeld stand ein Stundensatz, mal 1,2 gerechnet kamen
 * "210 EUR" für einen Geschäftsführer heraus, und das stand so im Vorschlag
 * an einen Kunden.
 *
 * Drei Dinge verhindern die Wiederholung:
 *
 *   1. Die Einheit steht dabei. Ein Feld, das Tagessatz heißt und einen
 *      Stundensatz enthält, ist keine Datenpflegefrage, sondern ein
 *      Entwurfsfehler.
 *   2. Gerechnet wird in eine Richtung: vom Kundensatz zum Einkauf. Der
 *      Kundensatz ist die verhandelte Zahl, alles andere leitet sich ab.
 *   3. Es wird gewarnt, bevor etwas rausgeht, nicht hinterher.
 */
const { SATZ_MIN_EUR, SATZ_MAX_EUR } = require('./vorlage');

/** Ein Tag hat acht Stunden. Dieselbe Annahme wie bei der Stundenübergabe. */
const STUNDEN_JE_TAG = 8;

const SPESEN_TEXT = {
  frei: 'zzgl. Reisekosten und Spesen nach Aufwand',
  pauschale: 'zzgl. Spesenpauschale',
  nach_aufwand: 'zzgl. Reisekosten und Spesen nach Beleg',
  im_satz: 'Reisekosten und Spesen sind im Satz enthalten',
};

/**
 * Einen Satz auf Tagesbasis bringen.
 *
 * Gibt zurück, ob umgerechnet wurde — die Oberfläche soll es sagen können,
 * statt eine Zahl zu zeigen, die anders aussieht als die eingegebene.
 */
function alsTagessatz(cent, einheit) {
  if (cent == null) return { cent: null, umgerechnet: false };
  if (einheit === 'stunde') {
    return { cent: Math.round(cent * STUNDEN_JE_TAG), umgerechnet: true };
  }
  return { cent, umgerechnet: false };
}

/**
 * Was beim Experten ankommt, wenn der Kunde X zahlt.
 *
 * Der Aufschlag ist ein Aufschlag auf den Einkauf, kein Abzug vom Verkauf:
 * 1.680 bei 20 Prozent heißt 1.400 Einkauf, nicht 1.344. Diese Verwechslung
 * kostet bei jedem Mandat vierstellig, und sie passiert ständig.
 */
function einkaufAus(kundeCent, aufschlagProzent) {
  if (kundeCent == null) return null;
  const p = Number(aufschlagProzent) || 0;
  return Math.round(kundeCent / (1 + p / 100));
}

/** Die Gegenrichtung, für den Fall, dass der Einkauf feststeht. */
function kundeAus(einkaufCent, aufschlagProzent) {
  if (einkaufCent == null) return null;
  const p = Number(aufschlagProzent) || 0;
  return Math.round(einkaufCent * (1 + p / 100));
}

/**
 * Was an einer Satzkonstellation auffällt.
 *
 * Gibt Klartext zurück, keine Fehlercodes: Die Sätze stehen in der
 * Oberfläche neben dem Feld, und wer sie liest, soll wissen, was zu tun
 * ist.
 */
function warnungen({ kundeCent, einkaufCent, einheit = 'tag', aufschlagProzent = 20 }) {
  const raus = [];
  const eur = (c) => Math.round(c / 100).toLocaleString('de-DE');

  const kunde = alsTagessatz(kundeCent, einheit);
  const einkauf = einkaufCent != null ? einkaufCent : einkaufAus(kunde.cent, aufschlagProzent);

  if (kunde.cent != null) {
    const kEur = kunde.cent / 100;
    if (kEur < SATZ_MIN_EUR) {
      raus.push(`${eur(kunde.cent)} EUR am Tag ist ungewöhnlich wenig. `
        + 'Ist das vielleicht ein Stundensatz? Dann bitte die Einheit umstellen.');
    }
    if (kEur > SATZ_MAX_EUR) {
      raus.push(`${eur(kunde.cent)} EUR am Tag ist ungewöhnlich viel. Bitte noch einmal ansehen.`);
    }
  }

  if (kunde.cent != null && einkauf != null) {
    if (einkauf >= kunde.cent) {
      raus.push('Der Einkauf liegt nicht unter dem Kundensatz. So bleibt nichts übrig.');
    } else {
      const marge = (kunde.cent - einkauf) / kunde.cent;
      if (marge < 0.08) {
        raus.push(`Die Marge liegt bei ${Math.round(marge * 100)} Prozent. `
          + 'Das deckt den Aufwand selten.');
      }
    }
  }

  return raus;
}

/**
 * Was in der Anfrage an den Kandidaten steht.
 *
 * Der Kundensatz, nicht die Marge. Klaiton legt seinen Anteil offen, weil
 * er dort immer 25 Prozent beträgt und nachrechenbar ist. Bei verschiedenen
 * Aufschlägen je Kunde schafft Offenlegung nur Verhandlungsdruck im
 * Einzelfall — ohne dass der Kandidat dadurch mehr bekäme.
 */
function fuerKandidat({ kundeCent, einheit = 'tag', spesenRegel, spesenHinweis }) {
  const satz = alsTagessatz(kundeCent, einheit);
  if (satz.cent == null && !spesenRegel) return null;

  return {
    satz_kunde_cent: satz.cent,
    satz_text: satz.cent
      ? `${Math.round(satz.cent / 100).toLocaleString('de-DE')} EUR pro Tag, Budget des Kunden`
      : null,
    spesen: spesenHinweis || SPESEN_TEXT[spesenRegel] || null,
    // Damit niemand rätselt, ob der genannte Satz brutto, netto oder
    // inklusive Vermittlung ist.
    hinweis: satz.cent
      ? 'Das ist der Betrag, den der Kunde zahlt. Nenne uns deinen Wunschsatz; '
        + 'die Differenz ist unsere Vergütung.'
      : null,
  };
}

module.exports = {
  STUNDEN_JE_TAG, SPESEN_TEXT, alsTagessatz, einkaufAus, kundeAus, warnungen, fuerKandidat,
};
