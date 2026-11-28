/**
 * v1.61.2 — Die eine Stelle, an der steht, wo die Anwendung wohnt.
 *
 * Jeder Link, der das Haus verlässt, braucht eine vollständige Adresse:
 * Bestätigungslinks, Abmeldelinks, Profillinks, das Logo in der Mail.
 * Ein relativer Pfad ist in einer Mail wertlos, denn ein Mailprogramm hat
 * keine Seite, gegen die es ihn auflösen könnte.
 *
 * Die Regel stand bisher in sieben Dateien, jedes Mal abgeschrieben, und
 * jedes Mal mit demselben Rückfall auf `http://localhost:5173`. Das ist
 * im Entwicklungsrechner richtig und im Betrieb eine Katastrophe: Steht
 * weder APP_URL noch RAILWAY_PUBLIC_DOMAIN, dann zeigt der Abmeldelink
 * in einer Rundmail an hunderte Empfänger auf deren eigenen Rechner.
 * Niemand merkt es beim Schreiben, alle merken es nach dem Versand.
 *
 * Deshalb hängt der Rückfall jetzt an NODE_ENV: Im Betrieb die bekannte
 * Adresse, sonst der Entwicklungsserver. Und beim Start eine Warnung,
 * damit die Vermutung nicht stillschweigend zur Tatsache wird.
 */
const PRODUKTION = 'https://experts.phalanx.de';
const ENTWICKLUNG = 'http://localhost:5173';

function appUrl() {
  if (process.env.APP_URL) return process.env.APP_URL.replace(/\/+$/, '');
  if (process.env.RAILWAY_PUBLIC_DOMAIN) return `https://${process.env.RAILWAY_PUBLIC_DOMAIN}`;
  return process.env.NODE_ENV === 'production' ? PRODUKTION : ENTWICKLUNG;
}

/** Ist die Adresse geraten oder gesetzt? Für die Startmeldung. */
function geraten() {
  return !process.env.APP_URL && !process.env.RAILWAY_PUBLIC_DOMAIN;
}

module.exports = { appUrl, geraten, PRODUKTION, ENTWICKLUNG };
