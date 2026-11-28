/**
 * v1.60.0 — Satz, Spesen und Termin stehen in der Anfrage.
 *
 * Der erste Teil dieser Datei prüft eine Fehlerklasse, die es wirklich
 * gegeben hat: In einem Tagessatzfeld stand ein Stundensatz, mal 1,2
 * gerechnet kamen 210 Euro am Tag für einen Geschäftsführer heraus, und
 * das stand so im Vorschlag an einen Kunden (v1.47.1).
 *
 * Der zweite Teil prüft, dass der Kandidat erfährt, was der Kunde zahlt —
 * aber nicht, was wir daran verdienen.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { db } = require('../db/knex');
const { seed } = require('../db/seed');
const { app } = require('../index');
const satz = require('../utils/satzrechnung');
const ka = require('../utils/kandidatenanfrage');

let server; let baseUrl; let adminCookie; let tenantId; let projektId;

const post = (p, body, h = {}) =>
  fetch(baseUrl + p, { method: 'POST', headers: { 'Content-Type': 'application/json', ...h }, body: JSON.stringify(body || {}) });
const put = (p, body, h = {}) =>
  fetch(baseUrl + p, { method: 'PUT', headers: { 'Content-Type': 'application/json', ...h }, body: JSON.stringify(body || {}) });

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

  await db('projects').where({ tenant_id: tenantId }).andWhere('name', 'like', '%v160%').del();
});

after(async () => { server.close(); await db.destroy(); });

/* ----------------- Die Fehlerklasse aus v1.47.1 ------------------------- */

test('Ein Stundensatz wird als Stundensatz gerechnet', () => {
  // 175 EUR die Stunde sind 1.400 am Tag. Genau diese Umrechnung fehlte,
  // und heraus kamen 210 EUR.
  assert.deepStrictEqual(satz.alsTagessatz(17500, 'stunde'), { cent: 140000, umgerechnet: true });
  assert.deepStrictEqual(satz.alsTagessatz(140000, 'tag'), { cent: 140000, umgerechnet: false });
});

test('Ein unmöglich niedriger Tagessatz wird angesprochen', () => {
  const w = satz.warnungen({ kundeCent: 17500, einheit: 'tag' });
  assert.strictEqual(w.length, 1);
  assert.match(w[0], /Stundensatz/, 'der Hinweis nennt die wahrscheinliche Ursache');
});

test('Ein unmöglich hoher auch', () => {
  assert.match(satz.warnungen({ kundeCent: 900000, einheit: 'tag' })[0], /ungewöhnlich viel/);
});

test('Ein plausibler Satz löst keine Warnung aus', () => {
  assert.deepStrictEqual(satz.warnungen({ kundeCent: 168000, einheit: 'tag', aufschlagProzent: 20 }), []);
});

test('Der Aufschlag wird richtig herum gerechnet', () => {
  /*
   * 1.680 bei 20 Prozent Aufschlag heißt 1.400 Einkauf, nicht 1.344.
   * Der Aufschlag kommt auf den Einkauf, er wird nicht vom Verkauf
   * abgezogen. Diese Verwechslung kostet bei jedem Mandat vierstellig.
   */
  assert.strictEqual(satz.einkaufAus(168000, 20), 140000);
  assert.strictEqual(satz.kundeAus(140000, 20), 168000);
  assert.notStrictEqual(satz.einkaufAus(168000, 20), 134400, 'das wäre der Abzug vom Verkauf');
});

test('Eine Marge, bei der nichts übrig bleibt, wird gemeldet', () => {
  assert.match(satz.warnungen({ kundeCent: 140000, einkaufCent: 140000 })[0], /bleibt nichts übrig/);
  assert.match(satz.warnungen({ kundeCent: 140000, einkaufCent: 135000 })[0], /Marge liegt bei/);
});

/* ------------------- Was der Kandidat erfährt --------------------------- */

test('Der Kandidat sieht den Kundensatz, nicht die Marge', () => {
  const f = satz.fuerKandidat({ kundeCent: 168000, spesenRegel: 'nach_aufwand' });
  assert.match(f.satz_text, /1\.680 EUR pro Tag/);
  assert.match(f.spesen, /nach Beleg/);
  assert.match(f.hinweis, /Betrag, den der Kunde zahlt/);

  const text = JSON.stringify(f);
  assert.ok(!/marge|aufschlag|einkauf|provision/i.test(text),
    'was wir verdienen, steht nicht in der Anfrage');
});

test('Ohne Satz und ohne Spesenregel steht nichts da', () => {
  assert.strictEqual(satz.fuerKandidat({ kundeCent: null }), null,
    'kein leerer Abschnitt, der nach vergessener Angabe aussieht');
});

test('Ein Stundensatz erscheint beim Kandidaten als Tagessatz', () => {
  const f = satz.fuerKandidat({ kundeCent: 17500, einheit: 'stunde' });
  assert.match(f.satz_text, /1\.400 EUR pro Tag/);
});

/* ---------------------- Das Interviewfenster ----------------------------- */

test('Die Kandidatensicht nennt das Fenster, wenn es eines gibt', () => {
  const mit = ka.kandidatenSicht({
    name: 'Interim CRO v160',
    interview_von: new Date('2026-12-03T13:30:00Z'),
    interview_bis: new Date('2026-12-03T15:00:00Z'),
    interview_hinweis: 'per Teams',
  });
  assert.ok(mit.interview);
  assert.strictEqual(mit.interview.hinweis, 'per Teams');

  const ohne = ka.kandidatenSicht({ name: 'Ohne Termin' });
  assert.strictEqual(ohne.interview, null, 'kein leeres Feld ohne Inhalt');
});

test('Die Kandidatensicht verrät weiter keinen Auftraggeber', () => {
  const sicht = ka.kandidatenSicht({
    name: 'Interim CRO v160',
    satz_kunde_cent: 168000,
    spesen_regel: 'nach_aufwand',
    beratungstage: 40,
    interview_von: new Date('2026-12-03T13:30:00Z'),
  });
  const text = JSON.stringify(sicht).toLowerCase();
  for (const verboten of ['kunde_id', 'vendor', 'empfaenger', 'firma']) {
    assert.ok(!text.includes(verboten), `"${verboten}" gehört hier nicht hin`);
  }
  // Die neuen Felder sind da.
  assert.strictEqual(sicht.beratungstage, 40);
  assert.ok(sicht.satz.satz_kunde_cent);
});

/* -------------------------- Über die Routen ----------------------------- */

test('Ein Projekt nimmt Satz, Spesen und Fenster auf', async () => {
  const res = await post('/api/projects', {
    name: 'Interim CRO v160',
    satz_kunde_cent: 168000,
    satz_einheit: 'tag',
    spesen_regel: 'nach_aufwand',
    beratungstage: 40,
    interview_von: '2026-12-03T13:30:00.000Z',
    interview_bis: '2026-12-03T15:00:00.000Z',
    interview_hinweis: 'Slots beim Kunden geblockt',
  }, { cookie: adminCookie });
  assert.strictEqual(res.status, 201);

  const d = await res.json();
  projektId = d.project.id;
  assert.strictEqual(d.project.satz_kunde_cent, '168000');
  assert.strictEqual(d.project.beratungstage, 40);
  assert.deepStrictEqual(d.warnungen, [], 'ein plausibler Satz warnt nicht');
});

test('Beim Anlegen wird gewarnt, nicht erst beim Vorlegen', async () => {
  const d = await (await post('/api/projects', {
    name: 'Falscher Satz v160', satz_kunde_cent: 17500, satz_einheit: 'tag',
  }, { cookie: adminCookie })).json();

  assert.strictEqual(d.warnungen.length, 1);
  assert.match(d.warnungen[0], /Stundensatz/,
    'zwei Schritte bevor es bei einem Kunden ankommt');
});

test('Auch beim Ändern', async () => {
  const d = await (await put(`/api/projects/${projektId}`,
    { satz_kunde_cent: 20000 }, { cookie: adminCookie })).json();
  assert.ok(d.warnungen.length > 0);
});

test('Die Einheit lässt sich umstellen, dann passt der Satz', async () => {
  const d = await (await put(`/api/projects/${projektId}`,
    { satz_kunde_cent: 17500, satz_einheit: 'stunde' }, { cookie: adminCookie })).json();
  assert.deepStrictEqual(d.warnungen, [], '175 die Stunde sind 1.400 am Tag');
});

test('Eine unbekannte Spesenregel wird abgewiesen', async () => {
  const res = await put(`/api/projects/${projektId}`,
    { spesen_regel: 'irgendwie' }, { cookie: adminCookie });
  assert.strictEqual(res.status, 400);
});
