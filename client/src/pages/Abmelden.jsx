/**
 * v1.61.0 — Abmelden, in Stufen.
 *
 * Die Seite, auf der jemand landet, der in einer Mail auf "keine
 * Rundmails mehr" oder "austragen" geklickt hat. Kein Login: Wer
 * abbestellen will, soll nicht erst sein Passwort suchen.
 *
 * Die drei Stufen stehen nebeneinander, und die mildeste steht oben.
 * Gregor wollte im November weniger Mails und drohte mit Abmeldung, weil
 * es nur alles oder nichts gab. Wer hier landet, soll sehen, dass er
 * nicht gehen muss, um Ruhe zu haben.
 */
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../api/client';
import Logo from '../components/Logo';
import LegalFooter from '../components/LegalFooter';

export default function Abmelden() {
  const [params] = useSearchParams();
  const k = params.get('k');
  const direktLoeschen = params.get('loeschen') === '1';

  const [stand, setStand] = useState(null);
  const [fehler, setFehler] = useState('');
  const [fertig, setFertig] = useState('');
  const [busy, setBusy] = useState(false);
  const [loeschBestaetigung, setLoeschBestaetigung] = useState(direktLoeschen);

  useEffect(() => {
    api.get(`/api/public/abmelden/${encodeURIComponent(k || '')}`)
      .then(setStand).catch((e) => setFehler(e.message));
  }, [k]);

  const tun = async (was) => {
    setBusy(true);
    try {
      const d = await api.post(`/api/public/abmelden/${k}`, { was });
      setFertig(d.message);
    } catch (e) { setFehler(e.message); } finally { setBusy(false); }
  };

  return (
    <div className="auth-wrap">
      <div style={{ maxWidth: 580, margin: '0 auto', padding: '32px 20px 60px' }}>
        <Logo variante="dunkel" form="stapel" />

        {fehler && <div className="msg msg-error" style={{ marginTop: 20 }}>{fehler}</div>}
        {fertig && (
          <div className="msg msg-success" style={{ marginTop: 20 }}>
            {fertig}
            <p style={{ marginTop: 10, marginBottom: 0, fontSize: 13 }}>
              <a href="https://phalanx.de">Zu phalanx.de</a>
            </p>
          </div>
        )}

        {stand && !fertig && (
          <>
            <h1 style={{ marginTop: 24 }}>Hallo {stand.vorname}</h1>

            {stand.loeschung_angefragt ? (
              <p className="sub">
                Deine Löschung ist bei uns angefragt und in Arbeit. Du hörst von uns,
                sobald sie erledigt ist.
              </p>
            ) : !loeschBestaetigung ? (
              <>
                <p className="sub">
                  Was sollen wir ändern? Du musst nicht gehen, um Ruhe zu haben.
                </p>

                <div className="card" style={{ marginTop: 18 }}>
                  <h3 style={{ marginTop: 0 }}>Keine Rundmails mehr</h3>
                  <p style={{ fontSize: 14 }}>
                    Projektanfragen und die Frage nach deiner Verfügbarkeit bekommst du
                    weiter. Nur die Neuigkeiten entfallen.
                  </p>
                  {stand.rundmails ? (
                    <button type="button" className="btn" style={{ width: 'auto', padding: '9px 18px', marginBottom: 0 }}
                      disabled={busy} onClick={() => tun('rundmail')}>Keine Rundmails mehr</button>
                  ) : (
                    <p className="muted" style={{ fontSize: 13, marginBottom: 0 }}>
                      Schon abgemeldet.{' '}
                      <button type="button" className="tab" style={{ padding: 0 }}
                        disabled={busy} onClick={() => tun('wieder_an')}>Wieder einschalten</button>
                    </p>
                  )}
                </div>

                <div className="card" style={{ marginTop: 14 }}>
                  <h3 style={{ marginTop: 0 }}>Gar keine Mails mehr</h3>
                  <p style={{ fontSize: 14 }}>
                    Auch keine Projektanfragen. Dein Profil bleibt bestehen, es passiert
                    nur nichts mehr von allein.
                  </p>
                  <button type="button" className="btn"
                    style={{
                      width: 'auto', padding: '9px 18px', marginBottom: 0, background: 'transparent',
                      border: '1px solid rgba(216,221,225,.3)', color: 'rgba(247,245,240,.85)',
                    }}
                    disabled={busy || !stand.alle_mails} onClick={() => tun('alle')}>
                    {stand.alle_mails ? 'Alle Mails abstellen' : 'Bereits abgestellt'}
                  </button>
                </div>

                <p style={{ marginTop: 22, fontSize: 13.5 }}>
                  <button type="button" className="tab" style={{ color: 'var(--danger)', padding: 0 }}
                    onClick={() => setLoeschBestaetigung(true)}>
                    Ich möchte ganz aus dem Netzwerk ausgetragen werden
                  </button>
                </p>
              </>
            ) : (
              <>
                <p className="sub">Aus dem Netzwerk austragen</p>
                <div className="card" style={{ marginTop: 14 }}>
                  <p style={{ marginTop: 0 }}>
                    Wir löschen dein Profil, deine Dokumente, deine Verfügbarkeiten und
                    deine Tagessätze. Das lässt sich nicht rückgängig machen.
                  </p>
                  <p className="muted" style={{ fontSize: 13.5 }}>
                    Wenn es dir nur um die Mails geht, reicht eine Stufe darunter. Dein
                    Profil bleibt dann bestehen, falls doch einmal etwas Passendes kommt.
                  </p>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 14 }}>
                    <button type="button" className="btn"
                      style={{ width: 'auto', padding: '9px 18px', marginBottom: 0, background: 'var(--danger)' }}
                      disabled={busy} onClick={() => tun('loeschen')}>Ja, bitte austragen</button>
                    <button type="button" className="tab" onClick={() => setLoeschBestaetigung(false)}>
                      Zurück zu den Mail-Einstellungen
                    </button>
                  </div>
                </div>
              </>
            )}
          </>
        )}

        {!stand && !fehler && !fertig && <p className="sub" style={{ marginTop: 24 }}>Laden…</p>}
        <LegalFooter />
      </div>
    </div>
  );
}
