/**
 * v1.58.0 — Was geprüft ist, zählt anders als was behauptet ist.
 *
 * Zwei Dinge in einer Migration, weil sie dieselbe Frage beantworten: Wie
 * verlässlich ist eine Angabe im Profil?
 *
 * ---------------------------------------------------------------------------
 * 1. Referenzen bekommen einen Status, der etwas bedeutet.
 *
 * Seit v1.57.0 steht an jeder Referenz "offen". Klaiton zeigt an derselben
 * Stelle "Bestätigt", und das ist der Unterschied zwischen einer Behauptung
 * und einer Auskunft. Vier Stufen, aufsteigend:
 *
 *   offen         niemand hat hingesehen
 *   selbst        der Experte sagt, es stimmt (wenig wert, aber ehrlich)
 *   haus          du hast das Mandat selbst begleitet und stehst dafür ein
 *   auftraggeber  der damalige Auftraggeber hat es per Link bestätigt
 *
 * Die oberste Stufe ist die teure und die einzige, die ein Kunde nicht
 * anzweifeln kann. Sie läuft über denselben Weg wie die Kundenbewertung
 * aus v1.15.0: ein Link, kein Konto, eine Frage.
 *
 * Der Name des Bestätigenden wird festgehalten, aber nie weitergegeben.
 * Er ist der Beleg für den Fall, dass jemand nachfragt — nicht Teil des
 * Profilvorschlags.
 *
 * ---------------------------------------------------------------------------
 * 2. Skills bekommen eine Stufe mit Ankern.
 *
 * `expert_skills.level` ist heute Freitext. Jeder schreibt etwas anderes
 * hinein, und niemand kann zwei Profile vergleichen. Klaiton benutzt eine
 * Skala von eins bis drei und sagt dazu, was die Stufen bedeuten:
 *
 *   1 Grundkenntnis   bis 3 Jahre oder höchstens 2 Projekte
 *   2 Fortgeschritten 3 bis 5 Jahre oder 3 bis 5 Projekte
 *   3 Experte         mehr als 5 Jahre oder mehr als 5 Projekte
 *
 * Die Anker sind der ganze Trick. Ohne sie ist jeder überall Experte, und
 * die Skala sagt so wenig wie der Freitext davor.
 *
 * `level` bleibt stehen. Eine Spalte zu löschen, in der zweihundert
 * Menschen etwas eingetragen haben, nur weil ein besseres Feld danebensteht,
 * wäre vermessen.
 */
exports.up = async function up(knex) {
  await knex.schema.alterTable('projektreferenzen', (t) => {
    t.timestamp('bestaetigt_am');
    t.string('bestaetigt_durch', 200);   // Name, bleibt im Haus
    t.string('bestaetigt_rolle', 150);   // "damaliger CFO" — für die Einordnung
    t.string('token', 64).unique();      // für den Bestätigungslink
    t.string('token_email', 200);        // an wen er ging
    t.timestamp('token_am');             // wann er rausging
    t.timestamp('token_gueltig_bis');
    t.text('bestaetigung_kommentar');    // was der Auftraggeber dazu schrieb
  });

  await knex.schema.alterTable('expert_skills', (t) => {
    // 1 | 2 | 3, null = nicht eingestuft. Kein Standardwert: Eine Stufe,
    // die niemand gesetzt hat, soll als "nicht gesetzt" erkennbar bleiben
    // und nicht als "Grundkenntnis" durchgehen.
    t.integer('stufe');
    t.timestamp('stufe_am');
  });
};

exports.down = async function down(knex) {
  await knex.schema.alterTable('expert_skills', (t) => {
    t.dropColumn('stufe');
    t.dropColumn('stufe_am');
  });
  await knex.schema.alterTable('projektreferenzen', (t) => {
    t.dropColumn('bestaetigt_am');
    t.dropColumn('bestaetigt_durch');
    t.dropColumn('bestaetigt_rolle');
    t.dropColumn('token');
    t.dropColumn('token_email');
    t.dropColumn('token_am');
    t.dropColumn('token_gueltig_bis');
    t.dropColumn('bestaetigung_kommentar');
  });
};
