/**
 * v1.62.0 — Der Changelog aus der Anwendung heraus.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { db } = require('../db/knex');
const { seed } = require('../db/seed');
const { app } = require('../index');
const { zerlege, VORGABE_ABSCHNITTE } = require('../routes/changelog');

let server; let baseUrl; let adminCookie; let expertCookie;

before(async () => {
  await db.migrate.latest();
  await seed(db);
  server = app.listen(0);
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  const anmelden = async (email, passwort) => {
    const r = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: passwort }),
    });
    return r.headers.getSetCookie?.().join('; ') || r.headers.get('set-cookie');
  };
  adminCookie = await anmelden('admin@phalanx.example', 'phalanx-admin-2026');

  // Ein Experte, um die Abgrenzung zu pruefen.
  const user = await db('users').where({ role: 'expert' }).first();
  if (user) {
    const bcrypt = require('bcryptjs');
    await db('users').where({ id: user.id })
      .update({ password_hash: await bcrypt.hash('Experte-2026!', 10), email_verified_at: new Date() });
    expertCookie = await anmelden(user.email, 'Experte-2026!');
  }
});

after(async () => {
  await new Promise((r) => server.close(r));
  await db.destroy();
});

/* ---------------------------- Der Zerleger ------------------------------ */

test('Eintraege werden an den Versionsueberschriften getrennt', () => {
  const text = [
    '# Changelog', '', 'Versionsschema: egal.', '',
    '## v1.2.0 — Zweites', '', 'Text zwei.', '',
    '## v1.1.0 — Erstes', '', 'Text eins.', '',
  ].join('\n');

  const e = zerlege(text);
  assert.strictEqual(e.length, 2, 'die Kopfzeilen sind kein Eintrag');
  assert.deepStrictEqual(e.map((x) => x.version), ['v1.2.0', 'v1.1.0']);
  assert.strictEqual(e[0].titel, 'Zweites');
  assert.strictEqual(e[0].text, 'Text zwei.');
});

test('Eine Ueberschrift ohne Gedankenstrich geht auch', () => {
  // Nicht jeder Eintrag in sechzig Releases folgt derselben Schreibweise.
  const e = zerlege('## v1.0.0 Nur ein Titel\n\nText.');
  assert.strictEqual(e[0].version, 'v1.0.0');
  assert.strictEqual(e[0].titel, 'Nur ein Titel');
});

test('Rauten im Text brechen den Zerleger nicht', () => {
  // "### Unterabschnitt" gehoert zum Eintrag, nicht daneben.
  const e = zerlege('## v1.0.0 — Titel\n\n### Unterpunkt\n\nText.');
  assert.strictEqual(e.length, 1);
  assert.ok(e[0].text.includes('### Unterpunkt'));
});

/* ----------------------------- Die Route -------------------------------- */

test('Die Verwaltung bekommt die letzten Eintraege', async () => {
  const r = await fetch(`${baseUrl}/api/changelog`, { headers: { cookie: adminCookie } });
  assert.strictEqual(r.status, 200);
  const d = await r.json();

  assert.ok(Array.isArray(d.eintraege) && d.eintraege.length > 0);
  assert.ok(d.eintraege.length <= VORGABE_ABSCHNITTE, 'nicht alles auf einmal');
  assert.ok(d.gesamt >= d.eintraege.length);
  assert.match(d.eintraege[0].version, /^v\d+\.\d+\.\d+$/);
  assert.ok(d.eintraege[0].titel.length > 0, 'der neueste Eintrag hat eine Ueberschrift');
});

test('Mit alle=1 kommt die ganze Geschichte', async () => {
  const r = await fetch(`${baseUrl}/api/changelog?alle=1`, { headers: { cookie: adminCookie } });
  const d = await r.json();
  assert.strictEqual(d.eintraege.length, d.gesamt);
  assert.strictEqual(d.vollstaendig, true);
});

test('Experten und Unangemeldete sehen ihn nicht', async () => {
  /*
   * Der Changelog ist hausintern geschrieben: Er nennt Beschwerden beim
   * Namen und erklaert Fehlentscheidungen. Waere er fuer alle offen,
   * muesste er kuenftig fuer fremde Augen geschrieben werden, und dann
   * taugt er fuer niemanden mehr.
   */
  assert.strictEqual((await fetch(`${baseUrl}/api/changelog`)).status, 401);
  if (expertCookie) {
    const r = await fetch(`${baseUrl}/api/changelog`, { headers: { cookie: expertCookie } });
    assert.strictEqual(r.status, 403);
  }
});
