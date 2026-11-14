/**
 * v1.53.0 — Wie oft gefragt wird, entscheidet der Gefragte mit.
 *
 * Gregor schrieb nach einer vierzehntägigen Erinnerung: "Alle 14 Tage ist
 * mir zu häufig … Falls sich die Kadenz nicht anpassen lässt, melde ich
 * mich von diesen Mails ab."
 *
 * Die beiden Zusicherungen, die hier zählen:
 *
 *   - Der Grundtakt ist acht Wochen, nicht zwei.
 *   - Wer umstellt, bekommt seinen Takt — ohne Anmeldung, über denselben
 *     Link, den er gerade offen hat.
 *
 * Und eine Falle, die ich fast gebaut hätte: Die Umstellung darf keine
 * Pause sein. Wer heute auf zwölf Wochen stellt, hat nicht zwölf Wochen
 * Ruhe, sondern zwölf Wochen ab seiner letzten Bestätigung.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { db } = require('../db/knex');
const { seed } = require('../db/seed');
const { app } = require('../index');
const { signPurposeToken } = require('../utils/tokens');
const v = require('../utils/verfuegbarkeit');

let server; let baseUrl; let adminCookie; let tenantId;
const ids = {};

const TAG = 24 * 60 * 60 * 1000;
const vorTagen = (n) => new Date(Date.now() - n * TAG);

const post = (p, body, h = {}) =>
  fetch(baseUrl + p, { method: 'POST', headers: { 'Content-Type': 'application/json', ...h }, body: JSON.stringify(body || {}) });
const put = (p, body, h = {}) =>
  fetch(baseUrl + p, { method: 'PUT', headers: { 'Content-Type': 'application/json', ...h }, body: JSON.stringify(body || {}) });
const get = (p, h = {}) => fetch(baseUrl + p, { headers: h });

before(async () => {
  await db.migrate.latest();
  await seed();
  tenantId = (await db('tenants').where({ slug: 'phalanx' }).first()).id;
  server = app.listen(0);
  baseUrl = `http://127.0.0.1:${server.address().port}`;
  adminCookie = (await post('/api/auth/login', {
    email: process.env.ADMIN_EMAIL || 'admin@phalanx.example',
    password: process.env.ADMIN_PASSWORD || 'phalanx-admin-2026',
  })).headers.get('set-cookie');

  const alteE = (await db('experts').where({ tenant_id: tenantId })
    .andWhere('nachname', 'like', 'Takt153%').select('id')).map((x) => x.id);
  if (alteE.length) {
    await db('availabilities').whereIn('expert_id', alteE).del();
    await db('experts').whereIn('id', alteE).del();
  }

  for (const n of ['Takt153Eins', 'Takt153Zwei']) {
    const [e] = await db('experts').insert({
      tenant_id: tenantId, vorname: 'Gregor', nachname: n, status: 'freigegeben',
      email: `${n.toLowerCase()}@takt153.invalid`,
    }).returning('*');
    ids[n] = e.id;
  }
});

after(async () => { server.close(); await db.destroy(); });

/* ------------------------------ Der Grundtakt ----------------------------- */

test('Der Standard sind acht Wochen, nicht zwei', () => {
  assert.strictEqual(v.STANDARD_TAGE, 56);
  assert.deepStrictEqual(v.WAHL_TAGE, [28, 56, 84]);
});

test('Wer nichts gewählt hat, bekommt den Standard', () => {
  assert.strictEqual(v.rhythmusVon(null), 56);
  assert.strictEqual(v.rhythmusVon({}), 56);
  assert.strictEqual(v.rhythmusVon({ rhythmus_tage: null }), 56);
});

test('Eine krumme Zahl fällt auf den Standard zurück, statt zu schweigen', () => {
  // Ein Altbestand oder ein Fremdimport darf nicht dazu führen, dass jemand
  // nie wieder gefragt wird.
  assert.strictEqual(v.rhythmusVon({ rhythmus_tage: 365 }), 56);
  assert.strictEqual(v.rhythmusVon({ rhythmus_tage: 0 }), 56);
});

test('Nach drei Wochen wird niemand mehr gefragt', () => {
  const avail = { status: 'sofort', confirmed_at: vorTagen(21) };
  assert.strictEqual(v.nachfrageFaellig(avail), false,
    'genau der Fall, über den Gregor sich beschwert hat');
  assert.strictEqual(v.angabeGiltNoch(avail), true, 'und abgewertet wird er auch nicht');
});

test('Nach neun Wochen schon', () => {
  assert.strictEqual(v.nachfrageFaellig({ status: 'sofort', confirmed_at: vorTagen(63) }), true);
});

test('Wer vier Wochen will, wird nach vier Wochen gefragt', () => {
  const avail = { status: 'sofort', confirmed_at: vorTagen(30) };
  assert.strictEqual(v.nachfrageFaellig(avail, new Date(), { rhythmus_tage: 28 }), true);
  assert.strictEqual(v.nachfrageFaellig(avail, new Date(), { rhythmus_tage: 84 }), false);
});

test('Ausgebucht bekommt mehr Luft als verfügbar', () => {
  const takt = v.fristen(56);
  assert.strictEqual(takt.ausgebucht, 84);
  assert.ok(takt.ausgebucht > takt.sofort,
    'wer im Mandat steckt, weiß selbst am besten, dass er nicht frei ist');
});

test('Der Deckel bremst, hebelt aber die Wahl nicht aus', () => {
  assert.strictEqual(v.fristen(28).deckel, 90, 'bei kurzem Takt der alte Wert');
  assert.strictEqual(v.fristen(84).deckel, 168, 'bei langem Takt nicht darunter');
});

test('Die Datumsregel aus v1.33.0 bleibt, wie sie war', () => {
  // Wer "verfügbar ab in 60 Tagen" sagt, wird eine Woche vorher gefragt und
  // nicht nach acht Wochen. Das war der Sinn der alten Regel.
  const ab = new Date(Date.now() + 60 * TAG).toISOString().slice(0, 10);
  const ziel = v.naechsteNachfrage({ status: 'ab_datum', confirmed_at: new Date(), ab_datum: ab });
  const tage = Math.round((ziel.getTime() - Date.now()) / TAG);
  assert.ok(tage >= 52 && tage <= 54, `eine Woche vor dem Datum, war ${tage}`);
});

test('Ein nahes Datum wird nicht vom Grundtakt überholt', () => {
  /*
   * Der Fehler, den dieser Test gefunden hat, war meiner — eingebaut beim
   * Anheben des Grundtakts.
   *
   * Die alte Regel nahm den späteren von Vorlauf und Frist. Bei 14 Tagen
   * Frist war das harmlos. Bei 56 Tagen kippt es: Wer "verfügbar ab in 30
   * Tagen" meldet, wäre erst nach 56 Tagen gefragt worden — also 26 Tage,
   * nachdem seine Angabe fällig wurde. Genau die Sorte Fehler, die man im
   * Betrieb erst bemerkt, wenn ein Kunde nach jemandem fragt, der längst
   * wieder frei ist.
   */
  const ab = new Date(Date.now() + 30 * TAG).toISOString().slice(0, 10);
  const ziel = v.naechsteNachfrage({ status: 'ab_datum', confirmed_at: new Date(), ab_datum: ab });
  const tage = Math.round((ziel.getTime() - Date.now()) / TAG);
  assert.ok(tage >= 22 && tage <= 24, `eine Woche vor dem Datum, war ${tage}`);
});

test('Aber auch nicht gleich am Tag nach der Meldung', () => {
  // Wer heute "ab übermorgen" sagt, wird nicht morgen gefragt.
  const ab = new Date(Date.now() + 2 * TAG).toISOString().slice(0, 10);
  const ziel = v.naechsteNachfrage({ status: 'ab_datum', confirmed_at: new Date(), ab_datum: ab });
  const tage = Math.round((ziel.getTime() - Date.now()) / TAG);
  assert.strictEqual(tage, v.MINDESTRUHE_TAGE);
});

test('Ein Datum in der Vergangenheit macht die Angabe fällig', () => {
  // Die Aussage ist eingelöst und beantwortet die Gegenwart nicht mehr.
  const ab = new Date(Date.now() - 90 * TAG).toISOString().slice(0, 10);
  assert.strictEqual(
    v.nachfrageFaellig({ status: 'ab_datum', confirmed_at: vorTagen(80), ab_datum: ab }),
    true,
  );
});

/* --------------------- Umstellen ohne sich anzumelden --------------------- */

test('Der Bestätigungslink nennt den Takt', async () => {
  await db('availabilities').insert({
    tenant_id: tenantId, expert_id: ids.Takt153Eins, status: 'sofort',
    confirmed_at: vorTagen(20), source: 'self',
  });
  const token = signPurposeToken(ids.Takt153Eins, 'confirm-availability', '7d');
  const d = await (await get(`/api/availability/context?token=${encodeURIComponent(token)}`)).json();

  assert.strictEqual(d.rhythmus.tage, 56);
  assert.strictEqual(d.rhythmus.selbst_gesetzt, false);
  assert.deepStrictEqual(d.rhythmus.wahl, [28, 56, 84]);
});

test('Umstellen geht ohne Anmeldung, über denselben Link', async () => {
  const token = signPurposeToken(ids.Takt153Eins, 'confirm-availability', '7d');
  const res = await post('/api/availability/rhythmus', { token, tage: 84 });
  assert.strictEqual(res.status, 200);
  assert.match((await res.json()).message, /alle 12 Wochen/);

  const e = await db('experts').where({ id: ids.Takt153Eins }).first();
  assert.strictEqual(e.rhythmus_tage, 84);
  assert.strictEqual(e.rhythmus_quelle, 'experte', 'er wollte es, nicht du');
  assert.ok(e.rhythmus_gesetzt_am);
});

test('Danach wird er wirklich seltener gefragt', async () => {
  const e = await db('experts').where({ id: ids.Takt153Eins }).first();
  const avail = await db('availabilities').where({ expert_id: e.id }).orderBy('id', 'desc').first();
  assert.strictEqual(v.nachfrageFaellig(avail, new Date(), e), false);
  // Und bei 20 Tagen Abstand wäre er mit dem alten Wert längst dran gewesen.
  assert.strictEqual(v.nachfrageFaellig(avail, new Date(), { rhythmus_tage: 28 }), false);
});

test('Die Umstellung ist keine Pause', async () => {
  // Wer heute umstellt, hat nicht ab heute Ruhe, sondern ab seiner letzten
  // Bestätigung. Sonst wäre das Umstellen ein Weg, nie wieder gefragt zu
  // werden, und Verfügbarkeitsdaten wären nichts mehr wert.
  const e = await db('experts').where({ id: ids.Takt153Eins }).first();
  const alt = { status: 'sofort', confirmed_at: vorTagen(100) };
  assert.strictEqual(v.nachfrageFaellig(alt, new Date(), e), true,
    'hundert Tage alt, auch bei zwölf Wochen fällig');
});

test('Ein krummer Wert wird abgewiesen, nicht stillschweigend geschluckt', async () => {
  const token = signPurposeToken(ids.Takt153Eins, 'confirm-availability', '7d');
  const res = await post('/api/availability/rhythmus', { token, tage: 365 });
  assert.strictEqual(res.status, 400);
  assert.match((await res.json()).error, /angebotenen Abstände/);
});

test('Ohne gültigen Link geht gar nichts', async () => {
  const res = await post('/api/availability/rhythmus', { token: 'quatsch', tage: 28 });
  assert.strictEqual(res.status, 400);
});

test('Die Umstellung steht im Protokoll', async () => {
  const spur = await db('audit_log').where({ action: 'verfuegbarkeit.rhythmus' }).orderBy('id', 'desc').first();
  assert.ok(spur, 'sonst weiß in einem halben Jahr niemand mehr, warum');
  const wert = typeof spur.new_value_json === 'string'
    ? JSON.parse(spur.new_value_json) : spur.new_value_json;
  assert.strictEqual(wert.quelle, 'experte');
  assert.strictEqual(wert.tage, 84);
});

/* ------------------------- Du kannst es auch setzen ----------------------- */

test('Du kannst den Takt in der Expertenakte setzen', async () => {
  const res = await put(`/api/experts/${ids.Takt153Zwei}`, { rhythmus_tage: 28 }, { cookie: adminCookie });
  assert.strictEqual(res.status, 200);

  const e = await db('experts').where({ id: ids.Takt153Zwei }).first();
  assert.strictEqual(e.rhythmus_tage, 28);
  assert.strictEqual(e.rhythmus_quelle, 'admin', 'unterscheidbar von seiner eigenen Wahl');
});

test('Und ihn wieder auf den Standard zurücknehmen', async () => {
  await put(`/api/experts/${ids.Takt153Zwei}`, { rhythmus_tage: null }, { cookie: adminCookie });
  const e = await db('experts').where({ id: ids.Takt153Zwei }).first();
  assert.strictEqual(e.rhythmus_tage, null);
  assert.strictEqual(e.rhythmus_quelle, null, 'keine Leiche aus der alten Einstellung');
  assert.strictEqual(v.rhythmusVon(e), 56);
});

/* ------------------------------ Die Erinnerung ---------------------------- */

test('Die Mail sagt selbst, wie oft sie kommt und wie man das ändert', () => {
  const { availabilityReminderMail } = require('../providers/mail/templates');
  const m = availabilityReminderMail('tok', 'Gregor', 84);
  assert.match(m.html, /alle 12 Wochen/);
  assert.match(m.html, /4, 8 oder 12 Wochen/);
  assert.match(m.text, /alle 12 Wochen/);
});

/* ------------------------------ Die Bewertung ----------------------------- */

test('Der Frische-Score wertet nicht ab, solange wir nicht fragen', () => {
  const { freshness } = require('../utils/freshness');
  const avail = { status: 'sofort', confirmed_at: vorTagen(40) };
  const f = freshness({ availabilityConfirmedAt: avail.confirmed_at, availability: avail });
  assert.strictEqual(f.nichtBestaetigt, false,
    'sonst verschwindet jemand aus der Suche, dessen Angabe völlig in Ordnung ist');
});

test('Auch ohne Datensatz folgt die Bewertung dem Grundtakt', () => {
  const { freshness } = require('../utils/freshness');
  // Der alte Weg mit nur einem Datum stand auf 21 Tagen, als die Erinnerung
  // alle 14 Tage lief. Beides auseinanderlaufen zu lassen hieße, jemanden
  // abzuwerten, den wir aus gutem Grund noch gar nicht gefragt haben.
  assert.strictEqual(freshness({ availabilityConfirmedAt: vorTagen(30) }).nichtBestaetigt, false);
  assert.strictEqual(freshness({ availabilityConfirmedAt: vorTagen(120) }).nichtBestaetigt, true);
});
