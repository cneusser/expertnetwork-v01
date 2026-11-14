import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Download, Eye, Lock, Pencil, Trash2, Upload, X } from 'lucide-react';
import Layout from '../components/Layout';
import ProfileForm from '../components/ProfileForm';
import RateForm from '../components/RateForm';
import AuditTable from '../components/AuditTable';
import KiCvAssistent from '../components/KiCvAssistent';
import FotoAvatar from '../components/FotoAvatar';
import { api } from '../api/client';
import { externeUrl } from '../utils/url';
import { Anschrift } from '../components/Anschrift';

const KAT_LABEL = {
  cv: 'Lebenslauf', executive_profil: 'Executive Profil', one_pager: 'One-Pager',
  projektliste: 'Projektliste', zertifikat: 'Zertifikat', nda: 'NDA', referenz: 'Referenz',
};
const AVAIL_LABEL = { sofort: 'Sofort verfügbar', ab_datum: 'Verfügbar ab Datum', teilweise: 'Teilweise verfügbar', ausgebucht: 'Ausgebucht' };
const SKILL_KAT = [['rolle', 'Rollen'], ['kompetenz', 'Kompetenzen'], ['branche', 'Branchen'], ['zertifikat', 'Zertifikate & Normen'], ['technologie', 'Technologien']];

const fmtDate = (d) => (d ? new Date(d).toLocaleDateString('de-DE') : '—');
const ANSPRACHE_REAKTION = {
  interesse: 'Interesse', spaeter: 'später', absage: 'Absage', keine: 'keine Reaktion',
};

/**
 * v1.33.0 — Aufeinanderfolgende identische Angaben zu einer Zeile machen.
 *
 * Die Tabelle ist insert-only, jede Bestätigung erzeugt einen Eintrag. Wer
 * fünfmal dasselbe bestätigt, stand bisher fünfmal untereinander, und man
 * musste jede Zeile lesen, um zu merken, dass sich nichts geändert hat.
 * Zusammengefasst wird nur, was wirklich gleich ist, ein echter Wechsel bleibt
 * eine eigene Zeile.
 */
function fasseVerfuegbarkeitZusammen(liste) {
  const sortiert = [...(liste || [])].sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
  const gleich = (a, b) => a.status === b.status
    && String(a.ab_datum || '') === String(b.ab_datum || '')
    && (a.auslastung_prozent || null) === (b.auslastung_prozent || null)
    && (a.kommentar || '') === (b.kommentar || '');

  const gruppen = [];
  for (const a of sortiert) {
    const letzte = gruppen[gruppen.length - 1];
    if (letzte && gleich(letzte, a)) {
      letzte.bestaetigungen.push(a.confirmed_at || a.created_at);
      continue;
    }
    gruppen.push({ ...a, bestaetigungen: [a.confirmed_at || a.created_at] });
  }
  return gruppen;
}

export default function AdminExpertDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [bewertungen, setBewertungen] = useState(null);
  const [ratingMsg, setRatingMsg] = useState(null);
  const ladeBewertungen = () => api.get(`/api/ratings/expert/${id}`).then(setBewertungen).catch(() => {});
  const [tab, setTab] = useState('profil');
  const [uploadKat, setUploadKat] = useState('referenz');
  const [busy, setBusy] = useState(false);
  const [info, setInfo] = useState('');
  const [editing, setEditing] = useState(false);
  const [newSkill, setNewSkill] = useState({ name: '', kategorie: 'kompetenz' });
  const [auditRows, setAuditRows] = useState(null);
  const [comms, setComms] = useState(null);

  const load = () => api.get(`/api/experts/${id}`).then(setData).catch((e) => setError(e.message));
  useEffect(() => { load();   ladeBewertungen();
  }, [id]);

  const uploadFile = async (file) => {
    if (!file) return;
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('kategorie', uploadKat);
      await api.upload(`/api/experts/${id}/documents`, fd);
      await load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  if (error) return <Layout><div className="msg msg-error">{error}</div></Layout>;
  if (!data) return <Layout><p className="sub">Laden…</p></Layout>;
  const { expert, konto, skills, documents, availabilities, rates, consent, watch, blocked } = data;
  const adresse = typeof expert.adresse_json === 'string' ? JSON.parse(expert.adresse_json || '{}') : (expert.adresse_json || {});
  const sprachen = typeof expert.sprachen_json === 'string' ? JSON.parse(expert.sprachen_json || '[]') : (expert.sprachen_json || []);

  return (
    <Layout>
      <p><Link to="/admin/experten"><ArrowLeft size={14} style={{ verticalAlign: '-2px' }} /> Zurück zur Liste</Link></p>
      <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
        <FotoAvatar expertId={expert.id} size={56} editable />
        <h1 style={{ margin: 0 }}>{{ herr: 'Herr', frau: 'Frau', divers: '' }[expert.anrede] || ''} {expert.titel || ''} {expert.vorname} {expert.nachname}</h1>
      </div>
      <p className="sub">
        {expert.berufsbezeichnung} · {expert.firma}
        {expert.user_id && (
          <>
            {' · '}
            <a href="#birdview" onClick={async (e) => {
              e.preventDefault();
              await api.post(`/api/auth/impersonate/${expert.user_id}`);
              window.location.href = '/dashboard';
            }}><Eye size={13} style={{ verticalAlign: '-2px' }} /> Birdview: als dieser Experte ansehen</a>
          </>
        )}
        {' · '}
        <a href="#merken" onClick={async (e) => {
          e.preventDefault();
          if (watch) { await api.post(`/api/experts/${id}/watch`, { entfernen: true }); }
          else {
            const notiz = window.prompt('Private Notiz zur Merkliste (optional):') || '';
            await api.post(`/api/experts/${id}/watch`, { notiz });
          }
          load();
        }}>{watch ? '★ Gemerkt' : '☆ Merken'}</a>
        {' · '}
        <a href={`/api/experts/${id}/profil-pptx`} style={{ cursor: 'pointer' }}>
          Profil als PPTX</a>
        {' · '}
        <a style={{ cursor: 'pointer', fontWeight: expert.status === 'freigegeben' ? 400 : 700 }} onClick={async () => {
          const frei = expert.status !== 'freigegeben';
          if (!window.confirm(frei ? 'Profil freigeben? Es erscheint danach im Matching und in Shortlists.' : 'Freigabe zurücknehmen?')) return;
          const r = await api.post('/api/experts/freigeben', { expert_ids: [Number(id)], freigeben: frei });
          window.alert(r.message); load();
        }}>{expert.status === 'freigegeben' ? 'Freigabe zurücknehmen' : 'Freigeben'}</a>
        {' · '}
        <a style={{ cursor: 'pointer' }} onClick={async () => {
          if (!window.confirm(`Verfügbarkeits-Erinnerung an ${expert.email} senden?`)) return;
          try { const r = await api.post(`/api/experts/${id}/verfuegbarkeit-erinnerung`); window.alert(r.message); }
          catch (e) { window.alert(e.message); }
        }}>Verfügbarkeit erfragen</a>
        {' · '}
        <a style={{ cursor: 'pointer' }} onClick={async () => {
          if (!window.confirm(`${expert.vorname} ${expert.nachname} in ein Provider-Konto umwandeln?\n\nDas Konto bleibt mit denselben Zugangsdaten bestehen und wird direkt als Provider freigegeben. Die Talentpool-Daten (Profil, Skills, Dokumente, Einwilligung) werden DSGVO-konform entfernt.`)) return;
          const r = await api.post(`/api/experts/${id}/zu-provider`);
          window.alert(r.message);
          window.location.href = '/admin/experten';
        }}>Zu Provider umwandeln</a>
        {' · '}
        {/* v1.31.0: Der Fall aus der Praxis. Jemand antwortet auf die Ansprache,
            dass er sich als Interim Manager nicht sieht, aber gern finanziert. */}
        <a style={{ cursor: 'pointer' }} onClick={async () => {
          if (!window.confirm(`${expert.vorname} ${expert.nachname} als Kapitalpartner übernehmen?\n\n`
            + 'Es entsteht ein Eintrag im Kapitalpartner-Verzeichnis mit den vorhandenen Kontaktdaten. '
            + 'Der Kontakt wird aus der Interim-Ansprache genommen, das Expertenprofil bleibt bestehen. '
            + 'Finanzierungsarten und Bonitätslagen trägst du danach im Verzeichnis nach.')) return;
          try {
            const r = await api.post(`/api/kapitalpartner/aus-experte/${id}`);
            window.alert(r.message);
            window.location.href = '/admin/kapitalpartner';
          } catch (e) { window.alert(e.message); }
        }}>Zu Kapitalpartner machen</a>
        {' · '}
        {/* v1.48.0: Der häufigere Fall. Kapitalpartner sind Finanzierer;
            wer ein Netzwerk mitbringt, aber selbst kein Kapital gibt und
            keine Interim-Rolle sucht, ist assoziierter Partner. */}
        <a href="#partner" onClick={async (e) => {
          e.preventDefault();
          if (!window.confirm(
            `${expert.vorname} ${expert.nachname} zu einem assoziierten Partner machen?\n\n`
            + 'Er kommt ins Partnerverzeichnis und aus der Interim-Ansprache raus. '
            + 'Der Datensatz bleibt erhalten.')) return;
          try {
            const d = await api.post(`/api/partner/aus-experte/${id}`, {});
            window.alert(d.message);
            window.location.href = '/admin/partner';
          } catch (err) { window.alert(err.message); }
        }}>Zu assoziiertem Partner machen</a>
        {' · '}
        <a href="#blockieren" style={{ color: blocked ? 'var(--danger)' : undefined }} onClick={async (e) => {
          e.preventDefault();
          await api.post(`/api/experts/${id}/block`, {});
          load();
        }}>{blocked ? 'Blockiert (aufheben)' : 'Ausschließen'}</a>
        {' · '}
        <a href="#loeschen" style={{ color: 'var(--danger)' }} onClick={async (e) => {
          e.preventDefault();
          if (!window.confirm(`Experten "${expert.vorname} ${expert.nachname}" ENDGÜLTIG löschen?\n\nProfil, Konto, Dokumente und Verknüpfungen werden entfernt (Art. 17 DSGVO), Audit-Einträge anonymisiert. Das kann nicht rückgängig gemacht werden.`)) return;
          if (window.prompt('Zur Bestätigung bitte LÖSCHEN eingeben:') !== 'LÖSCHEN') return;
          const d = await api.del(`/api/experts/${id}`);
          window.alert(d.message);
          navigate('/admin/experten');
        }}><Trash2 size={13} style={{ verticalAlign: '-2px' }} /> Löschen</a>
      </p>

      {!consent && (
        <div className="notice">
          <strong>Einwilligung ausstehend:</strong> Dieses Profil wurde administrativ aus zugesandten
          Unterlagen angelegt. Informieren Sie den Experten transparent (Art. 14 DSGVO) und laden Sie
          ihn zum Self-Service ein — mit der Einladung erteilt er seine Einwilligung und vergibt ein Passwort.{' '}
          <button className="btn" style={{ width: 'auto', padding: '8px 16px', marginTop: 10, display: 'block' }}
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                const d = await api.post(`/api/experts/${id}/invite`);
                setInfo(d.message);
              } catch (e) { setError(e.message); } finally { setBusy(false); }
            }}>
            Einladung &amp; Art.-14-Information senden
          </button>
        </div>
      )}
      {watch?.notiz && <p className="muted" style={{ marginBottom: 10 }}>📌 Merkliste-Notiz: {watch.notiz}</p>}
      {blocked && <div className="notice">Dieser Experte ist auf Ihrer Ausschlussliste — er erscheint nicht in Matching-Vorschlägen.</div>}
      {info && <div className="msg msg-success">{info}</div>}
      {consent && (
        <p className="muted" style={{ marginBottom: 18 }}>
          Einwilligung erteilt am {fmtDate(consent.granted_at)} (Version {consent.text_version}),
          gültig bis {fmtDate(consent.expires_at)}.
        </p>
      )}

      {konto && (
        <p className="muted" style={{ marginBottom: 18, fontSize: 13 }}>
          Konto: {konto.email}
          {konto.email_weicht_ab && <span style={{ color: '#b23a48' }}> (Profil führt {expert.email})</span>}
          {' · '}{konto.email_bestaetigt ? 'E-Mail bestätigt' : 'E-Mail noch nicht bestätigt'}
          {' · '}{konto.passwort_gesetzt ? 'Passwort gesetzt' : 'noch kein eigenes Passwort'}
          {' · '}{konto.letzter_login ? `zuletzt angemeldet ${fmtDate(konto.letzter_login)}` : 'noch nie angemeldet'}
          {' · '}
          <button type="button" className="tab" style={{ padding: 0, color: 'var(--navy)' }}
            onClick={async () => {
              const ziel = window.prompt('Zugangslink senden an:', konto.email);
              if (!ziel) return;
              try {
                const d = await api.post(`/api/experts/${id}/konto/zugang-link`, { email: ziel });
                setInfo(d.message); load();
              } catch (err) { window.alert(err.message); }
            }}>Zugangslink senden</button>
        </p>
      )}

      {/* v1.29.0: Die persönliche Ansprache über LinkedIn lief bisher nur im Cockpit.
          Wer hier auf ein Profil schaut, soll ohne Umweg sehen, ob und wann geschrieben wurde. */}
      {(expert.vorreg_angeschrieben_am || expert.ansprache_seit || expert.vorreg_quelle) && (
        <p className="muted" style={{ marginBottom: 18, fontSize: 13 }}>
          Ansprache:{' '}
          {expert.vorreg_angeschrieben_am
            ? <strong style={{ color: 'var(--navy)' }}>über LinkedIn angesprochen am {fmtDate(expert.vorreg_angeschrieben_am)}</strong>
            : 'noch nicht angesprochen'}
          {expert.vorreg_reaktion && expert.vorreg_reaktion !== 'offen'
            && ` · Reaktion: ${ANSPRACHE_REAKTION[expert.vorreg_reaktion] || expert.vorreg_reaktion}`
            + (expert.vorreg_reaktion_am ? ` am ${fmtDate(expert.vorreg_reaktion_am)}` : '')}
          {expert.vorreg_wiedervorlage && ` · Wiedervorlage ${fmtDate(expert.vorreg_wiedervorlage)}`}
          {expert.vorreg_prio && ` · Prio ${expert.vorreg_prio}`}
          {expert.vorreg_quelle && ` · aus ${expert.vorreg_quelle}`}
          {expert.zielgruppe && ` · Zielgruppe ${expert.zielgruppe}`}
          {expert.vorreg_zusammengefuehrt_am && ` · zusammengeführt am ${fmtDate(expert.vorreg_zusammengefuehrt_am)}`}
          {' · '}<Link to="/admin/ansprache">Im Cockpit öffnen</Link>
          {expert.vorreg_notiz && (
            <><br />Notiz aus der Ansprache: {expert.vorreg_notiz}</>
          )}
        </p>
      )}

      <div className="tabs">
        {[['profil', 'Profil'], ['tresor', `Dokumenten-Tresor (${documents.length})`], ['verfuegbarkeit', 'Verfügbarkeit'], ['saetze', 'Tagessätze'], ['kommunikation', 'Kommunikation'], ['verlauf', 'Änderungsverlauf']].map(([k, label]) => (
          <button key={k} className={tab === k ? 'tab active' : 'tab'}
            onClick={() => {
              setTab(k);
              if (k === 'kommunikation' && !comms) {
                api.get(`/api/communications?expert_id=${id}`).then((d) => setComms(d.rows)).catch(() => setComms([]));
              }
              if (k === 'verlauf' && !auditRows) {
                api.get(`/api/experts/${id}/audit`).then((d) => setAuditRows(d.rows)).catch((e) => setError(e.message));
              }
            }}>{label}</button>
        ))}
      </div>

      {tab === 'profil' && editing && (
        <div className="detail-grid">
          <ProfileForm
            expert={expert}
            allowStatus
            onSave={async (payload) => {
              await api.put(`/api/experts/${id}`, payload);
              setEditing(false);
              await load();
            }}
            onCancel={() => setEditing(false)}
          />
        </div>
      )}
      {tab === 'profil' && !editing && (
        <div className="detail-grid">
          <div className="card" style={{ gridColumn: '1 / -1', display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '14px 22px' }}>
            <span className="muted">Profil zuletzt geändert: {fmtDate(expert.created_at)}</span>
            <button className="btn" style={{ width: 'auto', padding: '8px 16px' }} onClick={() => setEditing(true)}>
              <Pencil size={14} /> Bearbeiten
            </button>
          </div>
          <div className="card">
            <h3>Kurzprofil</h3>
            <p>{expert.kurzprofil}</p>
          </div>
          <div className="card">
            <h3>Kontakt</h3>
            <p>
              {/* v1.41.0: aus den getrennten Feldern gerechnet. Das alte
                  Sammelfeld greift nur, solange die Zerlegung läuft. */}
              <Anschrift a={data.anschrift?.strasse ? data.anschrift : {
                strasse: adresse.strasse, plz: adresse.plz, ort: adresse.ort, land: adresse.land,
              }} /><br />
              Mobil: {expert.mobil || '—'}<br />
              E-Mail: <a href={`mailto:${expert.email}`}>{expert.email}</a><br />
              {/* v1.41.1: ohne Schema hält der Browser den Wert für einen
                  relativen Pfad und landet wieder in dieser Anwendung. */}
              Web: {expert.webseite
                ? <a href={externeUrl(expert.webseite)} target="_blank" rel="noreferrer">{expert.webseite}</a>
                : <span className="muted">—</span>}<br />
              LinkedIn: {expert.linkedin
                ? <a href={externeUrl(expert.linkedin)} target="_blank" rel="noreferrer">{expert.linkedin}</a>
                : <span className="muted">—</span>}
            </p>
          </div>
          <div className="card">
            <h3>Rahmendaten</h3>
            <p>
              Arbeitsmodell: {expert.arbeitsmodell || '—'}<br />
              Reisebereitschaft: {expert.reisebereitschaft || '—'}<br />
              Sprachen: {sprachen.map((s) => `${s.sprache} (${s.niveau})`).join(', ') || '—'}
            </p>
          </div>
          {SKILL_KAT.map(([kat, label]) => {
            const items = skills.filter((s) => s.kategorie === kat);
            return items.length ? (
              <div className="card" key={kat}>
                <h3>{label}</h3>
                <p>{items.map((s) => (
                  <span className="tag" key={s.id}>
                    {s.name}{' '}
                    <X size={11} style={{ cursor: 'pointer', verticalAlign: '-1px' }}
                      onClick={async () => { await api.del(`/api/experts/${id}/skills/${s.id}`); await load(); }} />
                  </span>
                ))}</p>
              </div>
            ) : null;
          })}
          <div className="card" style={{ gridColumn: '1 / -1' }}>
            <h3>Skill hinzufügen</h3>
            <form
              style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end', marginTop: 8 }}
              onSubmit={async (e) => {
                e.preventDefault();
                if (!newSkill.name.trim()) return;
                await api.post(`/api/experts/${id}/skills`, newSkill);
                setNewSkill({ ...newSkill, name: '' });
                await load();
              }}>
              <div className="field" style={{ marginBottom: 0, minWidth: 220 }}>
                <label>Bezeichnung</label>
                <input type="text" value={newSkill.name} onChange={(e) => setNewSkill({ ...newSkill, name: e.target.value })} />
              </div>
              <div className="field" style={{ marginBottom: 0, minWidth: 160 }}>
                <label>Kategorie</label>
                <select value={newSkill.kategorie} onChange={(e) => setNewSkill({ ...newSkill, kategorie: e.target.value })}>
                  {SKILL_KAT.map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </div>
              <button className="btn" style={{ width: 'auto' }}>Hinzufügen</button>
            </form>
          </div>
        </div>
      )}

      {tab === 'tresor' && (
        <>
          <table className="table">
            <thead><tr><th>Kategorie</th><th>Datei</th><th>Sprache</th><th>Version</th><th>Hochgeladen</th><th></th></tr></thead>
            <tbody>
              {documents.map((d) => (
                <tr key={d.id}>
                  <td><Lock size={13} style={{ verticalAlign: '-2px' }} /> {KAT_LABEL[d.kategorie] || d.kategorie}</td>
                  <td>{d.filename}{d.datei_fehlt && <><br /><span className="muted" style={{ fontSize: 12 }}>verwaister Eintrag</span></>}</td>
                  <td>{d.sprache?.toUpperCase() || '—'}</td>
                  <td>v{d.version}</td>
                  <td>{fmtDate(d.uploaded_at)}</td>
                  <td>
                    {d.datei_fehlt ? (
                      <span className="muted">Datei fehlt im Speicher</span>
                    ) : (
                      <>
                        <a href={`/api/experts/${id}/documents/${d.id}/view`} target="_blank" rel="noreferrer"
                          style={{ marginRight: 12 }}>
                          <Eye size={14} style={{ verticalAlign: '-2px' }} /> Ansehen</a>
                        <a href={`/api/experts/${id}/documents/${d.id}/download`} style={{ marginRight: 12 }}>
                          <Download size={14} style={{ verticalAlign: '-2px' }} /> Download</a>
                      </>
                    )}
                    <button type="button" className="tab" style={{ padding: 0, color: '#b23a48' }}
                      onClick={async () => {
                        if (!window.confirm(`${d.filename} wirklich löschen?`)) return;
                        try { await api.del(`/api/experts/${id}/documents/${d.id}`); load(); }
                        catch (err) { window.alert(err.message); }
                      }}>
                      <Trash2 size={14} style={{ verticalAlign: '-2px' }} /> Löschen</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="card" style={{ marginTop: 16 }}>
            <h3><Upload size={15} /> Neues Dokument (PDF, max. 10 MB)</h3>
            <p style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
              <select value={uploadKat} onChange={(e) => setUploadKat(e.target.value)}>
                {Object.entries(KAT_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
              <input type="file" accept="application/pdf" disabled={busy}
                onChange={(e) => uploadFile(e.target.files[0])} />
            </p>
            <p className="muted">Jeder Upload erzeugt eine neue Version — nichts wird überschrieben (Audit-Prinzip).</p>
          </div>
          <div className="card" style={{ marginBottom: 16 }}>
        <h3>Regelkommunikation</h3>
        <p className="muted" style={{ fontSize: 13 }}>
          Standardmails aus der Vorlagenverwaltung. Text anpassen unter Mails, jeder Versand landet in der Outbox.
        </p>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 10 }}>
          {[['stammdaten_pflegen', 'Stammdaten anfordern'], ['wiedervorlage', 'Freundliche Wiedervorlage'],
            ['einladung_erinnerung', 'An Einladung erinnern']].map(([key, label]) => (
            <button key={key} type="button" className="btn"
              style={{ width: 'auto', padding: '8px 16px', background: 'transparent', color: 'var(--navy)', border: '1px solid var(--grey-200)' }}
              onClick={async () => {
                if (!window.confirm(`"${label}" an ${expert.email} senden?`)) return;
                try { const r = await api.post(`/api/experts/${id}/standardmail`, { key }); window.alert(r.message); }
                catch (e) { window.alert(e.message); }
              }}>{label}</button>
          ))}
        </div>
      </div>

      {bewertungen && (
        <div className="card" style={{ marginBottom: 16 }}>
          <h3>Bewertungen
            {bewertungen.schnitt_intern != null && <span className="badge badge-active" style={{ marginLeft: 8 }}>Intern Ø {bewertungen.schnitt_intern} ★</span>}
            {bewertungen.schnitt_kunde != null && <span className="badge badge-active" style={{ marginLeft: 6 }}>Kunden Ø {bewertungen.schnitt_kunde} ★</span>}
            {bewertungen.offen_kunde > 0 && <span className="badge" style={{ marginLeft: 6 }}>{bewertungen.offen_kunde} Kundenanfrage(n) offen</span>}
          </h3>
          {ratingMsg && <div className={`msg ${ratingMsg.ok ? 'msg-success' : 'msg-error'}`} style={{ marginTop: 8 }}>{ratingMsg.text}</div>}
          {bewertungen.ratings.filter((r) => r.sterne != null).map((r) => (
            <p key={r.id} style={{ fontSize: 13, padding: '4px 0', borderBottom: '1px solid var(--grey-200)' }}>
              <span style={{ color: '#d4a017' }}>{'★'.repeat(r.sterne)}</span>{'☆'.repeat(5 - r.sterne)}
              {' '}<strong>{r.typ === 'intern' ? 'Intern' : `Kunde${r.kunde_email ? ` (${r.kunde_email})` : ''}`}</strong>
              {' · '}{new Date(r.created_at).toLocaleDateString('de-DE')}
              {r.kommentar && <><br /><span className="muted">{r.kommentar}</span></>}
            </p>
          ))}
          <form style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end', marginTop: 12 }}
            onSubmit={async (e) => {
              e.preventDefault();
              const fd = Object.fromEntries(new FormData(e.target));
              setRatingMsg(null);
              try {
                await api.post('/api/ratings/intern', { expert_id: Number(id), ...fd });
                setRatingMsg({ ok: true, text: 'Internes Rating gespeichert.' });
                e.target.reset(); ladeBewertungen();
              } catch (err) { setRatingMsg({ ok: false, text: err.message }); }
            }}>
            {[['fachlichkeit', 'Fachlichkeit'], ['zuverlaessigkeit', 'Zuverlässigkeit'], ['kommunikation', 'Kommunikation'], ['wirkung', 'Wirkung']].map(([k, label]) => (
              <div className="field" key={k} style={{ marginBottom: 0, width: 120 }}>
                <label>{label}</label>
                <select name={k} defaultValue="4">{[1, 2, 3, 4, 5].map((v) => <option key={v} value={v}>{v}</option>)}</select>
              </div>
            ))}
            <div className="field" style={{ marginBottom: 0, flex: '1 1 200px' }}>
              <label>Kommentar (intern)</label><input type="text" name="kommentar" />
            </div>
            <button className="btn" style={{ width: 'auto' }}>Intern bewerten</button>
          </form>
          <p style={{ marginTop: 10 }}>
            <button type="button" className="btn" style={{ width: 'auto', background: 'transparent', color: 'var(--navy)', border: '1px solid var(--grey-200)' }}
              onClick={async () => {
                const email = window.prompt('Kunden-E-Mail für die Bewertungsanfrage:');
                if (!email) return;
                const projekt = window.prompt('Projektname (optional, erscheint in der Mail):') || undefined;
                setRatingMsg(null);
                try {
                  const r = await api.post('/api/ratings/kunde-link', { expert_id: Number(id), email, projekt });
                  setRatingMsg({ ok: true, text: r.message }); ladeBewertungen();
                } catch (err) { setRatingMsg({ ok: false, text: err.message }); }
              }}>
              Kundenbewertung anfragen
            </button>
          </p>
        </div>
      )}

      <KiCvAssistent expertId={id} onApplied={load} />
        </>
      )}

      {tab === 'verfuegbarkeit' && (
        <>
          {/* v1.33.0: Fünf identische Zeilen sind keine Historie, sondern
              Rauschen. Gleiche Angaben werden zu einer Zeile mit allen
              Bestätigungsdaten zusammengefasst. */}
          <p className="muted" style={{ fontSize: 13, marginBottom: 10 }}>
            Nachgefragt wird erst, wenn die Angabe ihren Aussagewert verliert.
            Wer ein Datum in der Zukunft nennt, wird eine Woche vorher gefragt.
          </p>

          {/* v1.53.0: Der Abstand ist einstellbar, und zwar sichtbar. Gregor
              musste schreiben, um ihn zu ändern — und hat in derselben Mail
              mit Abmeldung gedroht. Er kann es jetzt selbst, du auch. */}
          <div className="card" style={{ marginBottom: 14 }}>
            <strong style={{ fontSize: 14 }}>Wie oft fragen wir?</strong>
            <p className="muted" style={{ fontSize: 12.5, margin: '4px 0 8px' }}>
              {expert.rhythmus_tage
                ? `Alle ${expert.rhythmus_tage / 7} Wochen — ${expert.rhythmus_quelle === 'experte' ? 'selbst gewählt' : 'von dir gesetzt'}.`
                : 'Alle 8 Wochen (Standard).'}
            </p>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {[[28, 'alle 4 Wochen'], [56, 'alle 8 Wochen'], [84, 'alle 12 Wochen'], [null, 'Standard']].map(([t, label]) => (
                <button key={String(t)} type="button" className="tab"
                  style={{
                    fontSize: 12.5,
                    fontWeight: (expert.rhythmus_tage || null) === t ? 700 : 400,
                  }}
                  onClick={async () => {
                    await api.put(`/api/experts/${expert.id}`, { rhythmus_tage: t });
                    load();
                  }}>{label}</button>
              ))}
            </div>
          </div>
          <table className="table">
            <thead><tr>
              <th>Status</th><th>Ab</th><th>Auslastung</th><th>Kommentar</th>
              <th>Bestätigt</th><th>Quelle</th>
            </tr></thead>
            <tbody>
              {fasseVerfuegbarkeitZusammen(availabilities).map((g) => (
                <tr key={g.id}>
                  <td>{AVAIL_LABEL[g.status] || g.status}</td>
                  <td>{fmtDate(g.ab_datum)}</td>
                  <td>{g.auslastung_prozent ? `${g.auslastung_prozent} %` : '—'}</td>
                  <td>{g.kommentar}</td>
                  <td>
                    {fmtDate(g.bestaetigungen[0])}
                    {g.bestaetigungen.length > 1 && (
                      <><br /><span className="muted" style={{ fontSize: 12 }}>
                        unverändert bestätigt am {g.bestaetigungen.slice(1).map(fmtDate).join(', ')}
                      </span></>
                    )}
                  </td>
                  <td>{g.source}</td>
                </tr>
              ))}
              {!availabilities.length && (
                <tr><td colSpan={6} className="muted">Noch keine Angabe zur Verfügbarkeit.</td></tr>
              )}
            </tbody>
          </table>
        </>
      )}

      {tab === 'saetze' && (
        <>
        <table className="table">
          <thead><tr><th>Kategorie</th><th>Satz</th><th>Gültig ab</th><th>Erfasst</th></tr></thead>
          <tbody>
            {rates.map((r) => (
              <tr key={r.id}>
                <td>{r.kategorie}</td>
                <td>{r.satz_von_eur}{r.satz_bis_eur ? ` – ${r.satz_bis_eur}` : ''} € / Tag</td>
                <td>{fmtDate(r.gueltig_ab)}</td>
                <td>{fmtDate(r.created_at)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <RateForm onSave={async (payload) => { await api.post(`/api/experts/${id}/rates`, payload); await load(); }} />
        </>
      )}

      {tab === 'kommunikation' && (
        <>
          <p style={{ marginBottom: 12 }}>
            <Link to={`/admin/kommunikation?ids=${id}`} className="btn" style={{ width: 'auto', display: 'inline-flex', padding: '8px 16px', textDecoration: 'none' }}>
              Nachricht senden
            </Link>
          </p>
          {comms ? (
            comms.length ? (
              <table className="table">
                <thead><tr><th>Zeitpunkt</th><th>Typ</th><th>Betreff</th><th>Status</th></tr></thead>
                <tbody>
                  {comms.map((c) => (
                    <tr key={c.id}>
                      <td style={{ whiteSpace: 'nowrap' }}>{new Date(c.sent_at).toLocaleString('de-DE')}</td>
                      <td>{c.typ}</td>
                      <td>{c.betreff}<div className="muted" style={{ whiteSpace: 'pre-line', maxWidth: 480 }}>{(c.body || '').slice(0, 200)}…</div></td>
                      <td><span className={`status status-${c.status === 'gesendet' ? 'freigegeben' : 'inaktiv'}`}>{c.status}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : <p className="sub">Noch keine Kommunikation.</p>
          ) : <p className="sub">Laden…</p>}
        </>
      )}

      {tab === 'verlauf' && (auditRows ? <AuditTable rows={auditRows} /> : <p className="sub">Laden…</p>)}
    </Layout>
  );
}
