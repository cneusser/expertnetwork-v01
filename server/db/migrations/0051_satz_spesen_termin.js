/**
 * v1.60.0 — Satz, Spesen und Termin stehen in der Anfrage.
 *
 * Drei Dinge, die bisher im Gespräch geklärt wurden und deshalb in jedem
 * Vorgang einzeln Zeit kosten. Klaiton schreibt sie ins Inserat, und zwar
 * so: "Tagessatzindikation: € 1.680,- (inkl. 25% Klaiton Anteil) … Unsere
 * Tagessätze berechnen wir exkl. Reisekosten und Spesen … Die Interviewslots
 * bei unserem Kunden sind am 03.12.26 zwischen 13:30-15:00 Uhr geblockt."
 *
 * ---------------------------------------------------------------------------
 * 1. Der Kundensatz, getrennt vom Einkauf.
 *
 * `tagessatz_von_eur` und `tagessatz_bis_eur` stehen schon am Projekt, aber
 * ohne Angabe, welche Seite gemeint ist. Genau daran ist v1.47.1 gescheitert:
 * In einem Feld stand ein Stundensatz, und heraus kamen 210 Euro am Tag für
 * einen Geschäftsführer.
 *
 * `satz_kunde_eur` ist ausdrücklich das, was der Kunde zahlt. Was davon beim
 * Experten ankommt, rechnet das System aus dem Aufschlag — nicht umgekehrt.
 *
 * ---------------------------------------------------------------------------
 * 2. Die Spesenregelung.
 *
 * "zzgl. Reisekosten" war bisher ein Satz, den jemand in eine Notiz schrieb
 * und der mit Glück in die Vorlage kam (v1.47.1 liest ihn aus der
 * Rückmeldung). Als Feld ist er dort, wo er hingehört: am Projekt, einmal
 * gesetzt, in jeder Unterlage gleich.
 *
 * ---------------------------------------------------------------------------
 * 3. Das Interviewfenster.
 *
 * Steht es in der Anfrage, beantwortet der Kandidat die Terminfrage beim
 * Interessebekunden mit. Das erledigt die Terminfindung, bevor sie beginnt
 * — und macht die seit Wochen offene Etappe D kleiner, statt sie zu bauen.
 */
exports.up = async function up(knex) {
  await knex.schema.alterTable('projects', (t) => {
    // Was der Kunde zahlt, in Cent. Beträge nie in Euro-Spalten.
    t.bigInteger('satz_kunde_cent');
    t.string('satz_einheit', 20).defaultTo('tag'); // tag | stunde — nie wieder raten

    // frei | pauschale | nach_aufwand | im_satz
    t.string('spesen_regel', 20);
    t.string('spesen_hinweis', 300);

    // "ca. 40 Beratungstage" sagt mehr als "40 %", wenn das Projekt
    // unregelmäßig läuft. Beides nebeneinander, keines ersetzt das andere.
    t.integer('beratungstage');

    t.timestamp('interview_von');
    t.timestamp('interview_bis');
    t.string('interview_hinweis', 300);
  });

  /**
   * Was der Kandidat zum Termin gesagt hat.
   *
   * An der Bewerbung, nicht am Projekt: Die Antwort ist persönlich, und
   * zwei Kandidaten können verschieden können.
   */
  await knex.schema.alterTable('applications', (t) => {
    t.string('interview_antwort', 20); // passt | passt_nicht | unklar
    t.string('interview_notiz', 300);
    t.timestamp('interview_antwort_am');
  });
};

exports.down = async function down(knex) {
  await knex.schema.alterTable('applications', (t) => {
    t.dropColumn('interview_antwort');
    t.dropColumn('interview_notiz');
    t.dropColumn('interview_antwort_am');
  });
  await knex.schema.alterTable('projects', (t) => {
    t.dropColumn('satz_kunde_cent');
    t.dropColumn('satz_einheit');
    t.dropColumn('spesen_regel');
    t.dropColumn('spesen_hinweis');
    t.dropColumn('beratungstage');
    t.dropColumn('interview_von');
    t.dropColumn('interview_bis');
    t.dropColumn('interview_hinweis');
  });
};
