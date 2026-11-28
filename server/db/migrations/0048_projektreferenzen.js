/**
 * v1.57.0 — Ein Interim-Mandat ist weder Anstellung noch Ausbildung.
 *
 * Bis hierher gab es zwei Gattungen: `career_steps` für den Werdegang und
 * `educations` für Abschlüsse. Ein Mandat passte in keine von beiden und
 * landete deshalb in `career_steps`, zwischen Festanstellungen. Damit fehlte
 * genau das, was einen Interim-Manager verkauft: Branche, Rolle im Projekt,
 * Ergebnis, Größenordnung.
 *
 * Der Vergleich mit Klaiton hat es deutlich gemacht — dort heißt die dritte
 * Gattung "Projektreferenzen" und ist die längste Liste im Profil. Das ist
 * kein Zufall: Wer seit zwanzig Jahren selbständig ist, hat zwei
 * Anstellungen und vierzig Mandate.
 *
 * Entwurfsentscheidungen, die hier festgelegt sind:
 *
 *   Zeitraum als zwei Datumsfelder, nicht als Freitext.
 *     `career_steps.zeitraum` ist ein String ("2018 – 2020"), und deshalb
 *     lässt sich nicht sortieren, nicht filtern und nicht rechnen. Bei
 *     Referenzen braucht man genau das: die jüngsten zuerst, die
 *     Branchenerfahrung in Jahren. `bis` darf leer bleiben, das heißt
 *     "läuft noch".
 *
 *   Der Auftraggeber steht als Typ da, nicht als Name.
 *     Referenzen landen im Profilvorschlag beim Kunden, und der ist
 *     anonym. "Maschinenbauer, 400 Mitarbeiter" sagt genug und verrät
 *     niemanden. Wer den Namen nennen darf, trägt ihn in `auftraggeber`
 *     ein — ein Feld, das nie nach außen geht und nur dir angezeigt wird.
 *
 *   Ein Status, der in v1.58.0 Bedeutung bekommt.
 *     Hier nur angelegt und auf "offen" gesetzt. Die Bestätigung durch den
 *     damaligen Auftraggeber kommt in der nächsten Etappe; die Spalte jetzt
 *     mitzunehmen spart eine zweite Migration über dieselbe Tabelle.
 */
exports.up = async function up(knex) {
  await knex.schema.createTable('projektreferenzen', (t) => {
    t.increments('id').primary();
    t.integer('tenant_id').notNullable().references('tenants.id');
    t.integer('expert_id').notNullable().references('experts.id');

    t.string('titel', 250).notNullable();     // "Carve-out von 64 Gesellschaften"
    t.string('rolle', 150);                   // die Rolle IM Projekt, nicht der Beruf
    t.string('branche', 120);
    t.string('auftraggeber_typ', 150);        // "Maschinenbauer, 400 MA" — geht nach außen
    t.string('auftraggeber', 200);            // Klarname, bleibt im Haus

    t.date('von');
    t.date('bis');                            // leer = läuft noch

    t.text('ergebnis');                       // was dabei herauskam, in ein, zwei Sätzen
    t.bigInteger('volumen_cent');             // Projekt- oder Umsatzvolumen, wenn nennbar

    // v1.58.0 wird daraus: offen | selbst | haus | auftraggeber
    t.string('status', 20).notNullable().defaultTo('offen');

    // Woher der Eintrag kam. "uebernommen" heißt: aus career_steps
    // vorgeschlagen und von dir durchgewinkt.
    t.string('quelle', 20).notNullable().defaultTo('erfasst');
    t.integer('aus_career_step');             // für den Rückweg, falls sich jemand vertut

    t.integer('sortierung').notNullable().defaultTo(0);
    t.timestamp('created_at').defaultTo(knex.fn.now());
    t.timestamp('updated_at').defaultTo(knex.fn.now());

    t.index(['expert_id', 'von']);
    t.index(['tenant_id', 'branche']);
  });

  /**
   * Die Gegenrichtung: Ein career_step, der als Mandat erkannt und
   * übernommen wurde, bleibt stehen, wird aber markiert. Löschen wäre
   * falsch — vielleicht war die Einschätzung daneben, und dann will man
   * zurück.
   */
  await knex.schema.alterTable('career_steps', (t) => {
    t.timestamp('als_referenz_uebernommen_am');
  });
};

exports.down = async function down(knex) {
  await knex.schema.alterTable('career_steps', (t) => {
    t.dropColumn('als_referenz_uebernommen_am');
  });
  await knex.schema.dropTableIfExists('projektreferenzen');
};
