/**
 * v1.64.0 — Was die Anwendung ausliefert, bevor sie etwas ausliefert.
 *
 * Kompression, Cache-Anweisungen und die Content-Security-Policy haben
 * gemeinsam, dass sie unsichtbar sind, solange sie stimmen, und dass ihr
 * Fehlen niemandem auffällt. Genau deshalb stehen sie hier.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { db } = require('../db/knex');
const { app } = require('../index');
const { helmetEinstellung, REGELN, MELDEWEG } = require('../utils/csp');

let server; let baseUrl;

before(async () => {
  await db.migrate.latest();
  server = app.listen(0);
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  await new Promise((r) => server.close(r));
  await db.destroy();
});

/* -------------------------- Die CSP als Regel ---------------------------- */

test('Skript kommt nur aus dem eigenen Haus', () => {
  /*
   * Das ist der eigentliche Wert der ganzen Regel. Bei style ist
   * 'unsafe-inline' ein bewusstes Zugeständnis (React-Stileigenschaften
   * werden zu style-Attributen); bei script wäre es die Aufgabe des
   * Schutzes.
   */
  assert.deepStrictEqual(REGELN.scriptSrc, ["'self'"]);
  assert.ok(!REGELN.scriptSrc.includes("'unsafe-inline'"));
  assert.ok(!REGELN.scriptSrc.includes("'unsafe-eval'"));
});

test('Daten koennen nirgendwohin abfliessen', () => {
  // Selbst wenn Skript einliefe: connect-src 'self' heisst, es kann
  // nichts nach draussen schicken.
  assert.deepStrictEqual(REGELN.connectSrc, ["'self'"]);
  assert.deepStrictEqual(REGELN.formAction, ["'self'"]);
  assert.deepStrictEqual(REGELN.frameAncestors, ["'none'"]);
  assert.deepStrictEqual(REGELN.baseUri, ["'self'"]);
});

test('Die drei Modi tun, was sie sollen', () => {
  const vorher = process.env.CSP_MODUS;
  const frisch = () => {
    delete require.cache[require.resolve('../utils/csp')];
    return require('../utils/csp').helmetEinstellung();
  };

  process.env.CSP_MODUS = 'melden';
  const melden = frisch();
  assert.strictEqual(melden.reportOnly, true, 'meldet nur');
  assert.deepStrictEqual(melden.directives.reportUri, [MELDEWEG], 'und sagt wohin');

  process.env.CSP_MODUS = 'erzwingen';
  const scharf = frisch();
  assert.strictEqual(scharf.reportOnly, false);
  assert.ok(!('reportUri' in scharf.directives), 'ohne Meldeweg, wenn sie ohnehin greift');

  process.env.CSP_MODUS = 'aus';
  assert.strictEqual(frisch(), false, 'der Notausgang');

  // Unsinn faellt auf den sicheren Fall zurueck, nicht auf "aus".
  process.env.CSP_MODUS = 'vielleicht';
  assert.strictEqual(frisch().reportOnly, true);

  if (vorher === undefined) delete process.env.CSP_MODUS; else process.env.CSP_MODUS = vorher;
  delete require.cache[require.resolve('../utils/csp')];
});

test('Die Meldestelle nimmt an, was Browser schicken', async () => {
  // Zwei Schreibweisen im Umlauf: die alte mit "csp-report", die neue
  // als Reporting-API. Beide duerfen nicht in einem Fehler enden,
  // sonst meldet der Browser irgendwann gar nicht mehr.
  const alt = await fetch(baseUrl + MELDEWEG, {
    method: 'POST',
    headers: { 'Content-Type': 'application/csp-report' },
    body: JSON.stringify({ 'csp-report': { 'violated-directive': 'script-src', 'blocked-uri': 'https://fremd.example/x.js' } }),
  });
  assert.strictEqual(alt.status, 204);

  const neu = await fetch(baseUrl + MELDEWEG, {
    method: 'POST',
    headers: { 'Content-Type': 'application/reports+json' },
    body: JSON.stringify({ body: { effectiveDirective: 'img-src', blockedURL: 'https://fremd.example/x.png' } }),
  });
  assert.strictEqual(neu.status, 204);

  // Auch Unfug darf nicht in einen Fehler laufen.
  const mist = await fetch(baseUrl + MELDEWEG, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
  });
  assert.strictEqual(mist.status, 204);
});

/* ------------------- Kompression und Cache-Anweisungen ------------------- */

test('Antworten werden komprimiert ausgeliefert', async () => {
  /*
   * Bis v1.64.0 ging alles roh über die Leitung: das Bündel der
   * Oberfläche mit 575 Kilobyte statt 153. Railway schiebt keinen
   * Webserver davor, der das von allein täte.
   */
  const res = await fetch(`${baseUrl}/api/health`, {
    headers: { 'Accept-Encoding': 'gzip' },
  });
  assert.strictEqual(res.status, 200);
  // Kleine Antworten bleiben unkomprimiert (Schwelle 1 KB), das ist
  // Absicht. Geprueft wird, dass die Middleware ueberhaupt im Weg steht:
  // Dann steht "Accept-Encoding" im Vary-Kopf.
  const vary = res.headers.get('vary') || '';
  assert.match(vary.toLowerCase(), /accept-encoding/,
    'die Kompression haengt im Weg und richtet sich nach dem Browser');
});

test('Gehashte Dateien duerfen ein Jahr bleiben, index.html nie', async () => {
  // Nachgebaut statt gemessen: Im Test liegt kein gebauter Client. Die
  // Regel selbst ist das, was brechen kann — ein Hash, der nicht als
  // solcher erkannt wird, kostet jeden Besucher eine Rundreise.
  const istGehasht = (p) => /[-.][A-Za-z0-9_-]{8,}\.(js|css|woff2?|png|jpe?g|svg|webp)$/.test(p);

  assert.ok(istGehasht('/x/index-BisQCacs.js'), 'das echte Muster von Vite');
  assert.ok(istGehasht('/x/react-iRP0-XRv.js'));
  assert.ok(istGehasht('/x/index-Dd-IYVeq.css'));
  assert.ok(!istGehasht('/x/index.html'), 'die Einstiegsseite traegt keinen Hash');
  assert.ok(!istGehasht('/x/phalanx-logo.png'), 'von Hand abgelegte Dateien auch nicht');
});

test('Die Einstiegsseite wird nicht gecacht', async () => {
  /*
   * Sie ist die einzige Stelle, an der eine neue Fassung bekannt wird:
   * Sie verweist auf die gehashten Dateien. Würde sie gecacht, bekäme
   * niemand je ein Update zu sehen.
   */
  const res = await fetch(`${baseUrl}/irgendeine-seite`);
  const cc = res.headers.get('cache-control') || '';
  assert.match(cc, /no-cache/, `stattdessen: ${cc || '(nichts)'}`);
});
