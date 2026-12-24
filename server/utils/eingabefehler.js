/**
 * v1.64.0 — Die eine Stelle, die einen Zod-Fehler in einen Satz übersetzt.
 *
 * An vierzehn Stellen stand `parsed.error.errors[0].message`. In Zod 4
 * heisst dieselbe Liste `issues`, `errors` gibt es nicht mehr — vierzehn
 * Stellen, die beim Versionssprung still `undefined` zurückgegeben
 * hätten. Der Aufrufer prüft nicht nach, denn er hat ja einen Fehler;
 * herausgekommen wäre eine Fehlermeldung ohne Text.
 *
 * Deshalb hier eine Funktion statt vierzehn Zugriffe. Sie kennt beide
 * Schreibweisen, damit der nächste Sprung nichts kostet, und sie hat
 * immer einen Satz übrig, auch wenn die Liste leer ist.
 */

/** Die erste Beanstandung als Text, oder ein brauchbarer Ersatz. */
function ersterFehler(error, ersatz = 'Eingabe nicht gültig') {
  const liste = error?.issues || error?.errors || [];
  const eins = liste[0];
  if (!eins) return ersatz;

  /*
   * Das Feld dazu, wenn es eines gibt. "Erforderlich" allein hilft
   * niemandem bei einem Formular mit zwölf Feldern; "titel: Erforderlich"
   * schon. Verschachtelte Pfade werden mit Punkt verbunden, wie sie im
   * Formular heissen.
   */
  const feld = Array.isArray(eins.path) && eins.path.length ? eins.path.join('.') : null;
  const text = eins.message || ersatz;
  return feld ? `${feld}: ${text}` : text;
}

module.exports = { ersterFehler };
