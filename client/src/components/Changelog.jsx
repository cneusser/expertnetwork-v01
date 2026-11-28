/**
 * v1.62.0 — Was hinter der Versionsnummer steckt.
 *
 * Die Zahl in der Fußzeile stand jahrelang nur da. Wer wissen wollte,
 * was sich geändert hat, musste die Datei im Repository aufschlagen,
 * und genau deshalb hat es niemand getan.
 *
 * Geladen wird erst beim Klick. Die Datei hat achtundsiebzig Kilobyte
 * und wächst; sie bei jedem Seitenaufruf mitzuschleppen, damit sie
 * einmal im Quartal jemand liest, wäre die falsche Rechnung.
 */
import { useEffect, useState } from 'react';
import { api } from '../api/client';
import { APP_VERSION } from '../version';

/*
 * Ein kleiner Markdown-Leser statt einer Bibliothek.
 *
 * Der Changelog benutzt fünf Dinge: Absätze, Aufzählungen, Fettschrift,
 * Festbreitenschrift und Zwischenüberschriften mit drei Rauten. Dafür
 * eine Abhängigkeit aufzunehmen, die jede Markdown-Spielart beherrscht,
 * wäre unverhältnismäßig — und jede Bibliothek, die HTML erzeugt, wirft
 * die Frage auf, was sie sonst noch durchlässt.
 *
 * Hier entsteht kein HTML aus dem Text: Jedes Stück wird als React-Knoten
 * gebaut, also kann aus dem Changelog nichts ausbrechen, was dort einmal
 * hineingerät.
 */
function auszeichnung(text, schluessel) {
  // Fett und Festbreite, abwechselnd zerlegt. Mehr kennt der Changelog nicht.
  const teile = [];
  const muster = /(\*\*[^*]+\*\*|`[^`]+`)/g;
  let letzte = 0; let m; let i = 0;
  while ((m = muster.exec(text)) !== null) {
    if (m.index > letzte) teile.push(text.slice(letzte, m.index));
    const inhalt = m[0];
    if (inhalt.startsWith('**')) {
      teile.push(<strong key={`${schluessel}-f${i}`}>{inhalt.slice(2, -2)}</strong>);
    } else {
      teile.push(
        <code key={`${schluessel}-c${i}`} style={{
          fontFamily: 'ui-monospace,SFMono-Regular,Menlo,monospace', fontSize: '0.88em',
          background: 'var(--grey-100,#f1f3f5)', padding: '1px 4px', borderRadius: 3,
        }}>{inhalt.slice(1, -1)}</code>,
      );
    }
    letzte = m.index + inhalt.length; i += 1;
  }
  if (letzte < text.length) teile.push(text.slice(letzte));
  return teile;
}

function Abschnitt({ text }) {
  const bloecke = [];
  let absatz = [];
  let liste = [];

  const absatzSchliessen = () => {
    if (!absatz.length) return;
    const k = `p${bloecke.length}`;
    bloecke.push(
      <p key={k} style={{ margin: '0 0 12px', lineHeight: 1.55 }}>
        {auszeichnung(absatz.join(' '), k)}
      </p>,
    );
    absatz = [];
  };
  const listeSchliessen = () => {
    if (!liste.length) return;
    const k = `l${bloecke.length}`;
    bloecke.push(
      <ul key={k} style={{ margin: '0 0 12px', paddingLeft: 20, lineHeight: 1.55 }}>
        {liste.map((z, n) => <li key={`${k}-${n}`} style={{ marginBottom: 4 }}>{auszeichnung(z, `${k}-${n}`)}</li>)}
      </ul>,
    );
    liste = [];
  };

  for (const zeile of text.split('\n')) {
    const roh = zeile.trimEnd();
    if (!roh.trim()) { absatzSchliessen(); listeSchliessen(); continue; }

    const ueber = roh.match(/^###\s+(.+)$/);
    if (ueber) {
      absatzSchliessen(); listeSchliessen();
      bloecke.push(
        <h4 key={`h${bloecke.length}`} style={{
          font: '600 14px/1.3 Georgia,serif', color: 'var(--pxl-navy,#142536)', margin: '16px 0 6px',
        }}>{ueber[1]}</h4>,
      );
      continue;
    }

    const punkt = roh.match(/^\s*[-*]\s+(.+)$/);
    if (punkt) { absatzSchliessen(); liste.push(punkt[1]); continue; }

    // Fortsetzungszeile einer Aufzählung: eingerückt, aber kein neuer Punkt.
    if (liste.length && /^\s{2,}\S/.test(roh)) {
      liste[liste.length - 1] += ` ${roh.trim()}`;
      continue;
    }

    listeSchliessen();
    absatz.push(roh.trim());
  }
  absatzSchliessen(); listeSchliessen();
  return <>{bloecke}</>;
}

export default function Changelog({ onSchliessen }) {
  const [daten, setDaten] = useState(null);
  const [fehler, setFehler] = useState('');
  const [alle, setAlle] = useState(false);

  useEffect(() => {
    let abgebrochen = false;
    api.get(`/api/changelog${alle ? '?alle=1' : ''}`)
      .then((d) => { if (!abgebrochen) setDaten(d); })
      .catch((e) => { if (!abgebrochen) setFehler(e.message); });
    return () => { abgebrochen = true; };
  }, [alle]);

  // Escape schließt. Wer einen Dialog öffnet, um kurz etwas nachzulesen,
  // will ihn nicht mit der Maus suchen müssen.
  useEffect(() => {
    const auf = (e) => { if (e.key === 'Escape') onSchliessen(); };
    window.addEventListener('keydown', auf);
    return () => window.removeEventListener('keydown', auf);
  }, [onSchliessen]);

  return (
    <div
      onClick={onSchliessen}
      style={{
        position: 'fixed', inset: 0, background: 'rgba(15,42,74,0.45)', zIndex: 1000,
        display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20,
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        role="dialog" aria-modal="true" aria-label="Änderungen"
        style={{
          background: '#fff', borderRadius: 8, width: 'min(760px,100%)', maxHeight: '86vh',
          display: 'flex', flexDirection: 'column', boxShadow: '0 20px 60px rgba(15,42,74,0.3)',
        }}
      >
        <div style={{ padding: '20px 26px 14px', borderBottom: '1px solid var(--grey-200,#e3e6ea)' }}>
          <h2 style={{ font: '700 20px/1.25 Georgia,serif', color: 'var(--pxl-navy,#142536)', margin: 0 }}>
            Was sich geändert hat
          </h2>
          <p style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--grey-500,#5a6472)' }}>
            Aktuell läuft {APP_VERSION}.
            {daten && !daten.vollstaendig && ` Die letzten ${daten.eintraege.length} von ${daten.gesamt} Einträgen.`}
          </p>
        </div>

        <div style={{ padding: '18px 26px', overflowY: 'auto', fontSize: 14, color: 'var(--grey-800,#1f2d3d)' }}>
          {fehler && <p style={{ color: 'var(--rot,#b4232a)' }}>{fehler}</p>}
          {!daten && !fehler && <p style={{ color: 'var(--grey-500,#5a6472)' }}>Wird geladen …</p>}

          {daten?.eintraege.map((e) => (
            <section key={e.version} style={{ marginBottom: 26 }}>
              <h3 style={{
                font: '700 16px/1.3 Georgia,serif', color: 'var(--pxl-navy,#142536)',
                margin: '0 0 2px', display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap',
              }}>
                <span style={{
                  font: '600 12px/1 ui-monospace,SFMono-Regular,Menlo,monospace',
                  color: 'var(--pxl-gold,#c9a96e)', letterSpacing: '0.04em',
                }}>{e.version}</span>
                <span>{e.titel}</span>
              </h3>
              <div style={{ borderTop: '2px solid var(--pxl-gold,#c9a96e)', width: 34, margin: '8px 0 12px' }} />
              <Abschnitt text={e.text} />
            </section>
          ))}

          {daten && !daten.vollstaendig && (
            <button
              onClick={() => { setDaten(null); setAlle(true); }}
              style={{
                background: 'none', border: '1px solid var(--grey-300,#cdd3da)', borderRadius: 5,
                padding: '8px 14px', cursor: 'pointer', fontSize: 13, color: 'var(--grey-700,#3a4654)',
              }}
            >
              Ältere Einträge zeigen ({daten.gesamt - daten.eintraege.length} weitere)
            </button>
          )}
        </div>

        <div style={{ padding: '12px 26px', borderTop: '1px solid var(--grey-200,#e3e6ea)', textAlign: 'right' }}>
          <button onClick={onSchliessen} style={{
            background: 'var(--pxl-navy,#142536)', color: '#fff', border: 'none', borderRadius: 5,
            padding: '9px 20px', cursor: 'pointer', fontSize: 14,
          }}>Schließen</button>
        </div>
      </div>
    </div>
  );
}
