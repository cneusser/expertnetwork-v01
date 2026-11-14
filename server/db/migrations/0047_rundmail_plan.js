/**
 * v1.54.0 — Eine Rundmail, die zu einer bestimmten Zeit hinausgeht.
 *
 * Bisher konnte eine Rundmail nur sofort raus. Für "Montag um 9" hieß das:
 * Montag um 9 selbst davorsitzen. Eine Mail an alle ist aber genau die Art
 * Nachricht, die man abends in Ruhe schreibt und morgens verschickt haben
 * will.
 *
 * Drei Zustände, und der mittlere ist der wichtige:
 *
 *   entwurf        geschrieben, aber nicht freigegeben. Geht nie raus.
 *   freigegeben    geht zum geplanten Zeitpunkt raus, bis dahin abbrechbar.
 *   versendet      durch (oder mit Fehlern durch, die dabeistehen).
 *
 * Ein Entwurf verschickt sich nicht von allein, auch wenn sein Zeitpunkt
 * vorbei ist. Das ist der Unterschied zwischen einem geplanten Versand und
 * einer Falle: Wer einen Entwurf liegen lässt und es sich anders überlegt,
 * soll nicht dadurch überrascht werden, dass ein Datum verstreicht.
 *
 * Der Zeitpunkt steht als absoluter Zeitstempel. Die Oberfläche rechnet aus
 * der Eingabe des Nutzers um. So ist es egal, in welcher Zeitzone der
 * Server läuft — und bei Railway läuft er in UTC, während "Montag 9 Uhr"
 * deutsche Zeit meint. Dieselbe Sorte Fehler hat mir in v1.38.0 schon einen
 * ganzen Monatsbericht verschoben.
 */
exports.up = async function up(knex) {
  await knex.schema.createTable('rundmail_plan', (t) => {
    t.increments('id').primary();
    t.integer('tenant_id').notNullable().references('tenants.id');
    t.string('betreff', 200).notNullable();
    t.text('body_text').notNullable();
    t.string('segment', 20).notNullable().defaultTo('freigegeben');
    t.timestamp('geplant_fuer').notNullable();

    t.string('status', 20).notNullable().defaultTo('entwurf'); // entwurf|freigegeben|versendet|abgebrochen
    t.integer('freigegeben_von');
    t.timestamp('freigegeben_am');

    // Der Versand läuft in Portionen. Steht hier, wie weit er ist, kann ein
    // abgebrochener Lauf dort weitermachen, wo er aufgehört hat, statt
    // jemanden zweimal anzuschreiben.
    t.timestamp('versand_begonnen_am');
    t.timestamp('versand_fertig_am');
    t.integer('gesendet').notNullable().defaultTo(0);
    t.integer('letzte_expert_id').notNullable().defaultTo(0);
    t.text('fehler_json');

    t.timestamp('created_at').defaultTo(knex.fn.now());
    t.index(['status', 'geplant_fuer']);
  });
};

exports.down = async function down(knex) {
  await knex.schema.dropTableIfExists('rundmail_plan');
};
