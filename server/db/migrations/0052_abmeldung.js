/**
 * v1.61.0 — Abmelden, pflegen, gehen.
 *
 * Eine Rundmail ohne Abmeldemöglichkeit ist nicht bloß unhöflich, sie ist
 * angreifbar. Was bisher fehlte, waren drei verschiedene Dinge, die gern
 * verwechselt werden:
 *
 *   1. Keine Rundmails mehr. Der Experte bleibt im Netzwerk, bekommt
 *      weiter Projektanfragen und Verfügbarkeitserinnerungen, aber keine
 *      Neuigkeiten.
 *   2. Gar keine Mails mehr. Auch keine Anfragen. Das Profil bleibt, aber
 *      es passiert nichts mehr von allein.
 *   3. Löschung. Raus aus dem Netzwerk, Art. 17 DSGVO.
 *
 * Diese drei auseinanderzuhalten ist der ganze Punkt. Gregor wollte im
 * November weniger Mails und drohte mit Abmeldung, weil es nur eine
 * Abstufung gab: alles oder nichts. Wer heute auf "abmelden" klickt und
 * damit aus dem Netzwerk fliegt, war vielleicht nur vom Newsletter
 * genervt.
 *
 * Deshalb hat jede Stufe ihren eigenen Weg, und die Löschung fragt nach.
 * Ein Klick aus einer Mail heraus darf kein Profil vernichten, an dem
 * jemand zwanzig Jahre gebaut hat.
 */
exports.up = async function up(knex) {
  await knex.schema.alterTable('experts', (t) => {
    // Stufe 1 und 2. Null heißt: bekommt alles.
    t.timestamp('rundmail_abgemeldet_am');
    t.timestamp('alle_mails_abgemeldet_am');

    /*
     * Ein dauerhaftes Geheimnis je Person, aus dem sich die Links in den
     * Mails ableiten: Abmelden, Profil pflegen, Löschung anstoßen.
     *
     * Dauerhaft und nicht je Mail neu, weil die Links auch in einer zwei
     * Jahre alten Mail noch funktionieren müssen. Wer sich abmelden will,
     * sucht die letzte Mail, die er findet, nicht die neueste.
     */
    t.string('mail_schluessel', 64).unique();

    // Stufe 3: angefragt, aber noch nicht vollzogen.
    t.timestamp('loeschung_angefragt_am');
  });

  /*
   * Bestehende Experten bekommen ihren Schlüssel. Ohne das hätten alle,
   * die heute im Pool sind, keine funktionierenden Links in der nächsten
   * Rundmail, und die Abmeldung liefe wieder über eine Mail an Christian.
   */
  const crypto = require('crypto');
  const alle = await knex('experts').whereNull('mail_schluessel').select('id');
  for (const e of alle) {
    await knex('experts').where({ id: e.id })
      .update({ mail_schluessel: crypto.randomBytes(24).toString('hex') });
  }
};

exports.down = async function down(knex) {
  await knex.schema.alterTable('experts', (t) => {
    t.dropColumn('rundmail_abgemeldet_am');
    t.dropColumn('alle_mails_abgemeldet_am');
    t.dropColumn('mail_schluessel');
    t.dropColumn('loeschung_angefragt_am');
  });
};
