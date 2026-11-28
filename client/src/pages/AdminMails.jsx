/** v1.8.0 — Mailvorlagen einsehen/anpassen + Outbox (Protokoll aller ausgehenden Mails). */
import { useEffect, useState } from 'react';
import { Mail } from 'lucide-react';
import Layout from '../components/Layout';
import { api } from '../api/client';

const STATUS_LABEL = { gesendet: 'Gesendet', fehler: 'Fehler', stub: 'Testmodus (nicht versendet)' };

/** v1.15.0 — Popup-Overlay für Mail-Vorschauen (Outbox + Posteingang). */
function Modal({ onClose, children }) {
  return (
    <div onClick={onClose}
      style={{ position: 'fixed', inset: 0, background: 'rgba(15,42,74,0.45)', zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
      <div onClick={(e) => e.stopPropagation()} className="card"
        style={{ width: 'min(720px, 96vw)', maxHeight: '88vh', overflowY: 'auto', boxShadow: '0 12px 40px rgba(0,0,0,0.25)' }}>
        {children}
      </div>
    </div>
  );
}

function VorlagenTab() {
  const [data, setData] = useState(null);
  const [msg, setMsg] = useState(null);
  const [edit, setEdit] = useState({});

  const load = () => api.get('/api/mails/templates').then((d) => {
    setData(d);
    setEdit(Object.fromEntries(d.templates.map((t) => [t.key, { subject: t.subject, body_text: t.body_text }])));
  });
  useEffect(() => { load(); }, []);
  if (!data) return <p className="sub">Laden…</p>;

  return (
    <>
      <p className="muted" style={{ margin: '6px 0 14px' }}>
        Verfügbare Platzhalter: {data.platzhalter.join(' · ')} — {'{{link}}'} wird in der Mail zum Button.
      </p>
      {msg && <div className={`msg ${msg.ok ? 'msg-success' : 'msg-error'}`}>{msg.text}</div>}
      {data.templates.map((t) => (
        <div className="card" key={t.key} style={{ marginBottom: 16 }}>
          <h3>{t.name} {t.angepasst && <span className="badge badge-active">angepasst</span>}</h3>
          <div className="field" style={{ marginTop: 10 }}>
            <label>Betreff</label>
            <input value={edit[t.key]?.subject || ''} onChange={(e) => setEdit({ ...edit, [t.key]: { ...edit[t.key], subject: e.target.value } })} />
          </div>
          <div className="field">
            <label>Text</label>
            <textarea rows={12} style={{ width: '100%', fontFamily: 'inherit', fontSize: 14, lineHeight: 1.5 }}
              value={edit[t.key]?.body_text || ''}
              onChange={(e) => setEdit({ ...edit, [t.key]: { ...edit[t.key], body_text: e.target.value } })} />
          </div>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <button className="btn" style={{ width: 'auto' }}
              onClick={async () => {
                setMsg(null);
                try { const d = await api.put(`/api/mails/templates/${t.key}`, edit[t.key]); setMsg({ ok: true, text: d.message }); load(); }
                catch (e) { setMsg({ ok: false, text: e.message }); }
              }}>Speichern</button>
            <button className="btn" style={{ width: 'auto', background: 'transparent', color: 'var(--navy)', border: '1px solid var(--grey-200)' }}
              onClick={async () => {
                setMsg(null);
                try { const d = await api.post(`/api/mails/templates/${t.key}/test`); setMsg({ ok: true, text: d.message }); }
                catch (e) { setMsg({ ok: false, text: e.message }); }
              }}>Testmail an mich</button>
            {t.angepasst && (
              <button className="btn" style={{ width: 'auto', background: 'transparent', color: 'var(--danger)', border: '1px solid var(--grey-200)' }}
                onClick={async () => {
                  if (!window.confirm('Eigene Fassung verwerfen und Standardtext wiederherstellen?')) return;
                  const d = await api.post(`/api/mails/templates/${t.key}/reset`); setMsg({ ok: true, text: d.message }); load();
                }}>Auf Standard zurücksetzen</button>
            )}
          </div>
        </div>
      ))}
    </>
  );
}

function PosteingangTab() {
  const [data, setData] = useState(null);
  const [offen, setOffen] = useState(null);
  const [antwort, setAntwort] = useState('');
  const [msg, setMsg] = useState(null);
  const load = () => api.get('/api/mails/inbox').then(setData);
  useEffect(() => { load(); }, []);
  if (!data) return <p className="sub">Laden…</p>;
  return (
    <>
      {msg && <div className={`msg ${msg.ok ? 'msg-success' : 'msg-error'}`}>{msg.text}</div>}
      <table className="table">
        <thead><tr><th>Datum</th><th>Von</th><th>Betreff</th><th>Status</th></tr></thead>
        <tbody>
          {data.inbox.map((r) => (
            <tr key={r.id} style={{ cursor: 'pointer', fontWeight: r.gelesen ? 400 : 700 }}
              onClick={async () => { setMsg(null); setAntwort(''); setOffen((await api.get(`/api/mails/inbox/${r.id}`)).mail); load(); }}>
              <td>{new Date(r.created_at).toLocaleString('de-DE')}</td>
              <td>{r.from_name || r.from_email}
                {r.expert_id && <> <a href={`/admin/experten/${r.expert_id}`} onClick={(e) => e.stopPropagation()} style={{ fontSize: 12 }}>Profil</a></>}</td>
              <td>{r.subject || '(kein Betreff)'}</td>
              <td>{r.beantwortet_at ? <span className="status status-freigegeben">Beantwortet</span>
                : r.gelesen ? 'Gelesen' : <span className="status status-eingeladen">Neu</span>}</td>
            </tr>
          ))}
          {!data.inbox.length && <tr><td colSpan={4} className="muted">
            Noch keine eingehenden Mails. Sobald der Brevo-Inbound-Webhook eingerichtet ist, landen Antworten hier.</td></tr>}
        </tbody>
      </table>
      {offen && (
        <Modal onClose={() => setOffen(null)}>
          <h3>{offen.subject || '(kein Betreff)'}
            <button className="tab" style={{ float: 'right' }} onClick={() => setOffen(null)}>Schließen</button></h3>
          <p className="muted" style={{ fontSize: 12 }}>Von {offen.from_name || ''} &lt;{offen.from_email}&gt; · {new Date(offen.created_at).toLocaleString('de-DE')}</p>
          {offen.body_html
            ? <iframe title="Mail" srcDoc={offen.body_html} style={{ width: '100%', height: 300, border: '1px solid var(--grey-200)', borderRadius: 6, background: '#fff' }} />
            : <pre style={{ whiteSpace: 'pre-wrap', fontFamily: 'inherit', fontSize: 14 }}>{offen.body_text || '(kein Inhalt)'}</pre>}
          <div className="field" style={{ marginTop: 12 }}>
            <label>Antwort</label>
            <textarea rows={5} value={antwort} onChange={(e) => setAntwort(e.target.value)} style={{ width: '100%', fontFamily: 'inherit', fontSize: 14 }} />
          </div>
          <button className="btn" style={{ width: 'auto' }} disabled={antwort.trim().length < 2}
            onClick={async () => {
              try {
                const d = await api.post(`/api/mails/inbox/${offen.id}/antwort`, { text: antwort });
                setMsg({ ok: true, text: d.message }); setOffen(null); load();
              } catch (e) { setMsg({ ok: false, text: e.message }); }
            }}>Antwort senden</button>
        </Modal>
      )}
    </>
  );
}

function RundmailTab() {
  const [status, setStatus] = useState('freigegeben');
  const [anzahl, setAnzahl] = useState(null);
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  // v1.54.0: Eine Rundmail schreibt man abends und verschickt sie morgens.
  const [wann, setWann] = useState('');
  const [plaene, setPlaene] = useState([]);
  // v1.61.0: Niemand gibt eine Mail an hunderte Menschen frei, ohne sie
  // gesehen zu haben.
  const [vorschau, setVorschau] = useState(null);

  const ladePlaene = () => api.get('/api/mails/rundmail/plan')
    .then((d) => setPlaene(d.plaene)).catch(() => {});
  useEffect(() => { api.get(`/api/mails/rundmail/empfaenger?status=${status}`).then((d) => setAnzahl(d.anzahl)); }, [status]);
  useEffect(() => { ladePlaene(); }, []);
  return (
    <div className="card">
      <h3>Rundmail an ein Segment</h3>
      <p className="muted" style={{ fontSize: 13 }}>
        Geht ausschließlich an Experten mit aktiver Einwilligung. Platzhalter: {'{{vorname}}'} und {'{{nachname}}'}.
      </p>
      {msg && <div className={`msg ${msg.ok ? 'msg-success' : 'msg-error'}`}>{msg.text}</div>}
      <div className="field" style={{ marginTop: 10, maxWidth: 320 }}>
        <label>Empfängerkreis</label>
        <select value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="freigegeben">Freigegebene Experten</option>
          <option value="alle">Alle mit Einwilligung</option>
        </select>
        <p className="muted" style={{ fontSize: 12, marginTop: 4 }}>{anzahl === null ? '…' : `${anzahl} Empfänger`}</p>
      </div>
      <div className="field"><label>Betreff</label>
        <input type="text" value={subject} onChange={(e) => setSubject(e.target.value)} /></div>
      <div className="field"><label>Text</label>
        <textarea rows={10} value={body} onChange={(e) => setBody(e.target.value)} style={{ width: '100%', fontFamily: 'inherit', fontSize: 14, lineHeight: 1.5 }} /></div>
      {/* v1.54.0: Der Zeitpunkt. Leer heißt sofort — das war der einzige
          Weg, und für "Montag um 9" hieß er: Montag um 9 davorsitzen.

          Die Eingabe ist Ortszeit des Browsers, verschickt wird ein
          absoluter Zeitstempel. Der Server läuft in UTC, und "9 Uhr" meint
          nie UTC. Derselbe Fehler hat in v1.38.0 schon einen Monatsbericht
          um einen Monat verschoben. */}
      <div className="field" style={{ maxWidth: 320 }}>
        <label>Zeitpunkt <span className="muted">leer = sofort</span></label>
        <input type="datetime-local" value={wann} onChange={(e) => setWann(e.target.value)} />
      </div>

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
      <button className="btn" type="button"
        style={{ width: 'auto', background: 'transparent', border: '1px solid rgba(20,37,54,.25)', color: 'var(--navy)' }}
        disabled={!body}
        onClick={async () => {
          try {
            setVorschau(await api.post('/api/mails/rundmail/vorschau', {
              betreff: subject, body_text: body, segment: status,
            }));
          } catch (e) { setMsg({ ok: false, text: e.message }); }
        }}>Vorschau</button>
      {wann && (
        <button className="btn" style={{ width: 'auto' }} disabled={busy || !subject || !body || !anzahl}
          onClick={async () => {
            setBusy(true); setMsg(null);
            try {
              const d = await api.post('/api/mails/rundmail/plan', {
                betreff: subject, body_text: body, segment: status,
                geplant_fuer: new Date(wann).toISOString(),
              });
              setMsg({ ok: true, text: `Als Entwurf angelegt für ${d.empfaenger} Empfänger. Unten freigeben, sonst geht nichts raus.` });
              setSubject(''); setBody(''); setWann('');
              ladePlaene();
            } catch (e) { setMsg({ ok: false, text: e.message }); } finally { setBusy(false); }
          }}>
          Versand planen
        </button>
      )}
      <button className="btn" style={{ width: 'auto', ...(wann ? { background: 'transparent', border: '1px solid rgba(20,37,54,.25)', color: 'var(--navy)' } : {}) }}
        disabled={busy || !subject || !body || !anzahl || Boolean(wann)}
        onClick={async () => {
          if (!window.confirm(`Rundmail jetzt an ${anzahl} Empfänger senden?`)) return;
          setBusy(true); setMsg(null);
          try {
            const d = await api.post('/api/mails/rundmail', { status, subject, body_text: body });
            setMsg({ ok: true, text: d.message + (d.fehler.length ? ` Fehler: ${d.fehler.join('; ')}` : '') });
            setSubject(''); setBody('');
          } catch (e) { setMsg({ ok: false, text: e.message }); } finally { setBusy(false); }
        }}>
        {busy ? 'Wird versendet…' : 'Jetzt senden'}
      </button>
      </div>

      {vorschau && (
        <Modal onClose={() => setVorschau(null)}>
          <h3 style={{ marginTop: 0 }}>So kommt sie an</h3>
          <p className="muted" style={{ fontSize: 13 }}>
            Gerendert mit den Daten von {vorschau.beispiel}, einem echten Empfänger aus
            dem gewählten Kreis. Insgesamt {vorschau.empfaenger} Empfänger.
          </p>

          {vorschau.hinweise?.length > 0 && (
            <div className="msg msg-error" style={{ fontSize: 13 }}>
              {vorschau.hinweise.map((h) => <div key={h}>{h}</div>)}
            </div>
          )}

          <p style={{ fontSize: 13, margin: '10px 0 4px' }}>
            <strong>Betreff:</strong> {vorschau.betreff}
          </p>
          {/* sandbox ohne allow-scripts: Die Vorschau zeigt, sie führt nichts aus. */}
          <iframe title="Mailvorschau" srcDoc={vorschau.html} sandbox=""
            style={{ width: '100%', height: '55vh', border: '1px solid var(--grey-200)', borderRadius: 6, background: '#fff' }} />
          <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
            <button type="button" className="tab" onClick={() => setVorschau(null)}>Schließen</button>
          </div>
        </Modal>
      )}

      {/* Geplante Versände. Ein Entwurf geht nie von allein raus — das ist
          der Unterschied zwischen einem Plan und einer Falle. */}
      {plaene.length > 0 && (
        <>
          <h4 style={{ marginTop: 24, marginBottom: 6 }}>Geplant</h4>
          <table className="table">
            <tbody>
              {plaene.map((p) => (
                <tr key={p.id}>
                  <td>
                    <strong>{p.betreff}</strong><br />
                    <span className="muted" style={{ fontSize: 12.5 }}>
                      {new Date(p.geplant_fuer).toLocaleString('de-DE', { dateStyle: 'full', timeStyle: 'short' })}
                      {' · '}{p.segment === 'alle' ? 'alle mit Einwilligung' : 'freigegebene Experten'}
                      {p.gesendet > 0 && ` · ${p.gesendet} verschickt`}
                    </span>
                    {p.fehler?.length > 0 && (
                      <><br /><span className="muted" style={{ fontSize: 12 }}>
                        {p.fehler.length} Fehler: {p.fehler.slice(0, 2).join('; ')}
                      </span></>
                    )}
                  </td>
                  <td style={{ whiteSpace: 'nowrap', textAlign: 'right' }}>
                    <span className={`status status-${
                      p.status === 'versendet' ? 'freigegeben'
                        : p.status === 'freigegeben' ? 'registriert' : 'inaktiv'}`}>
                      {p.status === 'entwurf' ? 'nicht freigegeben' : p.status}
                    </span>
                    <br />
                    {p.status === 'entwurf' && (
                      <button type="button" className="tab" style={{ padding: 0, color: 'var(--navy)' }}
                        onClick={async () => {
                          const d = await api.get(`/api/mails/rundmail/empfaenger?status=${p.segment}`);
                          if (!window.confirm(`Freigeben? Geht am ${new Date(p.geplant_fuer).toLocaleString('de-DE')} an ${d.anzahl} Empfänger.`)) return;
                          try {
                            const r = await api.post(`/api/mails/rundmail/plan/${p.id}/freigeben`, { empfaenger: d.anzahl });
                            setMsg({ ok: true, text: r.message });
                          } catch (e) { setMsg({ ok: false, text: e.message }); }
                          ladePlaene();
                        }}>freigeben</button>
                    )}
                    {['entwurf', 'freigegeben'].includes(p.status) && (
                      <>
                        {p.status === 'freigegeben' && <br />}
                        <button type="button" className="tab"
                          style={{ padding: 0, color: 'var(--grey-600)', fontSize: 12.5 }}
                          onClick={async () => {
                            const r = await api.post(`/api/mails/rundmail/plan/${p.id}/abbrechen`);
                            setMsg({ ok: true, text: r.message });
                            ladePlaene();
                          }}>{p.status === 'freigegeben' ? 'Freigabe zurücknehmen' : 'verwerfen'}</button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </div>
  );
}

function OutboxTab() {
  const [rows, setRows] = useState(null);
  const [vorschau, setVorschau] = useState(null);
  useEffect(() => { api.get('/api/mails/outbox').then((d) => setRows(d.outbox)); }, []);
  if (!rows) return <p className="sub">Laden…</p>;
  return (
    <>
      <table className="table">
        <thead><tr><th>Datum</th><th>An</th><th>Betreff</th><th>Vorlage</th><th>Status</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} style={{ cursor: 'pointer' }}
              onClick={async () => setVorschau((await api.get(`/api/mails/outbox/${r.id}`)).mail)}>
              <td>{new Date(r.created_at).toLocaleString('de-DE')}</td>
              <td>{r.to_email}</td>
              <td>{r.subject}</td>
              <td>{r.template_key || '—'}</td>
              <td>
                <span className={`status status-${r.status === 'gesendet' ? 'freigegeben' : r.status === 'fehler' ? 'inaktiv' : 'eingeladen'}`}>
                  {STATUS_LABEL[r.status] || r.status}
                </span>
                {r.fehler && <div className="muted" style={{ fontSize: 11 }}>{r.fehler}</div>}
              </td>
            </tr>
          ))}
          {!rows.length && <tr><td colSpan={5} className="muted">Noch keine Mails versendet.</td></tr>}
        </tbody>
      </table>
      {vorschau && (
        <Modal onClose={() => setVorschau(null)}>
          <h3>Vorschau: {vorschau.subject}
            <button className="tab" style={{ float: 'right' }} onClick={() => setVorschau(null)}>Schließen</button></h3>
          <p className="muted" style={{ fontSize: 12 }}>An {vorschau.to_email} · {new Date(vorschau.created_at).toLocaleString('de-DE')}</p>
          {vorschau.body_html
            ? <iframe title="Mailvorschau" srcDoc={vorschau.body_html} style={{ width: '100%', height: 420, border: '1px solid var(--grey-200)', borderRadius: 6, background: '#fff' }} />
            : <p className="muted">Kein HTML-Inhalt protokolliert.</p>}
        </Modal>
      )}
    </>
  );
}

export default function AdminMails() {
  const [tab, setTab] = useState('vorlagen');
  return (
    <Layout>
      <h1><Mail size={22} style={{ verticalAlign: '-3px' }} /> Mails</h1>
      <p className="sub">Einladungs-Vorlagen anpassen und jeden Versand nachvollziehen.</p>
      <p style={{ margin: '0 0 16px', display: 'flex', gap: 8 }}>
        {[['vorlagen', 'Vorlagen'], ['posteingang', 'Posteingang'], ['rundmail', 'Rundmail'], ['outbox', 'Outbox']].map(([k, label]) => (
          <button key={k} type="button" className="tag"
            style={{ cursor: 'pointer', border: 'none', background: tab === k ? 'var(--navy)' : undefined, color: tab === k ? '#fff' : undefined }}
            onClick={() => setTab(k)}>{label}</button>
        ))}
      </p>
      {tab === 'vorlagen' ? <VorlagenTab /> : tab === 'posteingang' ? <PosteingangTab /> : tab === 'rundmail' ? <RundmailTab /> : <OutboxTab />}
    </Layout>
  );
}
