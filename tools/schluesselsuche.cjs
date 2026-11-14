/**
 * Suche nach Zugangsdaten im Arbeitsverzeichnis (v6.144.0).
 *
 * Anlass: Apiiro fand im November 2026 in oeffentlichen GitHub-Depots ueber
 * 104.000 Kopien der Datei `.claude/settings.local.json`, in rund 1.100
 * davon echte Zugangsdaten. Die Ursache ist unspektakulaer und genau
 * deshalb gefaehrlich: Ein Programmierhelfer merkt sich freigegebene
 * Befehle, und stand in so einem Befehl ein Passwort, steht es danach in
 * der Datei. Gitleaks und TruffleHog uebersahen 215 dieser Dateien, weil
 * ein Passwort mitten in einer Befehlszeile nicht aussieht wie ein
 * Schluessel in einer Konfiguration.
 *
 * Diese Suche ersetzt kein solches Werkzeug. Sie beantwortet eine engere
 * Frage, die sich vor jedem Push stellt: Steht in dem, was gleich
 * hinausgeht, etwas, das drinbleiben muss?
 *
 * Aufruf: `npm run sicherheitscheck` (im Serverordner oder in der Wurzel).
 * Rueckgabe 1, wenn etwas gefunden wurde; damit laesst sie sich in einen
 * Haken vor dem Commit haengen.
 *
 * Was sie bewusst NICHT tut: Sie zeigt den gefundenen Wert nicht an. Ein
 * Pruefwerkzeug, das Schluessel in die Konsole schreibt, verteilt sie in
 * jedes Protokoll, das diese Konsole mitschneidet.
 */
const fs = require('fs');
const path = require('path');

// Ordner, die nie durchsucht werden: fremder Code und erzeugte Dateien.
const AUS = new Set(['node_modules', '.git', 'dist', 'coverage', 'build',
  'import-daten', '.cache', 'data',
  // Erzeugte Ausgaben (v6.147.1). Sie enthalten denselben Quelltext noch
  // einmal, und jeder Fund darin ist ein zweiter Fund derselben Stelle.
  '.next', '.nuxt', '.svelte-kit', '.turbo', 'out', 'vendor', 'target',
  '.venv', '__pycache__']);

// Dateien, die es im Depot gar nicht geben darf.
const VERBOTEN = [
  ['.env', 'Umgebungsdatei mit echten Werten'],
  ['settings.local.json', 'Konfiguration eines Programmierhelfers (Apiiro-Fund 11/2026)'],
  ['.mcp.json', 'Konfiguration von Werkzeugservern, enthaelt oft Tokens'],
  ['id_rsa', 'privater SSH-Schluessel'],
  ['.netrc', 'Zugangsdaten fuer Netzdienste'],
];

// Muster, die auf ein Geheimnis im Text hindeuten. Jeder Treffer wird
// gemeldet, nicht gezeigt.
const MUSTER = [
  [/\bAKIA[0-9A-Z]{16}\b/, 'AWS-Zugriffsschluessel'],
  [/\bgh[pousr]_[A-Za-z0-9]{36,}\b/, 'GitHub-Token'],
  [/\bsk-[A-Za-z0-9]{32,}\b/, 'API-Schluessel (OpenAI-Form)'],
  [/\bsk-ant-[A-Za-z0-9_-]{20,}\b/, 'Anthropic-Schluessel'],
  [/\bre_[A-Za-z0-9]{20,}\b/, 'Resend-Schluessel'],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, 'privater Schluessel (PEM)'],
  [/\bpostgres(ql)?:\/\/[^:\s]+:[^@\s]{6,}@/, 'Datenbank-URL mit Passwort'],
  [/\b(mysql|mongodb(\+srv)?|redis|amqp):\/\/[^:\s]+:[^@\s]{6,}@/, 'Verbindungs-URL mit Passwort'],
  [/\bxox[baprs]-[A-Za-z0-9-]{10,}\b/, 'Slack-Token'],
  // Ein Passwort, das in einer Befehlszeile steht: genau der Fall, den die
  // bekannten Werkzeuge uebersehen haben. Seit v6.147.1 nur noch, wenn in
  // derselben Zeile auch ein Befehl steht, der so ein Argument kennt:
  // Sonst meldet die Suche jedes deutsche Wort mit Bindestrich, und eine
  // Suche, die staendig falschen Alarm gibt, wird nicht mehr gelesen.
  [/\b(mysql|mysqldump|mariadb|psql|pg_dump|redis-cli|smbclient|rsync|curl|wget|ssh|scp|sshpass|docker|mongo|influx)\b[^\n]{0,80}\s-p[A-Za-z0-9!@#$%^&*_-]{8,}\b/,
    'Passwort in einer Befehlszeile (-p…)'],
  [/\bPGPASSWORD=[^\s'"]{6,}/, 'Datenbankpasswort in einer Befehlszeile'],
  [/\b(password|passwort|secret|token|api[_-]?key)\s*[:=]\s*['"][^'"\s]{12,}['"]/i,
    'Zugangsdatum im Quelltext'],
];

// Stellen, an denen ein Treffer erlaubt ist: Beispiele, Prueflisten, diese
// Datei selbst. Ohne diese Liste meldet die Suche sich selbst.
const ERLAUBT = [
  /\.env\.example$/,
  /lib[/\\]schluesselsuche\.js$/,
  /test[/\\]/,
  /CHANGELOG\.md$/,
  /docs[/\\]/,
  /package-lock\.json$/,
];

const TEXTENDUNGEN = new Set(['.js', '.jsx', '.mjs', '.cjs', '.json', '.md', '.yml',
  '.yaml', '.sh', '.env', '.txt', '.sql', '.py', '.html', '.css', '.toml', '.ini']);

function* dateien(wurzel, tiefe = 0) {
  if (tiefe > 12) return;
  let eintraege;
  try { eintraege = fs.readdirSync(wurzel, { withFileTypes: true }); } catch { return; }
  for (const e of eintraege) {
    const voll = path.join(wurzel, e.name);
    if (e.isDirectory()) {
      if (AUS.has(e.name)) continue;
      yield* dateien(voll, tiefe + 1);
    } else if (e.isFile()) {
      yield voll;
    }
  }
}

/**
 * @param {string} wurzel Verzeichnis, das geprueft wird
 * @returns {{funde: Array<{datei: string, grund: string, zeile: number|null}>, geprueft: number}}
 */
function pruefen(wurzel) {
  const funde = [];
  let geprueft = 0;

  for (const voll of dateien(wurzel)) {
    const rel = path.relative(wurzel, voll);
    const basis = path.basename(voll);

    // Beispiel- und Vorlagendateien sind der erlaubte Weg, eine
    // Umgebungsdatei zu dokumentieren, und keine Fundstelle.
    const vorlage = /\.(example|sample|template|dist|beispiel|muster|vorlage|tpl)$/i.test(basis);
    if (!vorlage) {
      for (const [name, grund] of VERBOTEN) {
        if (basis === name || basis.startsWith(`${name}.`)) {
          funde.push({ datei: rel, grund, zeile: null });
        }
      }
    }
    if (ERLAUBT.some((r) => r.test(rel))) continue;
    if (!TEXTENDUNGEN.has(path.extname(voll)) && basis !== '.env') continue;

    let inhalt;
    try {
      const stat = fs.statSync(voll);
      if (stat.size > 2 * 1024 * 1024) continue;
      inhalt = fs.readFileSync(voll, 'utf8');
    } catch { continue; }
    geprueft += 1;

    const zeilen = inhalt.split(/\r?\n/);
    for (let i = 0; i < zeilen.length; i += 1) {
      for (const [regel, grund] of MUSTER) {
        if (regel.test(zeilen[i])) {
          funde.push({ datei: rel, grund, zeile: i + 1 });
          break;
        }
      }
    }
  }
  return { funde, geprueft };
}

if (require.main === module) {
  const wurzel = process.argv[2] || path.join(__dirname, '..');
  const { funde, geprueft } = pruefen(path.resolve(wurzel));
  if (!funde.length) {
    console.log(`[SCHLUESSELSUCHE] ${geprueft} Dateien geprueft, nichts gefunden.`);
    process.exit(0);
  }
  console.error(`[SCHLUESSELSUCHE] ${funde.length} Stelle(n) zum Nachsehen (${geprueft} Dateien geprueft):`);
  for (const f of funde) {
    console.error(`  - ${f.datei}${f.zeile ? `:${f.zeile}` : ''} — ${f.grund}`);
  }
  console.error('Der Wert wird bewusst nicht angezeigt. Bitte selbst nachsehen und,');
  console.error('falls es ein echter Schluessel ist, ihn ersetzen statt nur zu loeschen:');
  console.error('Was einmal gepusht war, bleibt im Verlauf und in Kopien stehen.');
  process.exit(1);
}

module.exports = { pruefen, MUSTER, VERBOTEN };
