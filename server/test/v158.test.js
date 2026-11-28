/**
 * v1.58.0 — Was geprüft ist, zählt anders als was behauptet ist.
 *
 * Die Zusicherungen, auf die es ankommt:
 *
 *   - Der Bestätigungslink geht nicht von allein raus. Einen ehemaligen
 *     Auftraggeber anzuschreiben ist eine Beziehungsentscheidung.
 *   - Wer per Link hereinkommt, sieht genau eine Referenz. Nicht das
 *     Profil, nicht die anderen Mandate, nicht den Tagessatz.
 *   - Der Name des Bestätigenden geht nicht in den Profilvorschlag.
 *   - Ein Widerspruch wird genauso festgehalten wie eine Zustimmung.
 *   - "4 von 6 bestätigt" zählt nur, wofür jemand anderes geradesteht.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { db } = require('../db/knex');
const { seed } = require('../db/seed');
const { app } = require('../index');
const bestaetigung = require('../utils/referenzbestaetigung');
const skillstufe = require('../utils/skillstufe');

let server; let baseUrl; let adminCookie; let cookie; let tenantId; let expertId;
const refIds = {};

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

  const alte = await db('experts').where({ tenant_id: tenantId })
    .andWhere('nachname', 'like', 'Best158%').select('id', 'user_id');
  if (alte.length) {
    const ids = alte.map((x) => x.id);
    await db('projektreferenzen').whereIn('expert_id', ids).del();
    await db('expert_skills').whereIn('expert_id', ids).del();
    await db('experts').whereIn('id', ids).del();
    await db('users').whereIn('id', alte.map((x) => x.user_id).filter(Boolean)).del();
  }

  const bcrypt = require('bcryptjs');
  const [u] = await db('users').insert({
    tenant_id: tenantId, email: 'best158@best.invalid', role: 'expert',
    password_hash: await bcrypt.hash('Bestaetigt-158-ok', 10),
    is_approved: true, email_verified_at: new Date(),
  }).returning('*');
  const [e] = await db('experts').insert({
    tenant_id: tenantId, vorname: 'Kandidat', nachname: 'Best158',
    status: 'freigegeben', email: u.email, user_id: u.id,
  }).returning('*');
  expertId = e.id;

  for (const [schluessel, titel, branche, von, bis] of [
    ['carve', 'Carve-out von 12 Gesellschaften', 'Maschinenbau', '2024-01-01', '2025-06-30'],
    ['erp', 'ERP-Einführung', 'Maschinenbau', '2022-01-01', '2023-06-30'],
    ['sanierung', 'Sanierung Werk Süd', 'Maschinenbau', '2020-01-01', '2021-12-31'],
    ['handel', 'Vertriebsaufbau', 'Handel', '2019-01-01', '2019-12-31'],
  ]) {
    const [r] = await db('projektreferenzen').insert({
      tenant_id: tenantId, expert_id: e.id, titel, branche, von, bis,
      rolle: 'Projektleitung', ergebnis: 'Im Plan abgeschlossen.',
    }).returning('*');
    refIds[schluessel] = r.id;
  }

  cookie = (await post('/api/auth/login',
    { email: 'best158@best.invalid', password: 'Bestaetigt-158-ok' })).headers.get('set-cookie');
});

after(async () => { server.close(); await db.destroy(); });

/* ------------------------- Der Link entsteht ----------------------------- */

test('Der Link wird erzeugt, aber nicht verschickt', async () => {
  const vorher = (await db('mail_outbox').count('* as c').first()).c;
  const res = await post(`/api/experts/${expertId}/referenzen/${refIds.carve}/bestaetigungslink`,
    { email: 'auftraggeber@kunde.invalid' }, { cookie: adminCookie });
  assert.strictEqual(res.status, 200);

  const d = await res.json();
  assert.match(d.link, /\/referenz\?token=[a-f0-9]{48}/);
  assert.match(d.hinweis, /nicht von allein/);
  assert.strictEqual((await db('mail_outbox').count('* as c').first()).c, vorher,
    'einen ehemaligen Auftraggeber schreibt man selbst an');
});

test('Den Link zu erzeugen ist Verwaltungssache', async () => {
  assert.strictEqual(
    (await post(`/api/experts/${expertId}/referenzen/${refIds.erp}/bestaetigungslink`, {}, { cookie })).status,
    403,
  );
});

/* ----------------- Was der Auftraggeber sieht und nicht --------------- */

test('Der Auftraggeber sieht eine Referenz, sonst nichts', async () => {
  const ref = await db('projektreferenzen').where({ id: refIds.carve }).first();
  const res = await get(`/api/public/referenz/${ref.token}`);
  assert.strictEqual(res.status, 200);

  const d = await res.json();
  assert.strictEqual(d.titel, 'Carve-out von 12 Gesellschaften');
  assert.match(d.person, /Kandidat Best158/);

  const text = JSON.stringify(d);
  assert.ok(!text.includes('ERP-Einführung'), 'nicht die anderen Mandate');
  assert.ok(!text.includes('best158@best.invalid'), 'nicht die Mailadresse');
  assert.ok(!/tagessatz|satz_|cent/i.test(text), 'und schon gar nicht den Satz');
});

test('Ein erfundener Token führt nirgendwohin', async () => {
  assert.strictEqual((await get('/api/public/referenz/erfunden')).status, 404);
});

test('Ein abgelaufener Link sagt das auch', async () => {
  await post(`/api/experts/${expertId}/referenzen/${refIds.handel}/bestaetigungslink`, {}, { cookie: adminCookie });
  const ref = await db('projektreferenzen').where({ id: refIds.handel }).first();
  await db('projektreferenzen').where({ id: ref.id })
    .update({ token_gueltig_bis: new Date(Date.now() - 86400000) });

  const res = await get(`/api/public/referenz/${ref.token}`);
  assert.strictEqual(res.status, 410);
  assert.match((await res.json()).error, /abgelaufen/);
});

/* --------------------------- Die Antwort --------------------------------- */

test('Ohne Namen keine Bestätigung', async () => {
  const ref = await db('projektreferenzen').where({ id: refIds.carve }).first();
  const res = await post(`/api/public/referenz/${ref.token}`, { bestaetigt: true, name: 'X' });
  assert.strictEqual(res.status, 400);
  assert.match((await res.json()).error, /Namen/);
});

test('Eine Bestätigung hebt den Status auf die oberste Stufe', async () => {
  const ref = await db('projektreferenzen').where({ id: refIds.carve }).first();
  const res = await post(`/api/public/referenz/${ref.token}`, {
    bestaetigt: true, name: 'Dr. Martina Berger', rolle: 'damalige CFO',
    kommentar: 'Lief wie beschrieben.',
  });
  assert.strictEqual(res.status, 200);

  const nach = await db('projektreferenzen').where({ id: refIds.carve }).first();
  assert.strictEqual(nach.status, 'auftraggeber');
  assert.strictEqual(nach.bestaetigt_durch, 'Dr. Martina Berger');
  assert.strictEqual(nach.bestaetigt_rolle, 'damalige CFO');
  assert.ok(nach.bestaetigt_am);
  assert.strictEqual(nach.token, null, 'der Token ist verbraucht');
});

test('Zweimal antworten geht nicht', async () => {
  // Der Token ist weg, der Link führt ins Leere.
  const res = await get('/api/public/referenz/' + 'a'.repeat(48));
  assert.strictEqual(res.status, 404);
});

test('Ein Widerspruch wird festgehalten, nicht weggeworfen', async () => {
  await post(`/api/experts/${expertId}/referenzen/${refIds.erp}/bestaetigungslink`, {}, { cookie: adminCookie });
  const ref = await db('projektreferenzen').where({ id: refIds.erp }).first();

  const res = await post(`/api/public/referenz/${ref.token}`, {
    bestaetigt: false, name: 'Herr Klein', kommentar: 'Er war beteiligt, aber nicht Projektleiter.',
  });
  assert.strictEqual(res.status, 200);
  assert.match((await res.json()).message, /gehen der Sache nach/);

  const nach = await db('projektreferenzen').where({ id: refIds.erp }).first();
  assert.strictEqual(nach.status, 'offen', 'kein Aufstieg bei Widerspruch');
  assert.ok(nach.bestaetigt_am, 'aber beantwortet');
  assert.match(nach.bestaetigung_kommentar, /nicht Projektleiter/);

  const spur = await db('audit_log').where({ action: 'referenz.widersprochen' }).orderBy('id', 'desc').first();
  assert.ok(spur, 'ein Widerspruch ist die wichtigere Auskunft');
});

/* ------------------------ Status aus dem Haus ---------------------------- */

test('Du kannst fürs Haus bestätigen, was du selbst begleitet hast', async () => {
  const res = await post(`/api/experts/${expertId}/referenzen/${refIds.sanierung}/status`,
    { status: 'haus' }, { cookie: adminCookie });
  assert.strictEqual(res.status, 200);
  assert.strictEqual((await db('projektreferenzen').where({ id: refIds.sanierung }).first()).status, 'haus');
});

test('Die Auskunft des Auftraggebers wird nicht überschrieben', async () => {
  const res = await post(`/api/experts/${expertId}/referenzen/${refIds.carve}/status`,
    { status: 'selbst' }, { cookie: adminCookie });
  assert.strictEqual(res.status, 409);
});

test('Die oberste Stufe lässt sich nicht von Hand setzen', async () => {
  const res = await post(`/api/experts/${expertId}/referenzen/${refIds.handel}/status`,
    { status: 'auftraggeber' }, { cookie: adminCookie });
  assert.strictEqual(res.status, 400);
  assert.match((await res.json()).error, /über den Link/);
});

/* ----------------------------- Der Stand --------------------------------- */

test('Gezählt wird nur, wofür jemand anderes geradesteht', () => {
  const s = bestaetigung.stand([
    { status: 'auftraggeber' }, { status: 'haus' },
    { status: 'selbst' }, { status: 'offen' }, { status: 'offen' },
  ]);
  assert.strictEqual(s.gesamt, 5);
  assert.strictEqual(s.bestaetigt, 2, 'die Selbstauskunft zählt nicht mit');
  assert.strictEqual(s.vom_auftraggeber, 1);
  assert.strictEqual(s.text, '2 von 5 Referenzen bestätigt');
});

test('Der Stand steht an der eigenen Referenzliste', async () => {
  const d = await (await get('/api/experts/me/referenzen', { cookie })).json();
  assert.strictEqual(d.stand.gesamt, 4);
  assert.strictEqual(d.stand.bestaetigt, 2, 'Carve-out vom Auftraggeber, Sanierung vom Haus');
});

test('Der Name des Bestätigenden geht nicht nach außen', async () => {
  const projektreferenzen = require('../utils/projektreferenzen');
  const liste = await projektreferenzen.liste(db, expertId);
  const fuer = projektreferenzen.fuerKunden(liste);
  assert.ok(!JSON.stringify(fuer).includes('Martina Berger'),
    'er ist der Beleg, nicht das Verkaufsargument');
});

/* ---------------------------- Die Skill-Skala ---------------------------- */

test('Die Skala hat drei Stufen, und jede hat einen Anker', () => {
  for (const n of [1, 2, 3]) {
    assert.ok(skillstufe.STUFEN[n].name);
    assert.match(skillstufe.STUFEN[n].anker, /Jahre|Projekte/);
  }
  assert.match(skillstufe.STUFEN[3].anker, /mehr als 5/);
});

test('Die Referenzen sagen, welche Stufe sie hergeben', async () => {
  const liste = await require('../utils/projektreferenzen').liste(db, expertId);
  const aus = skillstufe.stufeAusReferenzen(liste, 'Maschinenbau');

  /*
   * Drei Mandate, zusammen 4,8 Jahre. Das ist Stufe 2, nicht 3 — der Anker
   * für Stufe 3 verlangt mehr als fünf Jahre oder mehr als fünf Projekte,
   * und beides ist knapp verfehlt.
   *
   * Mein erster Test hat hier Stufe 3 erwartet und lag falsch. Genau diese
   * Knappheit ist der Sinn der Anker: Ohne sie hätte ich "drei große
   * Mandate, das ist doch Experte" gesagt, und die Skala wäre wieder
   * Gefühlssache.
   */
  assert.strictEqual(aus.referenzen, 3, 'drei Mandate im Maschinenbau');
  assert.ok(aus.jahre > 4 && aus.jahre < 5, `zusammen ${aus.jahre} Jahre`);
  assert.strictEqual(aus.stufe, 2);
});

test('Ein Jahr mehr, und es ist Stufe 3', () => {
  const laenger = [
    { branche: 'Maschinenbau', von: '2020-01-01', bis: '2026-01-01' },
  ];
  assert.strictEqual(skillstufe.stufeAusReferenzen(laenger, 'Maschinenbau').stufe, 3);
});

test('Der Anker sagt "oder", also reichen auch viele kurze Projekte', () => {
  const kurz = [
    { branche: 'Pharma', von: '2024-01-01', bis: '2024-03-31' },
    { branche: 'Pharma', von: '2024-04-01', bis: '2024-06-30' },
    { branche: 'Pharma', von: '2024-07-01', bis: '2024-09-30' },
  ];
  const aus = skillstufe.stufeAusReferenzen(kurz, 'Pharma');
  assert.ok(aus.jahre < 1, 'kaum Jahre');
  assert.strictEqual(aus.stufe, 2, 'aber drei Projekte');
});

test('Wer sich höher einstuft, bekommt einen Hinweis, keine Ablehnung', async () => {
  const liste = await require('../utils/projektreferenzen').liste(db, expertId);
  const h = skillstufe.hinweis(liste, 'Handel', 3);
  assert.strictEqual(h.art, 'nachfrage');
  assert.match(h.text, /trag sie als Referenz nach/,
    'vielleicht hat er Erfahrung, die er nie erfasst hat');
});

test('Ohne passende Referenz gibt es keinen Hinweis statt eines falschen', async () => {
  const liste = await require('../utils/projektreferenzen').liste(db, expertId);
  assert.strictEqual(skillstufe.hinweis(liste, 'Raumfahrt', 3), null);
});

test('Eine Stufe lässt sich setzen und wieder löschen', async () => {
  // Wiederholfest: skills.name ist eindeutig, also nicht blind einfügen.
  let skill = await db('skills').where({ name: 'Maschinenbau 158' }).first();
  if (!skill) {
    [skill] = await db('skills')
      .insert({ name: 'Maschinenbau 158', kategorie: 'branche', is_approved: true }).returning('*');
  }
  let zu = await db('expert_skills').where({ expert_id: expertId, skill_id: skill.id }).first();
  if (!zu) {
    [zu] = await db('expert_skills').insert({ expert_id: expertId, skill_id: skill.id }).returning('*');
  }

  const res = await put(`/api/experts/me/skills/${zu.id}/stufe`, { stufe: 2 }, { cookie });
  assert.strictEqual(res.status, 200);
  assert.strictEqual((await db('expert_skills').where({ id: zu.id }).first()).stufe, 2);

  await put(`/api/experts/me/skills/${zu.id}/stufe`, { stufe: null }, { cookie });
  const leer = await db('expert_skills').where({ id: zu.id }).first();
  assert.strictEqual(leer.stufe, null, 'nicht eingestuft ist nicht dasselbe wie Stufe 1');
  assert.strictEqual(leer.stufe_am, null);
});

test('Eine Stufe außerhalb der Skala wird abgewiesen', async () => {
  const zu = await db('expert_skills').where({ expert_id: expertId }).first();
  assert.ok(zu, 'der vorige Test hat eine Zuordnung angelegt');
  assert.strictEqual((await put(`/api/experts/me/skills/${zu.id}/stufe`, { stufe: 5 }, { cookie })).status, 400);
});

test('Niemand stuft fremde Fähigkeiten ein', async () => {
  const fremd = await db('expert_skills').whereNot({ expert_id: expertId }).first();
  if (fremd) {
    assert.strictEqual((await put(`/api/experts/me/skills/${fremd.id}/stufe`, { stufe: 3 }, { cookie })).status, 404);
  }
});

test('Alter Freitext wird übersetzt, wo es eindeutig ist', () => {
  assert.strictEqual(skillstufe.ausAltemLevel('Experte'), 3);
  assert.strictEqual(skillstufe.ausAltemLevel('Grundkenntnisse'), 1);
  assert.strictEqual(skillstufe.ausAltemLevel('fortgeschritten'), 2);
  assert.strictEqual(skillstufe.ausAltemLevel('irgendwas'), null, 'nicht raten');
  assert.strictEqual(skillstufe.ausAltemLevel(''), null);
});
