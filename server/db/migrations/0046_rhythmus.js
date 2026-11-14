/**
 * v1.53.0 — Wie oft gefragt wird, entscheidet der Gefragte mit.
 *
 * Gregor schrieb: "Alle 14 Tage ist mir allerdings zu häufig. Ich schlage
 * vor, die Verfügbarkeit alle 8-12 Wochen abzufragen. Falls sich die Kadenz
 * nicht anpassen lässt, melde ich mich von diesen Mails ab."
 *
 * Das ist die teuerste Art, eine Beschwerde zu beantworten: Wer sich
 * abmeldet, ist nicht nur aus dem Verteiler, sondern praktisch aus dem
 * Netzwerk — ein Profil ohne bestätigte Verfügbarkeit legt man keinem
 * Kunden vor. Vierzehn Tage waren der Wert, bei dem wir angefangen hatten,
 * nicht einer, den jemand geprüft hätte.
 *
 * Die Spalte hält die Wahl des Experten. Leer heißt: Es gilt der Standard,
 * und wenn wir den später bewegen, bewegt er sich für alle mit, die nichts
 * eingestellt haben. Wer selbst gewählt hat, bleibt bei seiner Wahl — eine
 * Einstellung, die man dem Nutzer wieder wegnimmt, ist keine.
 */
exports.up = async function up(knex) {
  await knex.schema.alterTable('experts', (t) => {
    // 28 | 56 | 84 Tage. Null = Standard.
    t.integer('rhythmus_tage');
    t.timestamp('rhythmus_gesetzt_am');
    // Wer es gesetzt hat: 'experte' oder 'admin'. Für die Rückfrage, warum
    // bei jemandem etwas anderes gilt als überall sonst.
    t.string('rhythmus_quelle', 10);
  });
};

exports.down = async function down(knex) {
  await knex.schema.alterTable('experts', (t) => {
    t.dropColumn('rhythmus_tage');
    t.dropColumn('rhythmus_gesetzt_am');
    t.dropColumn('rhythmus_quelle');
  });
};
