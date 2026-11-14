/**
 * v1.33.0 — Wann ist eine Verfügbarkeitsangabe wirklich überholt?
 *
 * Bis hierher galt eine einzige Regel: Bestätigung älter als 14 Tage, also
 * nachfragen. Was in der Angabe stand, wertete niemand aus. Ein Experte, der
 * "verfügbar ab 1.10." gemeldet hatte, bekam deshalb alle zwei Wochen dieselbe
 * Frage, obwohl seine Aussage unverändert galt und er nichts Neues sagen konnte.
 * Fünf identische Bestätigungen in einer Akte sind kein Pflegezustand, sondern
 * ein Konstruktionsfehler.
 *
 * Die neue Regel fragt nicht nach Kalender, sondern nach Aussagewert: Eine
 * Angabe ist so lange gültig, wie sie etwas über die Gegenwart aussagt.
 *
 *   ab_datum, Datum in der Zukunft
 *     Die Aussage steht und ändert sich bis dahin nicht. Wir fragen eine Woche
 *     vor dem Termin, denn dann wird die Frage interessant: bleibt es dabei?
 *
 *   ab_datum, Datum erreicht oder vorbei
 *     Die Aussage ist eingelöst und beantwortet die Gegenwart nicht mehr. Ob er
 *     jetzt wirklich frei ist, weiß nur er. Also fragen.
 *
 *   sofort, teilweise
 *     Sagt etwas über heute und altert entsprechend schnell.
 *
 *   ausgebucht
 *     Ändert sich selten und stimmt meist über Wochen, also das Anderthalbfache
 *     des gewählten Rhythmus. Sonst fragt man Menschen etwas, das sie gerade
 *     erst beantwortet haben.
 *
 * Über allem ein Deckel. Auch eine Angabe mit einem Datum weit in der Zukunft
 * darf nicht dazu führen, dass ein Profil ein Jahr lang unberührt bleibt.
 *
 * ----------------------------------------------------------------------------
 * v1.53.0 — Der Grundtakt war zu schnell, und niemand hatte ihn je geprüft.
 *
 * Vierzehn Tage standen hier, seit es die Datei gibt. Gregor hat sie als
 * erster zu Ende gedacht: "Alle 14 Tage ist mir zu häufig. Ich schlage vor,
 * alle 8-12 Wochen abzufragen. Falls sich die Kadenz nicht anpassen lässt,
 * melde ich mich von diesen Mails ab."
 *
 * Er hat recht, und die Drohung ist die ernstere Hälfte: Ein Experte ohne
 * bestätigte Verfügbarkeit ist einer, den man keinem Kunden vorlegt. Eine zu
 * häufige Frage kostet also genau das, was sie sichern sollte.
 *
 * Der Grundtakt ist jetzt 56 Tage, und jeder kann für sich 28, 56 oder 84
 * wählen. Die Zahl steht nicht mehr allein in dieser Datei, sondern kommt vom
 * Profil — das ist der eigentliche Umbau. Die Logik darüber bleibt, wie sie
 * seit v1.33.0 ist: Was eine Angabe aussagt, zählt mehr als ihr Alter.
 */
const TAG = 24 * 60 * 60 * 1000;

/**
 * Der Grundtakt, wenn niemand etwas anderes gewählt hat: acht Wochen.
 *
 * Das untere Ende dessen, worum Gregor gebeten hat. Zwölf wären ihm lieber
 * gewesen, aber eine elf Wochen alte Verfügbarkeitsangabe hilft bei einer
 * konkreten Anfrage niemandem mehr — dann rufst du doch an, und die Abfrage
 * hat nichts gespart. Wer zwölf will, stellt sie selbst ein.
 */
const STANDARD_TAGE = 56;

/** Was ein Experte wählen kann. Drei Stufen, keine freie Zahl. */
const WAHL_TAGE = [28, 56, 84];

const VORLAUF_TAGE = 7;   // so lange vor dem genannten Datum fragen wir nach

/**
 * Wie lange nach einer Meldung mindestens Ruhe ist.
 *
 * Nur für den Fall "verfügbar ab Datum": Wer heute "ab übermorgen" meldet,
 * soll nicht morgen schon gefragt werden. Vierzehn Tage, unabhängig vom
 * Grundtakt — und genau das ist der Punkt.
 *
 * Als der Grundtakt bei 14 Tagen lag, stand hier nichts: Die Regel nahm
 * einfach den späteren von Vorlauf und Grundtakt. Mit acht Wochen Grundtakt
 * kippt das ins Gegenteil — wer "ab in 30 Tagen" meldet, würde erst nach 56
 * Tagen gefragt, also 26 Tage nachdem seine Angabe fällig wurde. Der Test
 * hat es gefunden, bevor es jemand gemerkt hätte.
 */
const MINDESTRUHE_TAGE = 14;

/**
 * Den gültigen Rhythmus einer Person bestimmen.
 *
 * Alles, was nicht in der Liste steht, fällt auf den Standard zurück: ein
 * krummer Wert aus einer alten Zeile oder einem fremden Import soll nicht
 * dazu führen, dass jemand nie wieder gefragt wird.
 */
function rhythmusVon(experte) {
  const gewaehlt = Number(experte?.rhythmus_tage);
  return WAHL_TAGE.includes(gewaehlt) ? gewaehlt : STANDARD_TAGE;
}

/**
 * Die Fristen je Status, abgeleitet vom Rhythmus.
 *
 * "ausgebucht" bekommt das Anderthalbfache: Wer gerade im Mandat steckt,
 * weiß selbst am besten, dass er nicht frei ist, und hat an der Frage am
 * wenigsten. Der Deckel ist das Doppelte, mindestens aber 90 Tage — er soll
 * bremsen, nicht die Wahl des Experten aushebeln.
 */
function fristen(tage = STANDARD_TAGE) {
  return {
    sofort: tage, teilweise: tage, ab_datum: tage,
    ausgebucht: Math.round(tage * 1.5),
    deckel: Math.max(90, tage * 2),
  };
}

const alsDatum = (wert) => {
  if (!wert) return null;
  const d = new Date(wert);
  return Number.isNaN(d.getTime()) ? null : d;
};

/**
 * Wann sollte die nächste Nachfrage frühestens raus?
 * Liefert ein Date, oder null wenn es gar keine Angabe gibt (dann sofort).
 */
function naechsteNachfrage(avail, experte = null) {
  const bestaetigt = alsDatum(avail?.confirmed_at) || alsDatum(avail?.created_at);
  if (!avail || !bestaetigt) return null; // nie etwas gemeldet, also fällig

  const takt = fristen(rhythmusVon(experte));
  const frist = takt[avail.status] ?? takt.sofort;
  const nachFrist = new Date(bestaetigt.getTime() + frist * TAG);
  const deckel = new Date(bestaetigt.getTime() + takt.deckel * TAG);

  if (avail.status === 'ab_datum') {
    const ab = alsDatum(avail.ab_datum);
    if (ab) {
      const kurzDavor = new Date(ab.getTime() - VORLAUF_TAGE * TAG);
      // Eine Woche vor dem genannten Datum, aber nicht gleich am Tag nach der
      // Meldung. Die Mindestruhe hängt bewusst NICHT am Grundtakt: Sie soll
      // eine zu frühe Nachfrage verhindern, nicht eine rechtzeitige.
      const frueheste = new Date(bestaetigt.getTime() + MINDESTRUHE_TAGE * TAG);
      let ziel = kurzDavor > frueheste ? kurzDavor : frueheste;
      // Liegt das Datum schon lange hinter uns, greift der normale Takt —
      // sonst stünde die Nachfrage für immer in der Vergangenheit.
      if (ziel < bestaetigt) ziel = nachFrist;
      return ziel > deckel ? deckel : ziel;
    }
  }
  return nachFrist;
}

/** Ist eine Nachfrage fällig? */
function nachfrageFaellig(avail, jetzt = new Date(), experte = null) {
  const ziel = naechsteNachfrage(avail, experte);
  return !ziel || ziel <= jetzt;
}

/**
 * Gilt die Angabe im Sinne der Profilfrische noch?
 *
 * Wichtig, damit beides zusammenpasst: Wenn wir aus gutem Grund nicht nachfragen,
 * darf das Profil nicht gleichzeitig als "nicht bestätigt" abgewertet werden.
 * Sonst verschwindet jemand aus "Verfügbar jetzt", nur weil seine Angabe in
 * Ordnung ist. Die Reaktionsfrist von sieben Tagen bleibt wie bisher.
 */
function angabeGiltNoch(avail, jetzt = new Date(), experte = null) {
  const ziel = naechsteNachfrage(avail, experte);
  if (!ziel) return false;
  return new Date(ziel.getTime() + 7 * TAG) > jetzt;
}

/** Klartext für die Oberfläche. */
function fallgkeitText(avail, experte = null) {
  const ziel = naechsteNachfrage(avail, experte);
  if (!ziel) return 'Nachfrage fällig, es liegt noch keine Angabe vor';
  const tage = Math.ceil((ziel.getTime() - Date.now()) / TAG);
  if (tage <= 0) return 'Nachfrage fällig';
  if (tage === 1) return 'nächste Nachfrage morgen';
  return `nächste Nachfrage in ${tage} Tagen`;
}

module.exports = {
  naechsteNachfrage, nachfrageFaellig, angabeGiltNoch, fallgkeitText,
  rhythmusVon, fristen, STANDARD_TAGE, WAHL_TAGE, VORLAUF_TAGE, MINDESTRUHE_TAGE,
};
