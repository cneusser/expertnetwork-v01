/**
 * v1.64.0 — Die Content-Security-Policy.
 *
 * Sie sagt dem Browser, woher er Skript, Stil, Bilder und Verbindungen
 * annehmen darf. Alles andere lehnt er ab. Das ist der eine Schutz, der
 * auch dann noch greift, wenn irgendwo im Haus eine Lücke entsteht, über
 * die sich fremder Code einschleusen liesse: Er wird geladen, aber nicht
 * ausgeführt.
 *
 * Bis hierher stand in index.js `contentSecurityPolicy: false`.
 *
 * ---------------------------------------------------------------------------
 * Drei Zugeständnisse, und warum sie vertretbar sind
 *
 *   `style-src ... 'unsafe-inline'`
 *     Die Oberfläche setzt Stile über React-Eigenschaften, und daraus
 *     werden style-Attribute im HTML. Ohne dieses Zugeständnis stünde
 *     jede Seite unformatiert da. Es liesse sich mit Hashes umgehen, aber
 *     nur um den Preis, jede Stilangabe in eine CSS-Datei zu verschieben
 *     — hunderte Stellen. Eingeschleuster Stil kann Dinge verschieben
 *     und überdecken; eingeschleustes Skript kann das Konto übernehmen.
 *     Die beiden sind nicht gleich gefährlich, und `script-src` bleibt
 *     ohne dieses Zugeständnis.
 *
 *   `img-src ... https:`
 *     Bilder von überall. Grund ist die Mailvorschau in der Verwaltung:
 *     Sie zeigt das Mail-HTML in einem abgeschotteten Rahmen, der keinen
 *     eigenen Ursprung hat, und für den ist selbst das eigene Logo fremd.
 *     Genau daran scheiterte es in v1.61.3 schon einmal. Ein Bild kann
 *     keinen Code ausführen; das Risiko ist, dass ein fremder Server
 *     erfährt, dass jemand die Seite geöffnet hat.
 *
 *   `connect-src 'self'`
 *     Kein Zugeständnis, sondern der eigentliche Zahn der Regel: Selbst
 *     wenn Skript einliefe, könnte es die Daten nirgendwohin schicken.
 *
 * ---------------------------------------------------------------------------
 * Melden, bevor erzwungen wird
 *
 * Eine zu enge Regel macht Seiten weiss, und zwar erst in dem Moment, in
 * dem jemand sie aufruft, nicht beim Bauen. Deshalb hat sie zwei
 * Zustände, umgeschaltet über CSP_MODUS:
 *
 *   melden      (Vorgabe) Der Browser hält sich an nichts, meldet aber
 *               jeden Verstoss an /api/csp-bericht. Dort landet er im
 *               Protokoll. Ein paar Tage so laufen lassen, dann sieht
 *               man, was fehlt.
 *   erzwingen   Die Regel gilt. Das ist das Ziel.
 *   aus         Gar keine Regel. Für den Notfall, damit niemand einen
 *               Release zurückrollen muss, um eine weisse Seite zu
 *               beheben.
 */

/** Die Regel selbst, als Liste von Direktiven. */
const REGELN = {
  defaultSrc: ["'self'"],

  // Skript nur aus dem eigenen Haus. Kein 'unsafe-inline', kein
  // 'unsafe-eval' — hier liegt der eigentliche Wert der ganzen Regel.
  scriptSrc: ["'self'"],

  // Siehe oben: React-Stileigenschaften werden zu style-Attributen.
  styleSrc: ["'self'", "'unsafe-inline'"],

  // data: für eingebettete kleine Bilder, blob: für Vorschauen eines
  // gerade hochgeladenen Profilbilds, bevor es beim Server liegt.
  imgSrc: ["'self'", 'data:', 'blob:', 'https:'],

  // Schriften kommen aus dem eigenen Bündel, geladen wird keine.
  fontSrc: ["'self'", 'data:'],

  // Die Schnittstelle liegt unter derselben Adresse.
  connectSrc: ["'self'"],

  // Die Mailvorschau ist ein Rahmen ohne eigene Adresse (srcdoc).
  frameSrc: ["'self'"],

  // Niemand bettet diese Seite in seine ein. Schutz gegen den alten
  // Trick, eine echte Seite unsichtbar über eine gefälschte zu legen.
  frameAncestors: ["'none'"],

  // Keine Flash-Reste, keine eingebetteten Fremdinhalte.
  objectSrc: ["'none'"],

  // Ein eingeschleustes <base> würde alle relativen Pfade umbiegen.
  baseUri: ["'self'"],

  // Formulare senden nur nach Hause. Verhindert, dass ein untergeschobenes
  // Formular Eingaben an einen fremden Server schickt.
  formAction: ["'self'"],

  // Alles über https, auch wenn irgendwo ein http-Pfad stehengeblieben ist.
  upgradeInsecureRequests: [],
};

const MELDEWEG = '/api/csp-bericht';

/** melden | erzwingen | aus */
function modus() {
  const m = String(process.env.CSP_MODUS || 'melden').toLowerCase();
  return ['melden', 'erzwingen', 'aus'].includes(m) ? m : 'melden';
}

/**
 * Die Helmet-Einstellung zum gewählten Modus.
 *
 * Gibt `false` zurück, wenn die Regel aus ist — genau das, was Helmet
 * für "keine CSP" erwartet.
 */
function helmetEinstellung() {
  const m = modus();
  if (m === 'aus') return false;

  const directives = { ...REGELN };
  if (m === 'melden') {
    // Nur im Meldebetrieb: Wohin der Browser den Verstoss schickt.
    // `report-uri` ist die alte Schreibweise, `report-to` die neue;
    // beide anzugeben ist der übliche Weg, solange ältere Browser im
    // Umlauf sind.
    directives.reportUri = [MELDEWEG];
  }
  return { useDefaults: false, directives, reportOnly: m === 'melden' };
}

module.exports = { REGELN, MELDEWEG, modus, helmetEinstellung };
