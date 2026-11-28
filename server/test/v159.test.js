/**
 * v1.59.0 — Eine Pflichtanforderung kostet keine Punkte, sie schließt aus.
 *
 * Bis hierher zählte das Matching: Wer sieben von zehn Anforderungen
 * erfüllte, bekam 70 Prozent, egal welche drei fehlten. Ein Projekt, das
 * "Zulassung als Wirtschaftsprüfer" verlangt, hat aber keinen
 * 70-Prozent-Treffer in jemandem, der sie nicht hat.
 *
 * Die zweite Zusicherung ist genauso wichtig: Ausgeschlossene verschwinden
 * nicht. Sie stehen unten und tragen den Grund, damit man sieht, wenn eine
 * zu strenge Anforderung drei gute Leute aussortiert.
 */
const { test } = require('node:test');
const assert = require('node:assert');
const { computeMatch, deckung, alsListe } = require('../utils/matching');

const projekt = (must = [], nice = []) => ({
  must_json: JSON.stringify(must),
  nice_json: JSON.stringify(nice),
});

const match = (p, text, rest = {}) => computeMatch({
  project: p, projectSkillIds: [], expertSkillIds: [], profilText: text, ...rest,
});

/* ----------------------------- Die Pflicht ------------------------------- */

test('Wer eine Pflichtanforderung nicht belegt, ist raus', () => {
  const m = match(projekt(['Zulassung als Wirtschaftsprüfer']), 'erfahrener berater, carve-out');
  assert.strictEqual(m.ausgeschlossen, true);
  assert.strictEqual(m.score, 0);
  assert.deepStrictEqual(m.fehlende_pflicht, ['Zulassung als Wirtschaftsprüfer']);
});

test('Wer sie belegt, wird normal bewertet', () => {
  const m = match(projekt(['Zulassung als Wirtschaftsprüfer']),
    'wirtschaftsprüfer mit zulassung seit 2015');
  assert.strictEqual(m.ausgeschlossen, false);
  assert.ok(m.score > 0);
  assert.match(m.begruendung, /alle 1 Pflichtanforderungen belegt/);
});

test('Eine von drei fehlt und reicht zum Ausschluss', () => {
  const m = match(
    projekt(['Carve-out-Erfahrung', 'Maschinenbau', 'Zulassung als Wirtschaftsprüfer']),
    'carve-out spezialist im maschinenbau',
  );
  assert.strictEqual(m.ausgeschlossen, true);
  assert.strictEqual(m.fehlende_pflicht.length, 1, 'nur die eine fehlt');
  assert.strictEqual(m.pflicht.erfuellt.length, 2, 'die anderen beiden stehen trotzdem da');
});

test('Ohne Pflichtanforderungen bleibt alles beim Alten', () => {
  const m = match(projekt([], []), 'irgendein profil');
  assert.strictEqual(m.ausgeschlossen, false);
  assert.ok(!/Pflicht/.test(m.begruendung));
});

test('Ohne Profiltext wird nichts behauptet', () => {
  // Wenn wir nichts zum Prüfen haben, schließen wir auch niemanden aus.
  // Eine Behauptung ohne Grundlage wäre schlimmer als keine Prüfung.
  const m = computeMatch({
    project: projekt(['Zulassung als Wirtschaftsprüfer']),
    projectSkillIds: [], expertSkillIds: [],
  });
  assert.strictEqual(m.ausgeschlossen, false);
  assert.deepStrictEqual(m.fehlende_pflicht, []);
});

/* ------------------------------- Die Kür --------------------------------- */

test('Die Kür verschiebt den Score, entscheidet aber nicht', () => {
  const ohne = match(projekt(['Maschinenbau'], ['SAP', 'Englisch']), 'maschinenbau');
  const mit = match(projekt(['Maschinenbau'], ['SAP', 'Englisch']), 'maschinenbau, sap, englisch');

  assert.strictEqual(ohne.ausgeschlossen, false, 'fehlende Kür schließt nie aus');
  assert.ok(mit.score > ohne.score, 'sie ist aber etwas wert');
  assert.ok(mit.score - ohne.score <= 10, 'höchstens zehn Punkte');
});

test('Die Kür wird benannt, erfüllt wie unerfüllt', () => {
  const m = match(projekt(['Maschinenbau'], ['SAP', 'Englisch']), 'maschinenbau, sap');
  assert.deepStrictEqual(m.kuer.erfuellt, ['SAP']);
  assert.deepStrictEqual(m.kuer.fehlend, ['Englisch']);
  assert.match(m.begruendung, /Kür 1\/2/);
});

/* --------------------------- Die Worterkennung --------------------------- */

test('Der Bindestrich trennt, er verbindet nicht', () => {
  /*
   * "Carve-out-Erfahrung" muss zu "carve" und "out" werden. Sonst sucht
   * man im Profil nach genau dieser Zeichenkette und findet sie nie,
   * obwohl "Carve-out" dort steht. Das ist mir im ersten Probelauf
   * passiert.
   */
  const d = deckung(['Carve-out-Erfahrung'], 'carve-out spezialist');
  assert.deepStrictEqual(d.treffer, ['Carve-out-Erfahrung']);
});

test('Kurze Fachbegriffe fallen nicht durch', () => {
  // SAP, ERP, M&A, CRO, IFRS — drei Zeichen, und genau die sagen am
  // meisten. Die erste Fassung hatte eine Grenze von vier.
  for (const [anforderung, profil] of [
    ['SAP-Kenntnisse', 'sap s/4hana'],
    ['ERP-Einführung', 'erp-projekte'],
    ['IFRS', 'abschluss nach ifrs'],
  ]) {
    assert.deepStrictEqual(deckung([anforderung], profil).treffer, [anforderung], anforderung);
  }
});

test('Füllwörter belegen nichts', () => {
  // Ohne Füllwortliste würde "Erfahrung im Maschinenbau" schon durch das
  // Wort "Erfahrung" im Profil als belegt gelten — und dann belegt jede
  // Anforderung sich selbst.
  assert.deepStrictEqual(
    deckung(['Erfahrung im Maschinenbau'], 'langjährige erfahrung im handel').luecken,
    ['Erfahrung im Maschinenbau'],
  );
});

test('Kurze Funktionswörter auch nicht', () => {
  // "als" hat drei Zeichen und steht in jedem Text.
  assert.deepStrictEqual(
    deckung(['Zulassung als Wirtschaftsprüfer'], 'ich arbeite als berater').luecken,
    ['Zulassung als Wirtschaftsprüfer'],
  );
});

/* ------------------------------ Die Hülle -------------------------------- */

test('Kaputte JSON-Spalten werfen nicht, sie sind leer', () => {
  assert.deepStrictEqual(alsListe('{kaputt'), []);
  assert.deepStrictEqual(alsListe(null), []);
  assert.deepStrictEqual(alsListe('"kein array"'), []);
  assert.deepStrictEqual(alsListe(['a', 'b']), ['a', 'b']);
});

test('Der Score bleibt in seinen Grenzen', () => {
  const m = match(
    projekt(['Maschinenbau'], ['SAP', 'Englisch', 'Französisch']),
    'maschinenbau sap englisch französisch',
    { freshnessScore: 100, latestAvail: { status: 'sofort' }, latestRate: { satz_von_eur: 1000 } },
  );
  assert.ok(m.score <= 100, `Score war ${m.score}`);
  assert.ok(m.score >= 0);
});

test('Die Aufschlüsselung nennt die Kür nur, wenn es eine gibt', () => {
  assert.strictEqual(match(projekt(['X']), 'x').breakdown.kuer, null);
  assert.strictEqual(match(projekt(['X'], ['SAP']), 'x sap').breakdown.kuer, 100);
});
