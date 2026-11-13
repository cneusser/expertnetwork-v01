/**
 * v1.52.0 — Niemand erfährt seine Absage aus einer Tabelle.
 *
 * Patrick Scheerer schrieb: "im System steht mittlerweile eine Absage, was
 * sehr schade wäre." Der Stand war gesetzt, die Nachricht war nicht
 * geschrieben, und er las sie in seiner Projektliste. Die beiden
 * wichtigsten Zusicherungen hier:
 *
 *   - Ein Statuswechsel auf abgelehnt schickt NICHTS von allein. Du
 *     entscheidest, ob und was.
 *   - Solange die Absage nicht raus ist, sieht der Kandidat sie auch nicht.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { db } = require('../db/knex');
const { seed } = require('../db/seed');
const { app } = require('../index');

let server; let baseUrl; let adminCookie; let tenantId; let projektId;
const ids = {}; const apps = {};

const post = (p, body, h = {}) =>
  fetch(baseUrl + p, { method: 'POST', headers: { 'Content-Type': 'application/json', ...h }, body: JSON.stringify(body || {}) });
const put = (p, body, h = {}) =>
  fetch(baseUrl + p, { method: 'PUT', headers: { 'Content-Type': 'application/json', ...h }, body: JSON.stringify(body || {}) });
const get = (p, h = {}) => fetch(baseUrl + p, { headers: h });

/**
 * Was an einen Kandidaten hinausgegangen ist.
 *
 * Gegen den Postausgang in der Datenbank geprüft, nicht gegen den Stub im
 * Speicher: Was dort steht, ist dasselbe, was im Betrieb wirklich
 * verschickt wurde.
 */
const postausgang = (mail = null) => {
  const q = db('mail_outbox').orderBy('id', 'asc');
  return mail ? q.where({ to_email: mail }) : q;
};
const anzahl = async (mail = null) => (await postausgang(mail)).length;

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

  // Wiederholfest aufräumen: erst die Kinder, dann die Eltern.
  const alte = await db('projects').where({ tenant_id: tenantId }).andWhere('name', 'like', '%v152%').select('id');
  if (alte.length) {
    const pIds = alte.map((p) => p.id);
    const vIds = (await db('vorlagen').whereIn('project_id', pIds).select('id')).map((x) => x.id);
    if (vIds.length) await db('vorlage_positionen').whereIn('vorlage_id', vIds).del();
    await db('vorlagen').whereIn('project_id', pIds).del();
    await db('applications').whereIn('project_id', pIds).del();
    await db('projects').whereIn('id', pIds).del();
  }
  const alteE = (await db('experts').where({ tenant_id: tenantId })
    .andWhere('nachname', 'like', 'Absage152%').select('id')).map((x) => x.id);
  if (alteE.length) {
    await db('applications').whereIn('expert_id', alteE).del();
    await db('users').whereIn('id',
      (await db('experts').whereIn('id', alteE).whereNotNull('user_id').pluck('user_id'))).del();
    await db('experts').whereIn('id', alteE).del();
  }

  const [projekt] = await db('projects').insert({
    tenant_id: tenantId, name: 'Interim CRO v152', status: 'offen',
  }).returning('*');
  projektId = projekt.id;

  for (const [schluessel, nachname, mail] of [
    ['mit', 'Absage152Mit', 'mit@absage152.invalid'],
    ['ohne', 'Absage152Ohne', null],
    ['dritt', 'Absage152Dritt', 'dritt@absage152.invalid'],
  ]) {
    const [e] = await db('experts').insert({
      tenant_id: tenantId, vorname: 'Kandidat', nachname, status: 'freigegeben',
      email: mail, berufsbezeichnung: 'Interim CRO',
    }).returning('*');
    ids[schluessel] = e.id;
    const [a] = await db('applications').insert({
      tenant_id: tenantId, project_id: projekt.id, expert_id: e.id, status: 'vorgelegt',
    }).returning('*');
    apps[schluessel] = a.id;
  }
});

after(async () => { server.close(); await db.destroy(); });

/* ----------------------- Der Wechsel auf abgelehnt ------------------------ */

test('Ein Statuswechsel auf abgelehnt schickt von allein nichts', async () => {
  const vorher = await anzahl();
  const res = await post(`/api/projects/funnel/${apps.mit}`, { status: 'abgelehnt' }, { cookie: adminCookie });
  assert.strictEqual(res.status, 200);

  assert.strictEqual(await anzahl(), vorher,
    'zwischen Entscheidung und Nachricht liegt dein Klick');
  const a = await db('applications').where({ id: apps.mit }).first();
  assert.strictEqual(a.absage_verschickt_am, null);
});

test('…sagt aber, dass eine Absage fällig ist, und liefert den Text mit', async () => {
  // Zurücksetzen und noch einmal, damit wir die Antwort auf den Wechsel sehen.
  await db('applications').where({ id: apps.dritt }).update({ status: 'vorgelegt' });
  const d = await (await post(`/api/projects/funnel/${apps.dritt}`,
    { status: 'abgelehnt' }, { cookie: adminCookie })).json();

  assert.ok(d.absage_faellig, 'sonst merkt es niemand');
  assert.match(d.absage_faellig.person, /Absage152Dritt/);
  assert.strictEqual(d.absage_faellig.hat_mail, true);
  assert.ok(d.absage_faellig.text.length > 40, 'der Text steht da, bevor du klickst');
  assert.ok(d.absage_faellig.betreff.includes('Interim CRO v152'));
});

test('Wer schon abgelehnt war, löst keine zweite Frage aus', async () => {
  const d = await (await post(`/api/projects/funnel/${apps.dritt}`,
    { status: 'abgelehnt' }, { cookie: adminCookie })).json();
  assert.strictEqual(d.absage_faellig, null);
});

test('Ein anderer Status fragt gar nicht', async () => {
  const d = await (await post(`/api/projects/funnel/${apps.ohne}`,
    { status: 'im_gespraech' }, { cookie: adminCookie })).json();
  assert.strictEqual(d.absage_faellig, null);
});

/* -------------------- Was der Kandidat davon sieht ------------------------ */

test('Der Kandidat sieht die Absage nicht, bevor sie geschrieben ist', async () => {
  // Ein Konto für den Kandidaten, damit er seine eigene Liste abrufen kann.
  const bcrypt = require('bcryptjs');
  const [u] = await db('users').insert({
    tenant_id: tenantId, email: 'mit@absage152.invalid', role: 'expert',
    password_hash: await bcrypt.hash('Geheim-152-geheim', 10),
    is_approved: true, email_verified_at: new Date(),
  }).returning('*');
  await db('experts').where({ id: ids.mit }).update({ user_id: u.id });

  const cookie = (await post('/api/auth/login',
    { email: 'mit@absage152.invalid', password: 'Geheim-152-geheim' })).headers.get('set-cookie');
  const d = await (await get('/api/projects/meine-bewerbungen', { cookie })).json();
  const eintrag = d.bewerbungen.find((b) => b.name === 'Interim CRO v152');

  assert.strictEqual(eintrag.status, 'in_pruefung',
    'genau der Fall Scheerer: der Stand steht, die Nachricht fehlt');
  assert.ok(!JSON.stringify(d).includes('abgelehnt'), 'auch nicht an anderer Stelle');
});

/* ---------------------------- Die Absage ---------------------------------- */

test('Die Absage geht erst auf deinen Klick raus', async () => {
  const vorher = await anzahl();
  const res = await post(`/api/projects/funnel/${apps.mit}/absage`, {}, { cookie: adminCookie });
  assert.strictEqual(res.status, 200);
  assert.match((await res.json()).message, /Absage an Kandidat Absage152Mit verschickt/);

  assert.strictEqual(await anzahl(), vorher + 1);
  assert.strictEqual((await postausgang()).at(-1).to_email, 'mit@absage152.invalid');

  const a = await db('applications').where({ id: apps.mit }).first();
  assert.ok(a.absage_verschickt_am);

  const spur = await db('audit_log').where({ action: 'kandidat.abgesagt' }).orderBy('id', 'desc').first();
  assert.ok(spur, 'eine Absage ist ein Vorgang und steht im Protokoll');
});

test('Danach sieht der Kandidat seine Absage', async () => {
  const cookie = (await post('/api/auth/login',
    { email: 'mit@absage152.invalid', password: 'Geheim-152-geheim' })).headers.get('set-cookie');
  const d = await (await get('/api/projects/meine-bewerbungen', { cookie })).json();
  const eintrag = d.bewerbungen.find((b) => b.name === 'Interim CRO v152');
  assert.strictEqual(eintrag.status, 'abgelehnt', 'jetzt darf es dastehen');
});

test('Die Ergänzung steht im Text und in der Akte', async () => {
  const res = await post(`/api/projects/funnel/${apps.dritt}/absage`,
    { zusatz: 'Der Kunde wollte mehr Maschinenbau-Erfahrung.' }, { cookie: adminCookie });
  assert.strictEqual(res.status, 200);

  const mail = (await postausgang('dritt@absage152.invalid')).at(-1);
  assert.ok(mail.body_html.includes('Der Kunde wollte mehr Maschinenbau-Erfahrung.'));

  const a = await db('applications').where({ id: apps.dritt }).first();
  assert.strictEqual(a.absage_zusatz, 'Der Kunde wollte mehr Maschinenbau-Erfahrung.');
});

test('Der Standardtext behauptet keinen Grund, den niemand genannt hat', async () => {
  const mail = (await postausgang('mit@absage152.invalid')).at(-1);
  // Diese Absage ging ohne Zusatz raus. Sie darf nicht erfinden, woran es lag.
  assert.ok(!mail.body_html.includes('für jemand anderen entschieden'),
    'aus der Pipeline weiß niemand, ob der Kunde überhaupt entschieden hat');
  assert.match(mail.body_html, /nicht geklappt/);
});

test('Zweimal absagen geht nicht', async () => {
  const res = await post(`/api/projects/funnel/${apps.mit}/absage`, {}, { cookie: adminCookie });
  assert.strictEqual(res.status, 409);
});

test('Ohne Mailadresse wird das gesagt, nicht geraten', async () => {
  await post(`/api/projects/funnel/${apps.ohne}`, { status: 'abgelehnt' }, { cookie: adminCookie });
  const res = await post(`/api/projects/funnel/${apps.ohne}/absage`, {}, { cookie: adminCookie });
  assert.strictEqual(res.status, 400);
  assert.match((await res.json()).error, /persönlich absagen/);
});

test('Ohne Absagestand keine Absage', async () => {
  const [e] = await db('experts').insert({
    tenant_id: tenantId, vorname: 'Kandidat', nachname: 'Absage152Vier',
    status: 'freigegeben', email: 'vier@absage152.invalid',
  }).returning('*');
  const [a] = await db('applications').insert({
    tenant_id: tenantId, project_id: projektId, expert_id: e.id, status: 'im_gespraech',
  }).returning('*');

  const res = await post(`/api/projects/funnel/${a.id}/absage`, {}, { cookie: adminCookie });
  assert.strictEqual(res.status, 400);
  assert.match((await res.json()).error, /nicht auf abgelehnt/);
});

test('Selbst erledigt heißt erledigt, ohne Mail', async () => {
  const vorher = await anzahl();
  const res = await post(`/api/projects/funnel/${apps.ohne}/absage-selbst`, {}, { cookie: adminCookie });
  assert.strictEqual(res.status, 200);
  assert.strictEqual(await anzahl(), vorher, 'keine Mail');

  const a = await db('applications').where({ id: apps.ohne }).first();
  assert.ok(a.absage_verschickt_am, 'aber von der Liste runter');
});

/* ---------------------------- Die Übersicht ------------------------------- */

test('Die Liste der offenen Absagen führt nur, was wirklich offen ist', async () => {
  const d = await (await get('/api/projects/absagen/offen', { cookie: adminCookie })).json();
  const meine = d.absagen.filter((a) => a.projekt_name === 'Interim CRO v152');
  assert.strictEqual(meine.length, 0, 'alle drei sind erledigt oder verschickt');
});

test('Eine frische Absage steht sofort auf der Liste', async () => {
  const e = await db('experts').where({ nachname: 'Absage152Vier' }).first();
  const a = await db('applications').where({ expert_id: e.id }).first();
  await post(`/api/projects/funnel/${a.id}`, { status: 'abgelehnt' }, { cookie: adminCookie });

  const d = await (await get('/api/projects/absagen/offen', { cookie: adminCookie })).json();
  const eintrag = d.absagen.find((x) => x.id === a.id);
  assert.ok(eintrag, 'sonst bleibt sie liegen');
  assert.strictEqual(eintrag.hat_mail, true);
  assert.strictEqual(eintrag.wartet_tage, 0);
});

test('Absagen sind Verwaltungssache', async () => {
  assert.strictEqual((await get('/api/projects/absagen/offen')).status, 401);
  assert.strictEqual((await post(`/api/projects/funnel/${apps.mit}/absage`, {})).status, 401);
});

test('Der andere Weg zum Statuswechsel fragt genauso nach', async () => {
  // In der Projektakte läuft der Wechsel über PUT, im Funnel-Board über
  // POST. Es darf nicht vom Klickweg abhängen, ob der Kandidat etwas hört.
  const [e] = await db('experts').insert({
    tenant_id: tenantId, vorname: 'Kandidat', nachname: 'Absage152Fuenf',
    status: 'freigegeben', email: 'fuenf@absage152.invalid',
  }).returning('*');
  const [a] = await db('applications').insert({
    tenant_id: tenantId, project_id: projektId, expert_id: e.id, status: 'im_gespraech',
  }).returning('*');

  const d = await (await put(`/api/projects/${projektId}/applications/${a.id}`,
    { status: 'abgelehnt' }, { cookie: adminCookie })).json();
  assert.ok(d.absage_faellig);
  assert.match(d.absage_faellig.person, /Absage152Fuenf/);
});
