/**
 * v1.52.0 — Die Absage gehört an die Bewerbung, nicht nur an die Vorlage.
 *
 * Seit v1.49.0 kann ein Kunde ein Profil ablehnen, und daraus wird eine
 * Absage, die auf Freigabe wartet. Der häufigere Weg lief daran vorbei:
 * In der Pipeline einen Kandidaten auf "abgelehnt" stellen löste gar nichts
 * aus. Der Kandidat sah den neuen Stand in seiner Projektliste — und erfuhr
 * die Absage so aus dem System, bevor ihm jemand geschrieben hatte.
 *
 * Patrick Scheerer hat genau das zurückgemeldet: "im System steht
 * mittlerweile eine Absage, was sehr schade wäre." Das ist die schlechteste
 * aller Reihenfolgen.
 *
 * Dieselben drei Felder wie an der Vorlagenposition, damit beide Wege
 * dieselbe Logik benutzen können.
 */
exports.up = async function up(knex) {
  await knex.schema.alterTable('applications', (t) => {
    t.timestamp('absage_freigegeben_am'); // du hast sie durchgewinkt
    t.timestamp('absage_verschickt_am');  // sie ist draußen (oder selbst erledigt)
    t.text('absage_zusatz');              // was du ergänzt hast, für die Akte
  });
};

exports.down = async function down(knex) {
  await knex.schema.alterTable('applications', (t) => {
    t.dropColumn('absage_freigegeben_am');
    t.dropColumn('absage_verschickt_am');
    t.dropColumn('absage_zusatz');
  });
};
