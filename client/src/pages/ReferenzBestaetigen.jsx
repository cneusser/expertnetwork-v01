/**
 * v1.58.0 — Die Seite, auf der ein ehemaliger Auftraggeber bestätigt.
 *
 * Er hat mit der Plattform nichts zu tun, kein Konto, kein Interesse an
 * uns. Was er hat, ist eine Mail mit einem Link und zwei Minuten Zeit.
 * Also: eine Frage, zwei Knöpfe, ein Namensfeld. Nichts, was erklärt
 * werden muss, nichts, was man wegklicken muss.
 *
 * Was er NICHT sieht: das Profil, die anderen Mandate, den Tagessatz. Nur
 * die eine Referenz, um die es geht.
 */
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../api/client';
import Logo from '../components/Logo';
import LegalFooter from '../components/LegalFooter';

export default function ReferenzBestaetigen() {
  const [params] = useSearchParams();
  const token = params.get('token');
  const [ref, setRef] = useState(null);
  const [fehler, setFehler] = useState('');
  const [fertig, setFertig] = useState('');
  const [modus, setModus] = useState(null); // 'ja' | 'nein'
  const [form, setForm] = useState({ name: '', rolle: '', kommentar: '' });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.get(`/api/public/referenz/${encodeURIComponent(token || '')}`)
      .then(setRef).catch((e) => setFehler(e.message));
  }, [token]);

  const senden = async (bestaetigt) => {
    setBusy(true);
    try {
      const d = await api.post(`/api/public/referenz/${token}`, { ...form, bestaetigt });
      setFertig(d.message);
    } catch (e) { setFehler(e.message); } finally { setBusy(false); }
  };

  return (
    <div className="auth-wrap">
      <div style={{ maxWidth: 620, margin: '0 auto', padding: '32px 20px 60px' }}>
        <Logo variante="dunkel" form="stapel" zusatz="Expert Network" />

        {fehler && <div className="msg msg-error" style={{ marginTop: 20 }}>{fehler}</div>}
        {fertig && <div className="msg msg-success" style={{ marginTop: 20 }}>{fertig}</div>}

        {ref && !fertig && (
          <>
            <h1 style={{ marginTop: 24 }}>Eine kurze Rückfrage</h1>
            <p className="sub">
              {ref.person} gibt das folgende Projekt als Referenz an. Können Sie bestätigen,
              dass das so war?
            </p>

            <div className="card" style={{ marginTop: 18 }}>
              <h3 style={{ marginTop: 0 }}>{ref.titel}</h3>
              <p className="muted" style={{ margin: '4px 0' }}>
                {[ref.rolle, ref.zeitraum].filter(Boolean).join(' · ')}
              </p>
              {ref.ergebnis && <p style={{ marginBottom: 0 }}>{ref.ergebnis}</p>}
            </div>

            {!modus ? (
              <div style={{ display: 'flex', gap: 10, marginTop: 20, flexWrap: 'wrap' }}>
                <button type="button" className="btn" style={{ width: 'auto', padding: '10px 20px', marginBottom: 0 }}
                  onClick={() => setModus('ja')}>Ja, das stimmt</button>
                <button type="button" className="btn"
                  style={{
                    width: 'auto', padding: '10px 20px', marginBottom: 0, background: 'transparent',
                    border: '1px solid rgba(216,221,225,.3)', color: 'rgba(247,245,240,.85)',
                  }}
                  onClick={() => setModus('nein')}>So war das nicht</button>
              </div>
            ) : (
              <div style={{ marginTop: 20 }}>
                <div className="field">
                  <label>Ihr Name *</label>
                  <input value={form.name} maxLength={200}
                    onChange={(e) => setForm({ ...form, name: e.target.value })} />
                </div>
                <div className="field">
                  <label>Ihre damalige Rolle <span className="muted">freiwillig</span></label>
                  <input value={form.rolle} maxLength={150} placeholder="z. B. CFO"
                    onChange={(e) => setForm({ ...form, rolle: e.target.value })} />
                </div>
                <div className="field">
                  <label>
                    {modus === 'ja' ? 'Möchten Sie etwas ergänzen?' : 'Was war anders?'}
                    {' '}<span className="muted">freiwillig</span>
                  </label>
                  <textarea rows={3} value={form.kommentar} maxLength={2000}
                    onChange={(e) => setForm({ ...form, kommentar: e.target.value })} />
                </div>

                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
                  <button type="button" className="btn" style={{ width: 'auto', padding: '9px 18px', marginBottom: 0 }}
                    disabled={busy || form.name.trim().length < 2}
                    onClick={() => senden(modus === 'ja')}>
                    {busy ? 'Einen Moment …' : 'Absenden'}
                  </button>
                  <button type="button" className="tab" style={{ color: 'rgba(247,245,240,.6)' }}
                    onClick={() => setModus(null)}>Zurück</button>
                </div>

                {/* Ehrlich sagen, was mit der Angabe passiert. Wer das nicht
                    weiß, antwortet entweder gar nicht oder ärgert sich später. */}
                <p className="muted" style={{ fontSize: 12.5, marginTop: 14 }}>
                  Ihr Name bleibt bei uns und erscheint in keiner Unterlage, die an Dritte geht.
                  Beim Kunden steht später nur, dass diese Referenz bestätigt wurde.
                </p>
              </div>
            )}
          </>
        )}

        {!ref && !fehler && !fertig && <p className="sub" style={{ marginTop: 24 }}>Laden…</p>}
        <LegalFooter />
      </div>
    </div>
  );
}
