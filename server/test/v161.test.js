/**
 * v1.61.0 — Das Maillayout im Phalanx-Design.
 *
 * Die Tests hier prüfen weniger, ob etwas hübsch ist, sondern ob es
 * ankommt. Eine Mail durchläuft Outlook, Gmail und das iPhone, und jede
 * dieser Umgebungen hat eine eigene Art, HTML kaputtzumachen.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { db } = require('../db/knex');
const { seed } = require('../db/seed');
const { app } = require('../index');
const { layout, button, ueberschrift } = require('../utils/mailLayout');
const { render, ohneAuszeichnung } = require('../utils/mailTemplates');
const templates = require('../providers/mail/templates');

let server; let baseUrl; let adminCookie;

const post = (p, body, h = {}) =>
  fetch(baseUrl + p, { method: 'POST', headers: { 'Content-Type': 'application/json', ...h }, body: JSON.stringify(body || {}) });

before(async () => {
  await db.migrate.latest();
  await seed();
  server = app.listen(0);
  baseUrl = `http://127.0.0.1:${server.address().port}`;
  adminCookie = (await post('/api/auth/login', {
    email: process.env.ADMIN_EMAIL || 'admin@phalanx.example',
    password: process.env.ADMIN_PASSWORD || 'phalanx-admin-2026',
  })).headers.get('set-cookie');
});

after(async () => { server.close(); await db.destroy(); });

/* -------------------------- Das Design kommt an -------------------------- */

test('Die Mail trägt die Farben des Hauses', () => {
  const html = layout(ueberschrift('Titel') + '<p>Text</p>');
  assert.ok(html.includes('#c9a96e'), 'Gold, die Linie unter dem Logo');
  assert.ok(html.includes('#f7f5f0'), 'Papier als Grund');
  assert.ok(html.includes('#142536'), 'Navy in den Überschriften');
  assert.ok(html.includes('Georgia'), 'Serifenschrift für Überschriften');
});

test('Das Logo ist das Logo, keine nachgebaute Wortmarke', () => {
  /*
   * Die erste Fassung hatte "PHALANX" in Georgia gesetzt. In
   * components/Logo.jsx steht der Satz, der das entscheidet: Ein Logo
   * zeichnet man nicht nach, man verwendet es.
   */
  const html = layout('<p>x</p>');
  assert.match(html, /phalanx-logo\.png/, 'die echte Datei');
  assert.match(html, /alt="Phalanx"/, 'Alt-Text, falls Bilder blockiert sind');
  assert.ok(!html.includes('>PHALANX'), 'keine nachgesetzte Wortmarke');
  assert.ok(!/Expert Network/i.test(html), 'das Logo trägt keinen Untertext');
});

test('Das alte Blau ist nirgends mehr', () => {
  // #0f2a4a war das Blau vor dem Design-System aus v1.34.0. Es stand noch
  // in jeder Mail, während die Oberfläche längst Navy war.
  for (const html of [
    layout('<p>x</p>'),
    templates.verificationMail('tok').html,
    templates.availabilityReminderMail('tok', 'Gregor', 56).html,
    render({ subject: 's', body_text: 'Hallo' }, {}).html,
  ]) {
    assert.ok(!html.includes('#0f2a4a'), 'altes Blau');
  }
});

/* ---------------------- Was Outlook und Gmail brauchen ------------------- */

test('Das Gerüst ist eine Tabelle, kein Flexbox', () => {
  const html = layout('<p>Text</p>');
  assert.ok(html.includes('role="presentation"'), 'Tabellen als Layout, für Outlook');
  assert.ok(!/display:\s*flex/.test(html), 'Flexbox gibt es in Outlook nicht');
  assert.ok(!/display:\s*grid/.test(html), 'Grid auch nicht');
});

test('Der Knopf hat eine Outlook-Fassung', () => {
  const b = button('https://experts.phalanx.de/x', 'Weiter');
  assert.ok(b.includes('v:roundrect'), 'ohne VML sieht Outlook nur blauen Text');
  assert.ok(b.includes('<!--[if mso]>'), 'und zwar nur Outlook');
  assert.ok(b.includes('<!--[if !mso]>'), 'alle anderen bekommen das normale HTML');
});

test('Die einzige externe Ressource ist das Logo', () => {
  /*
   * Bilder in Mails sind ein Risiko: Viele Postfächer laden sie erst auf
   * Klick. Für das Logo nehmen wir es in Kauf, weil eine nachgebaute
   * Wortmarke auch dann falsch wäre, wenn sie geladen wird. Für alles
   * andere gilt die Regel weiter.
   */
  const html = templates.inviteMail('tok', 'Gregor').html;
  const bilder = html.match(/<img[^>]*>/gi) || [];
  assert.strictEqual(bilder.length, 1, 'genau eines: das Logo');
  assert.match(bilder[0], /phalanx-logo\.png/);
  assert.ok(!/<link[^>]+stylesheet/i.test(html), 'externes CSS lädt in Mails nicht');
  assert.ok(!/@import/.test(html), 'Webfonts auch nicht');
});

test('Die Typografie folgt der Hausvorgabe', () => {
  const html = layout('<p>Text</p>');
  assert.match(html, /font-size:16px/, '12pt');
  assert.match(html, /line-height:1\.15/, 'Zeilenabstand 1,15');
  // v1.61.1: linksbündig statt Blocksatz. Der Blocksatz hielt eine
  // Fassung lang und riss in 600 Pixeln Breite Löcher zwischen die
  // Wörter, weil Outlook nicht trennt. Siehe den Test weiter unten.
  assert.match(html, /text-align:left/, 'linksbündig');
});

test('Fließtext fließt, Blöcke behalten ihre Umbrüche', () => {
  /*
   * Der Fehler, den Christian gesehen hat: Der Text wird in der Datei auf
   * 76 Zeichen umbrochen, und jeder dieser Umbrüche wurde zu einem harten
   * Zeilenumbruch. Auf dem Telefon stand dann die Hälfte jeder Zeile
   * allein, manchmal nur ein Wort.
   */
  const r = render({
    subject: 'T',
    body_text: 'Ein langer Satz, der in der Quelldatei umbrochen wurde\nund hier weitergeht, obwohl er zusammengehört.'
      + '\n\nDr. Christian Neusser\nPhalanx GmbH\nErlangen',
  }, {});

  const absaetze = r.html.match(/<p style="margin:0 0 15px;">[\s\S]*?<\/p>/g) || [];
  assert.ok(!absaetze[0].includes('<br />'), 'Fließtext ohne harte Umbrüche');
  assert.match(absaetze[0], /umbrochen wurde und hier weitergeht/, 'zu einer Zeile verbunden');
  assert.ok(absaetze[1].includes('<br />'), 'die Signatur behält ihre Zeilen');
});

test('Die Mail bleibt unter der Gmail-Grenze', () => {
  // Gmail schneidet ab etwa 102 KB ab und hängt "Nachricht gekürzt" an.
  const lang = render({
    subject: 'Test',
    body_text: Array.from({ length: 40 }, (_, i) => `## Abschnitt ${i}\nEin Absatz Text dazu.`).join('\n\n'),
  }, {});
  assert.ok(lang.html.length < 102 * 1024, `${Math.round(lang.html.length / 1024)} KB`);
});

/* ------------------------- Die Vorschauzeile ----------------------------- */

test('Die Vorschauzeile nimmt nicht die Anrede', () => {
  const r = render({
    subject: 'Test',
    body_text: 'Hallo Gregor,\n\nseit dem Sommer hat sich einiges getan, und zwar genug für eine eigene Mail.',
  }, {});
  const kopf = r.html.slice(0, 1500);
  assert.ok(kopf.includes('seit dem Sommer'), 'der erste echte Satz');
  assert.ok(!/>\s*Hallo Gregor,/.test(kopf), 'nicht die Anrede');
});

test('Die Vorschauzeile ist im Mailtext unsichtbar', () => {
  const r = render({ subject: 'T', body_text: 'Hallo,\n\nein Satz mit mehr als dreißig Zeichen darin.' }, {});
  assert.match(r.html, /display:none/, 'sie steht da, aber sie wird nicht angezeigt');
  assert.match(r.html, /mso-hide:all/, 'auch nicht in Outlook');
});

/* ------------------------- Zwischenüberschriften ------------------------- */

test('"## " wird eine Überschrift und verschwindet aus dem Text', () => {
  const r = render({ subject: 'T', body_text: 'Vorher\n\n## Die Überschrift\n\nNachher' }, {});
  assert.ok(r.html.includes('<h2'), 'im HTML gesetzt');
  assert.ok(r.html.includes('Die Überschrift'));
  assert.ok(!r.html.includes('##'), 'kein Doppelkreuz im HTML');
  assert.ok(!r.text.includes('##'), 'und keines im Nur-Text-Teil');
  assert.ok(r.text.includes('Die Überschrift'), 'der Text bleibt aber stehen');
});

test('Eine Überschrift mitten im Absatz teilt ihn', () => {
  const r = render({ subject: 'T', body_text: 'Erste Zeile\n## Dazwischen\nDritte Zeile' }, {});
  const h2 = r.html.indexOf('<h2');
  assert.ok(h2 > r.html.indexOf('Erste Zeile'), 'die Überschrift steht nach der ersten Zeile');
  assert.ok(r.html.indexOf('Dritte Zeile') > h2, 'und vor der dritten');
});

test('Doppelkreuze mitten im Satz bleiben stehen', () => {
  // "## " gilt nur am Zeilenanfang. Sonst würde "Nr. ## 5" zur Überschrift.
  const r = render({ subject: 'T', body_text: 'Ein Satz mit ## mittendrin.' }, {});
  assert.ok(!r.html.includes('<h2'));
  assert.ok(r.text.includes('##'));
});

test('ohneAuszeichnung lässt den Rest unberührt', () => {
  assert.strictEqual(ohneAuszeichnung('## Titel\nText'), 'Titel\nText');
  assert.strictEqual(ohneAuszeichnung('Kein Titel'), 'Kein Titel');
  assert.strictEqual(ohneAuszeichnung(''), '');
  assert.strictEqual(ohneAuszeichnung(null), '');
});

/* ------------------------- Platzhalter und Link -------------------------- */

test('Der Link wird zum Knopf, nicht zu einem Absatz mit Adresse', () => {
  const r = render({ subject: 'T', body_text: 'Text\n\n{{link}}\n\nGruß' },
    { link: 'https://experts.phalanx.de/x', link_label: 'Jetzt bestätigen' });
  assert.ok(r.html.includes('Jetzt bestätigen'));
  assert.ok(r.html.includes('v:roundrect'));
  assert.ok(r.text.includes('https://experts.phalanx.de/x'), 'im Textteil die nackte Adresse');
});

test('Platzhalter werden ersetzt, auch im Betreff', () => {
  const r = render({ subject: 'Hallo {{vorname}}', body_text: 'Lieber {{vorname}} {{nachname}}' },
    { vorname: 'Gregor', nachname: 'Hofmann' });
  assert.strictEqual(r.subject, 'Hallo Gregor');
  assert.ok(r.html.includes('Gregor Hofmann'));
  assert.ok(!r.html.includes('{{'), 'keine Klammern übrig');
});

/* ---------------------------- Die Vorschau ------------------------------- */

test('Die Vorschau rendert mit einem echten Empfänger', async () => {
  const d = await (await post('/api/mails/rundmail/vorschau', {
    betreff: 'Test an {{vorname}}',
    body_text: 'Hallo {{vorname}},\n\n## Ein Abschnitt\nMit genug Text für die Vorschauzeile.',
    segment: 'alle',
  }, { cookie: adminCookie })).json();

  assert.ok(d.html.includes('<h2'));
  assert.ok(d.beispiel, 'der Name, mit dem gerendert wurde');
  assert.ok(!d.html.includes('{{'), 'nichts Unersetztes');
  assert.ok(typeof d.empfaenger === 'number');
});

test('Die Vorschau meldet, was in der Mailbox auffallen würde', async () => {
  const d = await (await post('/api/mails/rundmail/vorschau', {
    betreff: 'Ein sehr langer Betreff, der auf jedem Telefon abgeschnitten wird und trotzdem weitergeht',
    body_text: 'Hallo {{firmenname}},\n\n**Fett** geht nicht.',
  }, { cookie: adminCookie })).json();

  const alle = d.hinweise.join(' ');
  assert.match(alle, /firmenname/, 'unbekannter Platzhalter');
  assert.match(alle, /Sternchen/, 'Markdown im Text');
  assert.match(alle, /Betreff/, 'zu lang');
});

test('Ohne Text keine Vorschau', async () => {
  assert.strictEqual((await post('/api/mails/rundmail/vorschau', { betreff: 'x' }, { cookie: adminCookie })).status, 400);
});

test('Die Vorschau ist Verwaltungssache', async () => {
  assert.strictEqual((await post('/api/mails/rundmail/vorschau', { body_text: 'x' })).status, 401);
});

/* ------------------------- Die echte Rundmail ---------------------------- */

test('Der Dezembertext läuft sauber durch', () => {
  /*
   * Kein Schönheitstest: Dieser Text geht an alle Experten. Was hier
   * durchrutscht, steht in hunderten Postfächern.
   */
  const body = [
    'Hallo {{vorname}},',
    '',
    'seit dem Sommer habe ich eine Menge am Expert Network umgebaut.',
    '',
    '## Wir fragen seltener nach deiner Verfügbarkeit.',
    '',
    'Alle vierzehn Tage war zu oft.',
    '',
    '## Jetzt die zwei Bitten.',
    '',
    'Die erste.',
  ].join('\n');

  const r = render({ subject: 'Was sich geändert hat, und wo wir eure Hilfe brauchen', body_text: body },
    { vorname: 'Gregor' });

  assert.strictEqual((r.html.match(/<h2/g) || []).length, 2);
  assert.ok(!r.html.includes('–'), 'kein Halbgeviertstrich');
  assert.ok(!r.html.includes('—'), 'kein Geviertstrich');
  assert.ok(!r.text.includes('##'));
  assert.ok(!r.html.includes('{{'));
  assert.ok(r.subject.length <= 70, `Betreff ${r.subject.length} Zeichen`);
});

/* ------------------- v1.61.1: Kopf, Satz, Pflegeknopf -------------------- */

const LINKS = {
  profil: 'https://experts.phalanx.de/mein-profil?k=K',
  abmelden: 'https://experts.phalanx.de/abmelden?k=K',
  loeschen: 'https://experts.phalanx.de/abmelden?k=K&loeschen=1',
  webseite: 'https://phalanx.de',
};

test('Das Logo steht mit vollem Gastgeber im Bildverweis', () => {
  /*
   * Das war der kaputte Kopf: Ohne APP_URL stand dort /phalanx-logo.png.
   * Ein Mailprogramm hat keine Seite, gegen die es einen relativen Pfad
   * auflösen könnte, also blieb der Rahmen leer.
   */
  const alt = process.env.APP_URL; const altR = process.env.RAILWAY_PUBLIC_DOMAIN;
  const altN = process.env.NODE_ENV;
  delete process.env.APP_URL; delete process.env.RAILWAY_PUBLIC_DOMAIN;
  // Im Betrieb, denn nur dort ist der geratene Rückfall die echte
  // Adresse. Auf dem Entwicklungsrechner soll er weiter localhost sein.
  process.env.NODE_ENV = 'production';
  const html = layout('<p>x</p>');
  process.env.NODE_ENV = altN;
  if (alt) process.env.APP_URL = alt;
  if (altR) process.env.RAILWAY_PUBLIC_DOMAIN = altR;

  const m = html.match(/<img src="([^"]+)"/);
  assert.ok(m, 'Bildverweis vorhanden');
  assert.ok(m[1].startsWith('https://'), `relativer Pfad: ${m[1]}`);
  assert.ok(html.includes('height="116"'), 'feste Höhe, sonst springt Outlook');
});

test('Der Text steht linksbündig, nicht im Blocksatz', () => {
  /*
   * Blocksatz war die kurzlebige Fassung: In 600 Pixeln Breite reißt er
   * bei langen deutschen Wörtern Löcher, und Outlook trennt nicht.
   */
  const html = layout('<p>x</p>');
  assert.ok(!html.includes('justify'), 'kein Blocksatz');
  assert.ok(!html.includes('hyphens'), 'ohne Blocksatz auch keine Trennung nötig');
  assert.ok(html.includes('font-size:16px'), '12pt bleibt');
  assert.ok(html.includes('line-height:1.15'), 'Zeilenabstand bleibt');
});

test('Mit Links bekommt die Mail den großen Pflegeknopf', () => {
  const r = render({ subject: 'Test', body_text: 'Hallo {{vorname}},\n\nNeuigkeiten.' },
    { vorname: 'Gregor', mailLinks: LINKS });

  assert.ok(r.html.includes('Profil jetzt pflegen'), 'Knopf im HTML');
  assert.ok(r.html.includes('Ist Ihr Profil noch aktuell?'), 'eigene Überschrift');
  assert.ok(r.html.includes('v:roundrect'), 'auch in Outlook ein Knopf, kein blauer Satz');
  assert.ok(r.text.includes(LINKS.profil), 'und eine Zeile in der Textfassung');

  // Nicht zweimal auffordern: Der Link in der Fußzeile entfällt dann.
  assert.strictEqual((r.html.match(/>Profil pflegen</g) || []).length, 0);
  assert.ok(r.html.includes('Keine Rundmails mehr'), 'Abmeldung bleibt');
  assert.ok(r.html.includes(LINKS.webseite), 'phalanx.de bleibt');
});

test('Hat die Mail einen eigenen Knopf, tritt das Pflegen zurück', () => {
  /*
   * Zwei große Knöpfe nebeneinander heißt, dass der falsche geklickt
   * wird. Eine Bestätigungsmail hat einen Zweck, und der hat Vorrang.
   */
  const r = render(
    { subject: 'Bitte bestätigen', body_text: 'Hallo {{vorname}},\n\n{{link}}' },
    { vorname: 'Gregor', link: 'https://experts.phalanx.de/bestaetigen?t=1', mailLinks: LINKS },
  );
  assert.ok(!r.html.includes('Profil jetzt pflegen'), 'kein zweiter großer Knopf');
  assert.ok(r.html.includes('>Profil pflegen<'), 'dafür steht es in der Fußzeile');
});

test('Ohne Links bleibt die Mail wie bisher', () => {
  // Systemmails ohne Empfängerbezug (Vorschau, Probe) dürfen nicht an
  // einem fehlenden Schlüssel scheitern.
  const r = render({ subject: 'Test', body_text: 'Hallo,\n\nText.' }, {});
  assert.ok(!r.html.includes('Profil jetzt pflegen'));
  assert.ok(r.html.includes('Phalanx GmbH'));
});

/* ------------- v1.61.2: Wohin zeigen die Links eigentlich? --------------- */

test('Im Betrieb wird nicht auf localhost geraten', () => {
  /*
   * Der teuerste Fehler, den diese Mail machen kann: Steht weder
   * APP_URL noch RAILWAY_PUBLIC_DOMAIN, zeigten Abmelde- und
   * Profillinks auf http://localhost:5173 — bei jedem Empfänger auf
   * dessen eigenen Rechner. Niemand merkt es beim Schreiben.
   */
  const { appUrl, geraten } = require('../utils/appUrl');
  const sichern = {
    APP_URL: process.env.APP_URL,
    RAILWAY_PUBLIC_DOMAIN: process.env.RAILWAY_PUBLIC_DOMAIN,
    NODE_ENV: process.env.NODE_ENV,
  };
  delete process.env.APP_URL; delete process.env.RAILWAY_PUBLIC_DOMAIN;

  process.env.NODE_ENV = 'production';
  assert.strictEqual(appUrl(), 'https://experts.phalanx.de');
  assert.strictEqual(geraten(), true, 'und es sagt, dass es rät');

  process.env.NODE_ENV = 'test';
  assert.strictEqual(appUrl(), 'http://localhost:5173', 'auf dem eigenen Rechner weiter lokal');

  process.env.APP_URL = 'https://beispiel.de/';
  assert.strictEqual(appUrl(), 'https://beispiel.de', 'Schrägstrich am Ende weg, sonst doppelt im Link');
  assert.strictEqual(geraten(), false);

  for (const [k, v] of Object.entries(sichern)) {
    if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
});

test('Alle Mailwege benutzen dieselbe Adresse', () => {
  // Die Regel stand in sieben Dateien abgeschrieben. Eine davon zu
  // ändern und die anderen zu vergessen war nur eine Frage der Zeit.
  const sichern = process.env.APP_URL;
  process.env.APP_URL = 'https://probe.phalanx.de';

  const { LOGO_URL } = require('../utils/mailLayout');
  const { APP_URL } = require('../utils/mailrechte');
  assert.strictEqual(LOGO_URL(), 'https://probe.phalanx.de/phalanx-logo.png');
  assert.strictEqual(APP_URL(), 'https://probe.phalanx.de');

  if (sichern === undefined) delete process.env.APP_URL; else process.env.APP_URL = sichern;
});

test('Das Logo darf von aussen geladen werden, die API nicht', async () => {
  /*
   * Helmet setzt auf jede Antwort Cross-Origin-Resource-Policy:
   * same-origin. Fuer das Logo ist das falsch: Die Mailvorschau laeuft
   * in einem abgeschotteten Rahmen ohne eigenen Ursprung, und ein
   * Mailprogramm laedt ohnehin von fremdem Ursprung. Deshalb stand in
   * der Vorschau ein leerer Rahmen, obwohl die Datei erreichbar war.
   */
  const bild = await fetch(`${baseUrl}/phalanx-logo.png`);
  assert.strictEqual(bild.headers.get('cross-origin-resource-policy'), 'cross-origin');

  // Die API bleibt zu. Die Lockerung gilt nur fuer Bilddateien.
  const api = await fetch(`${baseUrl}/api/health`);
  assert.notStrictEqual(api.headers.get('cross-origin-resource-policy'), 'cross-origin');
});
