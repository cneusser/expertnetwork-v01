/**
 * v1.57.0 — Projektreferenzen als eigene Gattung.
 *
 * Zwei Dinge sind hier wichtiger als der Rest:
 *
 *   1. Es wird vorgeschlagen, nicht verschoben. Eine Automatik, die
 *      vierzig Karrierestationen umsortiert und bei dreien danebenliegt,
 *      kostet mehr Zeit als sie spart.
 *   2. Der Klarname des damaligen Auftraggebers geht nicht nach außen.
 *      Eine Referenz landet im Profilvorschlag beim Kunden, und der
 *      damalige Auftraggeber hat dem nie zugestimmt.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { db } = require('../db/knex');
const { seed } = require('../db/seed');
const { app } = require('../index');
const refs = require('../utils/projektreferenzen');

let server; let baseUrl; let adminCookie; let tenantId; let expertId; let cookie;
const steps = {};

const post = (p, body, h = {}) =>
  fetch(baseUrl + p, { method: 'POST', headers: { 'Content-Type': 'application/json', ...h }, body: JSON.stringify(body || {}) });
const put = (p, body, h = {}) =>
  fetch(baseUrl + p, { method: 'PUT', headers: { 'Content-Type': 'application/json', ...h }, body: JSON.stringify(body || {}) });
const del = (p, h = {}) => fetch(baseUrl + p, { method: 'DELETE', headers: h });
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

  // Wiederholfest aufräumen.
  const alte = await db('experts').where({ tenant_id: tenantId })
    .andWhere('nachname', 'like', 'Ref157%').select('id', 'user_id');
  if (alte.length) {
    const ids = alte.map((x) => x.id);
    await db('projektreferenzen').whereIn('expert_id', ids).del();
    await db('career_steps').whereIn('expert_id', ids).del();
    await db('experts').whereIn('id', ids).del();
    await db('users').whereIn('id', alte.map((x) => x.user_id).filter(Boolean)).del();
  }

  const bcrypt = require('bcryptjs');
  const [u] = await db('users').insert({
    tenant_id: tenantId, email: 'ref157@ref.invalid', role: 'expert',
    password_hash: await bcrypt.hash('Referenz-157-Referenz', 10),
    is_approved: true, email_verified_at: new Date(),
  }).returning('*');
  const [e] = await db('experts').insert({
    tenant_id: tenantId, vorname: 'Christian', nachname: 'Ref157',
    status: 'freigegeben', email: u.email, user_id: u.id,
    berufsbezeichnung: 'Interim CRO',
  }).returning('*');
  expertId = e.id;

  // Eine Karriereliste wie im echten Leben: zwei Anstellungen, drei Mandate.
  for (const [schluessel, rolle, firma, zeitraum] of [
    ['sparkasse', 'Kunden- und Firmenkundenbetreuer', 'Sparkasse Erlangen', '2000 – 2002'],
    ['kpmg', 'Consultant', 'KPMG', '2002 – 2004'],
    ['riedel', 'Interims CFO', 'Riedel Glassworks', '2017 – 2017'],
    ['omnibus', 'CRO', 'Omnibusverkehr Franken GmbH', '2017 – 2018'],
    ['bahn', 'Projektmanager Strategy', 'Deutsche Bahn AG', '2019 – 2020'],
    ['praktikum', 'Praktikant Interim Management', 'Irgendwo GmbH', '1999'],
  ]) {
    const [s] = await db('career_steps').insert({
      tenant_id: tenantId, expert_id: e.id, rolle, firma, zeitraum,
    }).returning('*');
    steps[schluessel] = s.id;
  }

  cookie = (await post('/api/auth/login',
    { email: 'ref157@ref.invalid', password: 'Referenz-157-Referenz' })).headers.get('set-cookie');
});

after(async () => { server.close(); await db.destroy(); });

/* --------------------------- Die Erkennung ------------------------------- */

test('Ein Mandat wird an der Rolle erkannt, nicht an der Firma', () => {
  assert.strictEqual(refs.wirktWieMandat({ rolle: 'Interims CFO', firma: 'Riedel' }).einstufung, 'mandat');
  assert.strictEqual(refs.wirktWieMandat({ rolle: 'CRO', firma: 'Omnibus GmbH' }).einstufung, 'mandat');
  // Die Firma heißt "Interim", die Tätigkeit war eine Anstellung.
  assert.strictEqual(refs.wirktWieMandat({ rolle: 'Buchhalter', firma: 'FATH Interim GmbH' }).einstufung, 'anstellung');
});

test('Eine Anstellung bleibt eine Anstellung', () => {
  assert.strictEqual(refs.wirktWieMandat({ rolle: 'Kunden- und Firmenkundenbetreuer', firma: 'Sparkasse' }).einstufung, 'anstellung');
  assert.strictEqual(refs.wirktWieMandat({ rolle: 'Projektmanager Strategy', firma: 'Deutsche Bahn' }).einstufung, 'anstellung');
});

test('Consultant bei einer Beratung wird nicht als Mandat behauptet', () => {
  /*
   * Der Fund aus dem Probelauf gegen eine echte Karriereliste. Die erste
   * Fassung hatte "Consultant bei KPMG" und "Senior Consultant bei
   * Weissman & Cie." als Mandate vorgeschlagen — beides Festanstellungen.
   * Beratungen beschäftigen Consultants fest; das Wort allein sagt nichts.
   */
  const kpmg = refs.wirktWieMandat({ rolle: 'Consultant', firma: 'KPMG' });
  assert.strictEqual(kpmg.einstufung, 'unklar', 'nicht behaupten, aber auch nicht verschweigen');
  assert.match(kpmg.grund, /Beratung/);

  const weissman = refs.wirktWieMandat({ rolle: 'Senior Consultant', firma: 'Weissman & Cie.' });
  assert.strictEqual(weissman.einstufung, 'unklar');
});

test('Geschäftsführer ist unklar, und das ist die ehrliche Antwort', () => {
  // Bei einer fremden Firma oft ein Interim-Mandat, bei der eigenen die
  // Selbständigkeit selbst. Das kann niemand von außen entscheiden.
  const r = refs.wirktWieMandat({ rolle: 'Geschäftsführer', firma: 'Küchen Quelle GmbH' });
  assert.strictEqual(r.einstufung, 'unklar');
  assert.match(r.grund, /beides/);
});

test('Ein Praktikum im Interim Management ist kein Mandat', () => {
  // Hier zieht das Gegenwort: "Praktik" schlägt "interim".
  const r = refs.wirktWieMandat({ rolle: 'Praktikant Interim Management', firma: 'Irgendwo GmbH' });
  assert.strictEqual(r.einstufung, 'anstellung');
  assert.match(r.grund, /Anstellung/);
});

test('Jede Einstufung nennt ihren Grund', () => {
  assert.match(refs.wirktWieMandat({ rolle: 'Interims CFO' }).grund, /interim/i,
    'wer eine Prüfliste abarbeitet, will wissen warum');
  assert.ok(refs.wirktWieMandat({ rolle: 'Berater', firma: 'Eigene GmbH' }).grund);
});

test('Zeiträume werden gelesen, was unlesbar ist, bleibt leer', () => {
  assert.deepStrictEqual(refs.zeitraumLesen('2017 – 2018'), { von: '2017-01-01', bis: '2018-12-31' });
  assert.deepStrictEqual(refs.zeitraumLesen('2020'), { von: '2020-01-01', bis: null });
  assert.deepStrictEqual(refs.zeitraumLesen('seit 2010'), { von: '2010-01-01', bis: null },
    'ohne zweites Jahr behaupten wir kein Ende');
  assert.deepStrictEqual(refs.zeitraumLesen('irgendwann'), { von: null, bis: null },
    'ein falsches Datum ist schlechter als keines, denn danach wird sortiert');
});

/* --------------------------- Die Prüfliste ------------------------------- */

test('Die Prüfliste trennt Eindeutiges von Unklarem', async () => {
  const d = await (await get('/api/experts/me/referenzen', { cookie })).json();
  const sicher = d.vorschlaege.sicher.map((v) => v.titel);
  const unklar = d.vorschlaege.unklar.map((v) => v.titel);

  assert.ok(sicher.includes('Interims CFO'));
  assert.ok(sicher.includes('CRO'));
  assert.ok(unklar.includes('Consultant'), 'KPMG-Consultant gehört in die zweite Liste');
  assert.ok(!sicher.includes('Consultant'), 'und ausdrücklich nicht in die erste');

  const alle = [...sicher, ...unklar];
  assert.ok(!alle.includes('Kunden- und Firmenkundenbetreuer'));
  assert.ok(!alle.includes('Praktikant Interim Management'));
  assert.strictEqual(d.referenzen.length, 0, 'vorgeschlagen, nicht verschoben');
});

test('Übernehmen verschiebt nichts, es legt an und markiert', async () => {
  const res = await post(`/api/experts/me/referenzen/uebernehmen/${steps.riedel}`, {}, { cookie });
  assert.strictEqual(res.status, 201);
  const { referenz } = await res.json();
  assert.strictEqual(referenz.titel, 'Interims CFO');
  assert.strictEqual(referenz.quelle, 'uebernommen');
  assert.strictEqual(new Date(referenz.von).getFullYear(), 2017);

  // Die Karrierestation steht noch da, nur markiert.
  const step = await db('career_steps').where({ id: steps.riedel }).first();
  assert.ok(step, 'nicht gelöscht');
  assert.ok(step.als_referenz_uebernommen_am);
});

test('Was übernommen ist, steht nicht mehr auf der Prüfliste', async () => {
  const d = await (await get('/api/experts/me/referenzen', { cookie })).json();
  const alle = [...d.vorschlaege.sicher, ...d.vorschlaege.unklar];
  assert.ok(!alle.some((v) => v.career_step_id === steps.riedel));
  assert.strictEqual(d.referenzen.length, 1);
});

test('Zweimal übernehmen geht nicht', async () => {
  const res = await post(`/api/experts/me/referenzen/uebernehmen/${steps.riedel}`, {}, { cookie });
  assert.strictEqual(res.status, 409);
});

test('Entfernen gibt den Eintrag an die Karriereliste zurück', async () => {
  const ref = await db('projektreferenzen').where({ aus_career_step: steps.riedel }).first();
  const res = await del(`/api/experts/me/referenzen/${ref.id}`, { cookie });
  assert.strictEqual(res.status, 200);
  assert.strictEqual((await res.json()).zurueck_in_karriere, true);

  const step = await db('career_steps').where({ id: steps.riedel }).first();
  assert.strictEqual(step.als_referenz_uebernommen_am, null,
    'sonst verschwindet der Eintrag aus beiden Listen');
});

/* ------------------------- Eigene Referenzen ----------------------------- */

test('Eine Referenz lässt sich frei anlegen', async () => {
  const res = await post('/api/experts/me/referenzen', {
    titel: 'Carve-out von 64 Gesellschaften',
    rolle: 'Programmleitung',
    branche: 'Medien und Unterhaltung',
    auftraggeber_typ: 'Medienkonzern, 2000 MA',
    auftraggeber: 'Geheim AG',
    von: '2025-11-01', bis: '2026-04-30',
    ergebnis: '64 Gesellschaften entflochten, Zeitplan gehalten.',
  }, { cookie });
  assert.strictEqual(res.status, 201);
  assert.strictEqual((await res.json()).referenz.status, 'offen');
});

test('Ein Ende vor dem Anfang wird abgewiesen', async () => {
  const res = await post('/api/experts/me/referenzen', {
    titel: 'Zeitreise', von: '2026-01-01', bis: '2025-01-01',
  }, { cookie });
  assert.strictEqual(res.status, 400);
  assert.match((await res.json()).error, /vor dem Anfang/);
});

test('Die jüngste Referenz steht oben', async () => {
  await post('/api/experts/me/referenzen', {
    titel: 'Altes Projekt', von: '2015-01-01', bis: '2015-12-31',
  }, { cookie });
  const d = await (await get('/api/experts/me/referenzen', { cookie })).json();
  assert.match(d.referenzen[0].titel, /Carve-out/);
});

test('Ändern geht, solange die Angaben stimmig bleiben', async () => {
  const liste = await refs.liste(db, expertId);
  const r = liste.find((x) => x.titel.startsWith('Carve-out'));
  assert.strictEqual((await put(`/api/experts/me/referenzen/${r.id}`,
    { branche: 'Medien' }, { cookie })).status, 200);
  assert.strictEqual((await put(`/api/experts/me/referenzen/${r.id}`,
    { bis: '2020-01-01' }, { cookie })).status, 400, 'Ende vor Anfang');
});

/* ----------------- Was beim Kunden ankommt, und was nicht ---------------- */

test('Der Klarname des Auftraggebers geht nicht nach außen', async () => {
  const liste = await refs.liste(db, expertId);
  const fuer = refs.fuerKunden(liste);
  const text = JSON.stringify(fuer);

  assert.ok(!text.includes('Geheim AG'), 'der damalige Auftraggeber hat dem nie zugestimmt');
  assert.ok(text.includes('Medienkonzern, 2000 MA'), 'die anonyme Beschreibung schon');
  assert.ok(!text.includes('volumen'), 'auch kein Volumen in Euro');
});

test('Der Zeitraum wird so geschrieben, wie ein Mensch ihn schreibt', () => {
  assert.strictEqual(refs.jahresSpanne({ von: '2024-01-01', bis: '2025-06-30' }), '2024 bis 2025');
  assert.strictEqual(refs.jahresSpanne({ von: '2023-01-01', bis: '2023-12-31' }), '2023');
  assert.strictEqual(refs.jahresSpanne({ von: '2025-01-01', bis: null }), 'seit 2025');
  assert.strictEqual(refs.jahresSpanne({ von: null, bis: null }), null);
});

test('Branchenjahre lassen sich aus den Referenzen rechnen', () => {
  const jahre = refs.jahreInBranche([
    { branche: 'Industrie', von: '2020-01-01', bis: '2022-01-01' },
    { branche: 'Industrie', von: '2023-01-01', bis: '2024-01-01' },
    { branche: 'Handel', von: '2019-01-01', bis: '2021-01-01' },
  ], 'Industrie');
  assert.strictEqual(jahre, 3, 'genau das, was eine Skala mit Ankern braucht');
});

/* ----------------------------- Die Rechte -------------------------------- */

test('Niemand sieht fremde Referenzen über den eigenen Weg', async () => {
  assert.strictEqual((await get('/api/experts/me/referenzen')).status, 401);
  assert.strictEqual((await post('/api/experts/me/referenzen', { titel: 'x' })).status, 401);
});

test('Die Verwaltung kommt an die Akte, der Experte nur an seine', async () => {
  const d = await (await get(`/api/experts/${expertId}/referenzen`, { cookie: adminCookie })).json();
  assert.ok(d.referenzen.length >= 2);
  // Ein Experte ohne Adminrolle darf den Admin-Weg nicht gehen.
  assert.strictEqual((await get(`/api/experts/${expertId}/referenzen`, { cookie })).status, 403);
});

test('Die Expertenakte liefert Referenzen und Prüfliste mit', async () => {
  const d = await (await get(`/api/experts/${expertId}`, { cookie: adminCookie })).json();
  assert.ok(Array.isArray(d.projektreferenzen));
  assert.ok(Array.isArray(d.referenz_vorschlaege.sicher));
  assert.ok(Array.isArray(d.referenz_vorschlaege.unklar));
  assert.ok(d.projektreferenzen.length >= 2);
});

test('Das Kurzprofil speist sich aus den Referenzen', async () => {
  const { quelle } = require('../utils/kurzprofil');
  const e = await db('experts').where({ id: expertId }).first();
  const q = await quelle(db, e);

  assert.match(q.text, /Projektreferenzen/);
  assert.match(q.text, /Carve-out/, 'die Mandate gehören in das, was den Kunden erreicht');
  assert.ok(q.referenzen.length >= 2);

  // Die Reihenfolge zählt: Referenzen vor Stationen. Wer seit zwanzig
  // Jahren selbständig ist, hat zwei Anstellungen und vierzig Mandate.
  assert.ok(q.text.indexOf('Projektreferenzen') < q.text.indexOf('Stationen'));
});

/* ------- v1.63.0: Wer durchgehend selbständig ist, hakt alles an -------- */

test('Mehrere Stationen auf einmal, auch die als Anstellung eingestuften', async () => {
  /*
   * Markus Drewes hat auf die Dezember-Rundmail geantwortet: Bei ihm sind
   * alle Stationen Mandate, die Prüfliste hatte drei erkannt, und für den
   * Rest gab es keinen Weg ausser Abtippen. Die Prüfliste schlägt vor,
   * sie entscheidet nicht — "Projektmanager Strategy, Deutsche Bahn"
   * steht hier bewusst mit drin, obwohl die Erkennung sie als Anstellung
   * führt.
   */
  const ziel = [steps.sparkasse, steps.bahn];
  const res = await post('/api/experts/me/referenzen/uebernehmen', { ids: ziel }, { cookie });
  assert.strictEqual(res.status, 201);
  const d = await res.json();
  assert.strictEqual(d.uebernommen, 2);
  assert.strictEqual(d.uebersprungen.length, 0);

  const liste = await refs.liste(db, expertId);
  for (const sid of ziel) {
    assert.ok(liste.some((r) => r.aus_career_step === sid), `Station ${sid} ist jetzt Referenz`);
  }
});

test('Eine zweite Übernahme derselben Station haelt die anderen nicht auf', async () => {
  // Wer zehn anhakt und beim dritten einen Fehler bekommt, will nicht
  // von vorn anfangen.
  const res = await post('/api/experts/me/referenzen/uebernehmen',
    { ids: [steps.sparkasse, steps.praktikum] }, { cookie });
  assert.strictEqual(res.status, 201);
  const d = await res.json();
  assert.strictEqual(d.uebernommen, 1, 'nur die noch offene');
  assert.strictEqual(d.uebersprungen[0].grund, 'schon_uebernommen');
});

test('Ohne Auswahl passiert nichts', async () => {
  assert.strictEqual((await post('/api/experts/me/referenzen/uebernehmen', { ids: [] }, { cookie })).status, 400);
  assert.strictEqual((await post('/api/experts/me/referenzen/uebernehmen', {}, { cookie })).status, 400);
});

test('Fremde Stationen bleiben fremd', async () => {
  /*
   * Die ID kommt aus dem Browser. Ohne Bindung an das eigene Profil
   * koennte jemand fremde Karrierestationen in sein Profil holen.
   */
  const [anderer] = await db('experts').insert({
    tenant_id: tenantId, vorname: 'Fremd', nachname: 'Ref157Fremd', status: 'freigegeben',
  }).returning('*');
  const [fremd] = await db('career_steps').insert({
    tenant_id: tenantId, expert_id: anderer.id, rolle: 'Fremd', firma: 'Fremd GmbH',
  }).returning('*');
  const res = await post('/api/experts/me/referenzen/uebernehmen', { ids: [fremd.id] }, { cookie });
  assert.strictEqual(res.status, 409, 'nichts uebernommen');
  const d = await res.json();
  assert.strictEqual(d.uebersprungen[0].grund, 'nicht_gefunden');
  await db('career_steps').where({ id: fremd.id }).del();
  await db('experts').where({ id: anderer.id }).del();
});

test('Die Anmeldung ist Pflicht', async () => {
  assert.strictEqual((await post('/api/experts/me/referenzen/uebernehmen', { ids: [1] })).status, 401);
});
