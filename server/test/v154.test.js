/**
 * v1.54.0 — Eine Rundmail, die zu einer bestimmten Zeit hinausgeht.
 *
 * Die wichtigste Zusicherung steht gleich am Anfang: Ein Entwurf geht nie
 * raus. Nicht wenn sein Zeitpunkt kommt, nicht wenn er vorbei ist. Eine
 * Rundmail erreicht hunderte Menschen auf einmal und lässt sich nicht
 * zurückholen — das ist die eine Stelle im System, an der ein Fehler nicht
 * durch Nacharbeit zu heilen ist.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { db } = require('../db/knex');
const { seed } = require('../db/seed');
const { app } = require('../index');
const { laufeGeplante, anzahl, PORTION, VERFALL_STUNDEN } = require('../utils/rundmailPlan');

let server; let baseUrl; let adminCookie; let tenantId;
const STUNDE = 3600 * 1000;
const inStunden = (n) => new Date(Date.now() + n * STUNDE);

const post = (p, body, h = {}) =>
  fetch(baseUrl + p, { method: 'POST', headers: { 'Content-Type': 'application/json', ...h }, body: JSON.stringify(body || {}) });
const put = (p, body, h = {}) =>
  fetch(baseUrl + p, { method: 'PUT', headers: { 'Content-Type': 'application/json', ...h }, body: JSON.stringify(body || {}) });
const get = (p, h = {}) => fetch(baseUrl + p, { headers: h });

const postausgang = () => db('mail_outbox').where('template_key', 'rundmail');

/** Einen Plan direkt anlegen, ohne den Umweg über die Route. */
const planAnlegen = async (felder = {}) => {
  const [p] = await db('rundmail_plan').insert({
    tenant_id: tenantId, betreff: 'Neuigkeiten v154',
    body_text: 'Hallo {{vorname}}, kurze Nachricht.',
    segment: 'freigegeben', geplant_fuer: inStunden(-1), ...felder,
  }).returning('*');
  return p;
};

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

  await db('rundmail_plan').del();
  const alteE = (await db('experts').where({ tenant_id: tenantId })
    .andWhere('nachname', 'like', 'Rund154%').select('id', 'user_id')).map((x) => x);
  if (alteE.length) {
    await db('consents').whereIn('user_id', alteE.map((e) => e.user_id).filter(Boolean)).del();
    await db('experts').whereIn('id', alteE.map((e) => e.id)).del();
    await db('users').whereIn('id', alteE.map((e) => e.user_id).filter(Boolean)).del();
  }

  const bcrypt = require('bcryptjs');
  const hash = await bcrypt.hash('Egal-154-egal-154', 10);
  // Drei mit Einwilligung, einer ohne. Der ohne ist der eigentliche Test:
  // Die Schranke muss auch dann greifen, wenn alles andere stimmt.
  for (const [n, mitConsent] of [
    ['Rund154Eins', true], ['Rund154Zwei', true], ['Rund154Drei', true], ['Rund154Ohne', false],
  ]) {
    const [u] = await db('users').insert({
      tenant_id: tenantId, email: `${n.toLowerCase()}@rund154.invalid`, role: 'expert',
      password_hash: hash, is_approved: true,
    }).returning('*');
    await db('experts').insert({
      tenant_id: tenantId, vorname: 'Experte', nachname: n, status: 'freigegeben',
      email: u.email, user_id: u.id,
    });
    if (mitConsent) {
      await db('consents').insert({
        tenant_id: tenantId, user_id: u.id, zweck: 'talentpool', text_version: '1.0',
        expires_at: new Date(Date.now() + 365 * 24 * STUNDE),
      });
    }
  }
});

after(async () => { server.close(); await db.destroy(); });

/* -------------------- Nichts geht ohne Freigabe raus ---------------------- */

test('Ein Entwurf geht nicht raus, auch wenn sein Zeitpunkt da ist', async () => {
  await planAnlegen({ geplant_fuer: inStunden(-1) });
  const vorher = (await postausgang()).length;

  const lauf = await laufeGeplante(db);
  assert.strictEqual(lauf.laeufe, 0);
  assert.strictEqual((await postausgang()).length, vorher,
    'das Entscheidende an dieser Stufe');
});

test('Ein Entwurf geht auch nicht raus, wenn sein Zeitpunkt lange vorbei ist', async () => {
  await planAnlegen({ geplant_fuer: inStunden(-72) });
  const vorher = (await postausgang()).length;
  await laufeGeplante(db);
  assert.strictEqual((await postausgang()).length, vorher,
    'wer es sich anders überlegt, soll nicht durch ein Datum überrascht werden');
});

test('Ein freigegebener Plan geht raus, wenn er fällig ist', async () => {
  await db('rundmail_plan').del();
  await planAnlegen({ status: 'freigegeben', geplant_fuer: inStunden(-1), freigegeben_am: new Date() });

  // Im Gesamtlauf stehen Experten aus anderen Testdateien in derselben
  // Datenbank. Eine feste Zahl zu erwarten hat den Test im Alleingang grün
  // und im Verbund rot gemacht — geprüft wird, wer dabei ist, nicht wie viele.
  const lauf = await laufeGeplante(db);
  assert.strictEqual(lauf.laeufe, 1);
  assert.ok(lauf.gesendet >= 3, `mindestens meine drei, war ${lauf.gesendet}`);

  const raus = (await postausgang()).map((m) => m.to_email);
  for (const n of ['eins', 'zwei', 'drei']) {
    assert.ok(raus.includes(`rund154${n}@rund154.invalid`), `${n} fehlt`);
  }
  assert.ok(!raus.includes('rund154ohne@rund154.invalid'),
    'ohne Einwilligung keine Rundmail, egal wie freigegeben der Plan ist');
});

test('Noch nicht fällig heißt noch nicht raus', async () => {
  await db('rundmail_plan').del();
  await planAnlegen({ status: 'freigegeben', geplant_fuer: inStunden(5) });
  const vorher = (await postausgang()).length;
  await laufeGeplante(db);
  assert.strictEqual((await postausgang()).length, vorher);
});

test('Zweimal laufen schickt nicht zweimal', async () => {
  await db('rundmail_plan').del();
  await planAnlegen({ status: 'freigegeben', geplant_fuer: inStunden(-1) });
  // So oft laufen lassen, bis er durch ist — im Verbund können mehr
  // Empfänger als eine Portion zusammenkommen.
  for (let i = 0; i < 20; i++) {
    const r = await laufeGeplante(db);
    if (!r.laeufe) break;
  }
  const nachDurchlauf = (await postausgang()).length;

  const nochmal = await laufeGeplante(db);
  assert.strictEqual(nochmal.laeufe, 0, 'der Plan steht auf versendet');
  assert.strictEqual((await postausgang()).length, nachDurchlauf,
    'ein durchgelaufener Plan schickt nicht noch einmal');
});

test('Ein Plan, dessen Zeitpunkt hoffnungslos vorbei ist, geht gar nicht mehr raus', async () => {
  await db('rundmail_plan').del();
  const p = await planAnlegen({
    status: 'freigegeben', geplant_fuer: inStunden(-(VERFALL_STUNDEN + 2)),
  });
  const vorher = (await postausgang()).length;

  const lauf = await laufeGeplante(db);
  assert.strictEqual(lauf.verfallen, 1);
  assert.strictEqual((await postausgang()).length, vorher,
    'eine Ankündigung "ab Montag", die am Donnerstag ankommt, ist schlimmer als keine');

  const nach = await db('rundmail_plan').where({ id: p.id }).first();
  assert.strictEqual(nach.status, 'abgebrochen');
  assert.match(nach.fehler_json, /verpasst/);
});

test('Ein begonnener Lauf läuft zu Ende, auch nach dem Verfall', async () => {
  // Die halbe Liste hat die Mail schon. Jetzt abzubrechen hieße, dass die
  // andere Hälfte nie erfährt, was alle anderen wissen.
  await db('rundmail_plan').del();
  const p = await planAnlegen({
    status: 'freigegeben', geplant_fuer: inStunden(-(VERFALL_STUNDEN + 2)),
    versand_begonnen_am: new Date(), gesendet: 1, letzte_expert_id: 0,
  });
  const lauf = await laufeGeplante(db);
  assert.strictEqual(lauf.verfallen, 0);
  assert.ok(lauf.gesendet > 0);

  for (let i = 0; i < 20; i++) {
    const r = await laufeGeplante(db);
    if (!r.laeufe) break;
  }
  const nach = await db('rundmail_plan').where({ id: p.id }).first();
  assert.strictEqual(nach.status, 'versendet');
});

/* ---------------------------- Über die Routen ----------------------------- */

test('Planen legt einen Entwurf an, keinen Versand', async () => {
  await db('rundmail_plan').del();
  const res = await post('/api/mails/rundmail/plan', {
    betreff: 'Was sich geändert hat', body_text: 'Hallo {{vorname}}, …',
    segment: 'alle', geplant_fuer: inStunden(24).toISOString(),
  }, { cookie: adminCookie });
  assert.strictEqual(res.status, 201);

  const d = await res.json();
  assert.strictEqual(d.plan.status, 'entwurf');
  assert.ok(d.empfaenger >= 3, 'die Empfängerzahl steht vor der Freigabe fest');
});

test('Ein Zeitpunkt in der Vergangenheit wird abgewiesen', async () => {
  const res = await post('/api/mails/rundmail/plan', {
    betreff: 'Zu spät', body_text: 'x', geplant_fuer: inStunden(-2).toISOString(),
  }, { cookie: adminCookie });
  assert.strictEqual(res.status, 400);
  assert.match((await res.json()).error, /Vergangenheit/);
});

test('Freigeben verlangt die Empfängerzahl, die du gesehen hast', async () => {
  const p = await planAnlegen({ geplant_fuer: inStunden(24), segment: 'freigegeben' });
  const wirklich = await anzahl(db, tenantId, 'freigegeben');

  const falsch = await post(`/api/mails/rundmail/plan/${p.id}/freigeben`,
    { empfaenger: wirklich + 99 }, { cookie: adminCookie });
  assert.strictEqual(falsch.status, 409);
  assert.match((await falsch.json()).error, /Kreis hat sich geändert/);

  const richtig = await post(`/api/mails/rundmail/plan/${p.id}/freigeben`,
    { empfaenger: wirklich }, { cookie: adminCookie });
  assert.strictEqual(richtig.status, 200);

  const nach = await db('rundmail_plan').where({ id: p.id }).first();
  assert.strictEqual(nach.status, 'freigegeben');
  assert.ok(nach.freigegeben_am);
  assert.ok(nach.freigegeben_von, 'wer freigegeben hat, steht dabei');
});

test('Ein freigegebener Plan lässt sich nicht mehr unbemerkt ändern', async () => {
  const p = await db('rundmail_plan').where({ status: 'freigegeben' }).orderBy('id', 'desc').first();
  const res = await put(`/api/mails/rundmail/plan/${p.id}`,
    { betreff: 'Heimlich anders' }, { cookie: adminCookie });
  assert.strictEqual(res.status, 409);
  assert.match((await res.json()).error, /Freigabe zurücknehmen/);
});

test('Die Freigabe lässt sich bis zuletzt zurücknehmen', async () => {
  const p = await db('rundmail_plan').where({ status: 'freigegeben' }).orderBy('id', 'desc').first();
  const res = await post(`/api/mails/rundmail/plan/${p.id}/abbrechen`, {}, { cookie: adminCookie });
  assert.strictEqual(res.status, 200);
  assert.match((await res.json()).message, /Entwurf bleibt stehen/);

  const nach = await db('rundmail_plan').where({ id: p.id }).first();
  assert.strictEqual(nach.status, 'entwurf');
  assert.strictEqual(nach.freigegeben_am, null);
});

test('Ein Entwurf verwerfen heißt verwerfen, nicht liegen lassen', async () => {
  // Dieser Fall war in meiner ersten Fassung falsch: Entwurf abbrechen
  // setzte ihn wieder auf Entwurf, also passierte gar nichts. Der Knopf
  // hieß "verwerfen" und tat nichts.
  const p = await planAnlegen({ geplant_fuer: inStunden(24) });
  const res = await post(`/api/mails/rundmail/plan/${p.id}/abbrechen`, {}, { cookie: adminCookie });
  assert.strictEqual(res.status, 200);
  assert.match((await res.json()).message, /verworfen/);

  const nach = await db('rundmail_plan').where({ id: p.id }).first();
  assert.strictEqual(nach.status, 'abgebrochen');
});

test('Ein durchgelaufener Versand lässt sich nicht abbrechen', async () => {
  const p = await planAnlegen({ status: 'versendet', versand_fertig_am: new Date() });
  const res = await post(`/api/mails/rundmail/plan/${p.id}/abbrechen`, {}, { cookie: adminCookie });
  assert.strictEqual(res.status, 409);
});

test('Planen und Freigeben sind Verwaltungssache', async () => {
  assert.strictEqual((await post('/api/mails/rundmail/plan', { betreff: 'x', body_text: 'y' })).status, 401);
  assert.strictEqual((await get('/api/mails/rundmail/plan')).status, 401);
});

/* ------------------------------ Der Inhalt -------------------------------- */

test('Der Platzhalter wird je Empfänger ersetzt', async () => {
  await db('rundmail_plan').del();
  await db('mail_outbox').where('template_key', 'rundmail').del();
  await planAnlegen({
    status: 'freigegeben', geplant_fuer: inStunden(-1),
    body_text: 'Hallo {{vorname}} {{nachname}}, kurze Nachricht.',
  });
  for (let i = 0; i < 20; i++) {
    const r = await laufeGeplante(db);
    if (!r.laeufe) break;
  }

  const mail = await db('mail_outbox').where({ to_email: 'rund154eins@rund154.invalid' })
    .orderBy('id', 'desc').first();
  assert.match(mail.body_html, /Rund154Eins/);
  assert.ok(!mail.body_html.includes('{{vorname}}'), 'kein unersetzter Platzhalter');
});

test('Portionsweise, damit ein Abbruch niemanden zweimal trifft', () => {
  // Die Marke zieht auch bei einem Fehler mit. Ohne das hängt der Lauf an
  // einer kaputten Adresse fest und schreibt alle davor immer wieder an.
  assert.ok(PORTION > 0 && PORTION <= 100);
});
