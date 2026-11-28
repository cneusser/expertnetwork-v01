/**
 * v1.56.0 — Ein Abschnitt, der sich schließen lässt.
 *
 * Die Seiten sind über fünfzig Versionen gewachsen, und jede hat etwas
 * hinzugefügt. Das Dashboard hat heute sechs Blöcke untereinander, die
 * Expertenakte sechs Reiter mit langen Listen darin. Wer nachsehen will,
 * wann jemand zuletzt bestätigt hat, scrollt an vier Dingen vorbei, die er
 * gerade nicht braucht.
 *
 * Drei Entscheidungen, die diese Komponente trägt:
 *
 * 1. Der Zustand bleibt. Wer einen Abschnitt zuklappt, will ihn morgen
 *    nicht wieder zuklappen. Gespeichert wird im Browser des Nutzers, denn
 *    es ist seine Arbeitsweise und nicht die Sache des Servers.
 *
 * 2. Zu heißt nicht unsichtbar. Die Kopfzeile trägt eine Zusammenfassung,
 *    und zwar die eine Zahl, deretwegen man hinsieht: "4 offen",
 *    "bestätigt vor 3 Tagen", "zuletzt vor 2 Wochen". Ein zugeklappter
 *    Abschnitt, der nichts verrät, wird wieder aufgeklappt, und dann hat
 *    das Zuklappen nichts gespart.
 *
 * 3. Was drängt, steht offen. Ein Abschnitt mit `dringend` öffnet sich
 *    selbst, auch wenn er zuletzt zu war — aber nur, solange er dringend
 *    ist. Sonst hat man ihn einmal zugeklappt und erfährt nie wieder, dass
 *    eine Absage seit vier Tagen liegt.
 *
 * Bewusst nicht gebaut: eine Animation. Ein Abschnitt, der eine halbe
 * Sekunde aufgeht, ist beim dritten Mal nur noch langsam.
 */
import { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';

const SCHLUESSEL = 'pxl-abschnitt:';

/** Gemerkten Zustand lesen. Fehlt er oder klemmt der Speicher, gilt die Vorgabe. */
function gemerkt(id, vorgabe) {
  try {
    const wert = window.localStorage.getItem(SCHLUESSEL + id);
    return wert === null ? vorgabe : wert === 'offen';
  } catch {
    // Privates Fenster, gesperrter Speicher: dann eben ohne Gedächtnis.
    return vorgabe;
  }
}

function merken(id, offen) {
  try {
    window.localStorage.setItem(SCHLUESSEL + id, offen ? 'offen' : 'zu');
  } catch { /* nicht weiter schlimm */ }
}

export default function Abschnitt({
  id,                    // stabil, sonst vergisst der Browser bei jeder Änderung
  titel,
  zusammenfassung = null, // die eine Zahl, deretwegen man hinsieht
  dringend = false,       // öffnet sich selbst, solange es gilt
  standardOffen = true,
  children,
}) {
  const [offen, setOffen] = useState(() => gemerkt(id, standardOffen));
  // Merkt sich, ob wir wegen "dringend" schon einmal aufgemacht haben. Ohne
  // das würde ein dringender Abschnitt sich sofort wieder öffnen, sobald man
  // ihn zuklappt, und das wäre eine Oberfläche, die mit einem streitet.
  const warDringend = useRef(dringend);

  useEffect(() => {
    if (dringend && !warDringend.current) setOffen(true);
    warDringend.current = dringend;
  }, [dringend]);

  const umschalten = () => {
    const neu = !offen;
    setOffen(neu);
    merken(id, neu);
  };

  const Pfeil = offen ? ChevronDown : ChevronRight;

  return (
    <section className={`abschnitt-block${dringend ? ' abschnitt-dringend' : ''}`}>
      <button type="button" className="abschnitt-kopf" onClick={umschalten}
        aria-expanded={offen} aria-controls={`abschnitt-${id}`}>
        <Pfeil size={17} className="abschnitt-pfeil" aria-hidden="true" />
        <span className="abschnitt-titel">{titel}</span>
        {zusammenfassung && (
          <span className="abschnitt-zusammenfassung">{zusammenfassung}</span>
        )}
      </button>
      {/* Nicht gerendert statt nur versteckt: Die Blöcke laden Daten nach
          und zeichnen Tabellen. Was zu ist, soll auch nichts kosten. */}
      {offen && <div className="abschnitt-inhalt" id={`abschnitt-${id}`}>{children}</div>}
    </section>
  );
}
