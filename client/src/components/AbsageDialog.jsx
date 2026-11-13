/**
 * v1.52.0 — Der Moment, in dem jemand aus einem Projekt fällt.
 *
 * Er kommt, sobald du einen Kandidaten in der Pipeline auf "abgelehnt"
 * stellst. Bis hierher passierte an dieser Stelle nichts: Der Stand änderte
 * sich, der Kandidat sah ihn in seiner Projektliste, und geschrieben hatte
 * ihm niemand. Patrick Scheerer hat genau das zurückgemeldet.
 *
 * Drei Wege hinaus, und keiner davon ist "Fenster zu und vergessen":
 *
 *   Absage schicken      der kurze Text, so wie er dasteht
 *   Etwas ergänzen       derselbe Text mit deinem Absatz davor
 *   Ich sage selbst ab   keine Mail, aber von der Liste runter
 *
 * Der Text steht vollständig da, bevor du klickst. Eine Nachricht
 * abzuschicken, ohne gesehen zu haben, was drinsteht, würde ich selbst
 * nicht wollen.
 */
import { useState } from 'react';
import { api } from '../api/client';

export default function AbsageDialog({ appId, faellig, onFertig }) {
  const [zusatz, setZusatz] = useState('');
  const [offen, setOffen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [fehler, setFehler] = useState('');

  if (!faellig) return null;

  const schicken = async (mitZusatz) => {
    setBusy(true); setFehler('');
    try {
      const d = await api.post(`/api/projects/funnel/${appId}/absage`,
        mitZusatz && zusatz.trim() ? { zusatz: zusatz.trim() } : {});
      onFertig(d.message);
    } catch (e) { setFehler(e.message); } finally { setBusy(false); }
  };

  const selbst = async () => {
    setBusy(true); setFehler('');
    try {
      const d = await api.post(`/api/projects/funnel/${appId}/absage-selbst`);
      onFertig(d.message);
    } catch (e) { setFehler(e.message); } finally { setBusy(false); }
  };

  return (
    <div style={{
      position: 'fixed', inset: 0, background: 'rgba(15,42,74,0.45)', zIndex: 1000,
      display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20,
    }}>
      <div className="card" style={{ maxWidth: 620, width: '100%', maxHeight: '88vh', overflowY: 'auto' }}>
        <span className="pxl-kicker">Absage</span>
        <h3 style={{ margin: '4px 0 10px' }}>
          {faellig.person} ist raus. Soll ich absagen?
        </h3>

        {fehler && <div className="msg msg-error">{fehler}</div>}

        {/* Ohne Mailadresse gibt es nichts zu entscheiden. Das sagen wir,
            statt einen Knopf anzubieten, der dann scheitert. */}
        {!faellig.hat_mail ? (
          <>
            <p className="muted">
              Für {faellig.person} ist keine Mailadresse hinterlegt. Diese Absage geht
              nur persönlich.
            </p>
            <div style={{ display: 'flex', gap: 8, marginTop: 14, flexWrap: 'wrap' }}>
              <button type="button" className="btn" style={{ width: 'auto', padding: '8px 16px', marginBottom: 0 }}
                disabled={busy} onClick={selbst}>Habe ich erledigt</button>
              <button type="button" className="tab" onClick={() => onFertig(null)}>Später</button>
            </div>
          </>
        ) : (
          <>
            <p className="muted" style={{ fontSize: 13, marginBottom: 10 }}>
              Betreff: {faellig.betreff}
            </p>
            <div style={{
              background: 'rgba(20,37,54,.04)', border: '1px solid rgba(20,37,54,.12)',
              borderRadius: 6, padding: 12, fontSize: 13.5, whiteSpace: 'pre-line',
            }}>
              {zusatz.trim() ? faellig.text.replace(/\n\nDanke, dass du/, `\n\n${zusatz.trim()}\n\nDanke, dass du`) : faellig.text}
            </div>

            {!offen ? (
              <button type="button" className="tab" style={{ marginTop: 10, padding: 0 }}
                onClick={() => setOffen(true)}>Etwas ergänzen …</button>
            ) : (
              <div className="field" style={{ marginTop: 12 }}>
                <label style={{ fontSize: 13 }}>
                  Dein Absatz <span className="muted">kommt oben in den Text</span>
                </label>
                <textarea rows={3} value={zusatz} maxLength={1000}
                  onChange={(e) => setZusatz(e.target.value)}
                  placeholder="Der Kunde hat sich für ein Profil mit mehr Erfahrung im Maschinenbau entschieden. Ich melde mich, sobald …" />
              </div>
            )}

            <div style={{ display: 'flex', gap: 8, marginTop: 16, flexWrap: 'wrap', alignItems: 'center' }}>
              <button type="button" className="btn" style={{ width: 'auto', padding: '8px 16px', marginBottom: 0 }}
                disabled={busy} onClick={() => schicken(true)}>
                {busy ? 'Schickt …' : 'Absage schicken'}
              </button>
              <button type="button" className="tab" disabled={busy} onClick={selbst}>
                Ich sage selbst ab
              </button>
              <button type="button" className="tab" style={{ color: 'var(--muted)' }}
                disabled={busy} onClick={() => onFertig(null)}>Später</button>
            </div>

            {/* "Später" ist kein Hintertürchen: Der Kandidat bleibt in deiner
                Liste der offenen Absagen, und seine Projektliste zeigt
                weiter "in Prüfung" statt der Absage. */}
            <p className="muted" style={{ fontSize: 12, marginTop: 10, marginBottom: 0 }}>
              Bis die Absage raus ist, sieht {faellig.person.split(' ')[0]} in seiner
              Projektliste „In Prüfung“ — nicht die Absage. Offene Absagen stehen auf
              deinem Dashboard.
            </p>
          </>
        )}
      </div>
    </div>
  );
}
