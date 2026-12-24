const express = require('express');
const bcrypt = require('bcryptjs');
const { z } = require('zod');
const { db } = require('../db/knex');
const { signSession, signPurposeToken, verifyToken } = require('../utils/tokens');
const { requireAuth, requireRole } = require('../middleware/auth');
const { getMailProvider } = require('../providers/mail');
const { verificationMail, passwordResetMail } = require('../providers/mail/templates');
const { CONSENT_VERSION, CONSENT_ZWECK, CONSENT_TEXT, consentExpiry } = require('../consent');
const { ersterFehler } = require('../utils/eingabefehler');

const router = express.Router();
const DEFAULT_TENANT_SLUG = 'phalanx';

const cookieOpts = {
  httpOnly: true,
  sameSite: 'lax',
  secure: process.env.NODE_ENV === 'production',
  maxAge: 7 * 24 * 60 * 60 * 1000,
};

const registerSchema = z.object({
  email: z.string().email('Ungültige E-Mail-Adresse'),
  password: z.string().min(10, 'Passwort: mindestens 10 Zeichen'),
  consent: z.literal(true, { errorMap: () => ({ message: 'Einwilligung erforderlich' }) }),
  vorname: z.string().max(100).optional(),
  nachname: z.string().max(100).optional(),
  // v1.25.0: freiwillig, hilft beim Zuordnen eines vorbereiteten Profils
  linkedin: z.string().max(300).optional(),
});

/** Einwilligungstext für das Registrierungsformular. */
router.get('/consent-text', (_req, res) => {
  res.json({ version: CONSENT_VERSION, zweck: CONSENT_ZWECK, text: CONSENT_TEXT });
});

/** Registrierung (Rolle expert) + Consent-Record + Verifizierungs-Mail. */
/**
 * v1.25.0 — Einmalige Bitte, das übernommene Profil zu vervollständigen.
 * Läuft nur nach einer Zusammenführung, deshalb genau einmal je Person.
 * Ein Fehler beim Versand darf die Registrierung nie scheitern lassen.
 */
async function bitteProfilErgaenzen(expert, tenantId) {
  try {
    const { getTemplate, render } = require('../utils/mailTemplates');
    const { getMailProvider } = require('../providers/mail');
    const APP_URL = process.env.APP_URL ||
      (process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : 'http://localhost:5173');
    const tpl = await getTemplate(tenantId, 'profil_ergaenzen');
    const msg = render(tpl, {
      vorname: expert.vorname, nachname: expert.nachname,
      link: `${APP_URL}/profil`, link_label: 'Profil vervollständigen',
    });
    await getMailProvider().send({ to: expert.email, ...msg }, { tenantId, templateKey: 'profil_ergaenzen' });
  } catch (e) {
    console.error('Mail "Profil ergänzen" fehlgeschlagen:', e.message);
  }
}

/**
 * v1.25.0 — Zuordnung bei der Selbstregistrierung.
 *
 * Sucht einen vorbereiteten Datensatz über E-Mail, LinkedIn und Namensschlüssel.
 * Genau ein Treffer: übernehmen. Mehrere Namenstreffer: nicht raten, stattdessen
 * ein normales Profil anlegen; der Fall landet in der Admin-Warteliste
 * "Zuordnung prüfen". Kein Treffer: normale Selbstregistrierung.
 * Liefert { expert, zusammengefuehrt, mehrdeutig }.
 */
async function zuordnenOderAnlegen(user, { tenantId, vorname, nachname, linkedin, minimalprofilId = null }) {
  const { findePerson, uebernehmen } = require('../utils/vorregistrierung');
  const { nameKey, linkedinKey } = require('../utils/normalisieren');

  const fund = await findePerson(tenantId, { email: user.email, linkedin, vorname, nachname }, { nurVorregistriert: true });
  if (fund.treffer && !fund.mehrdeutig) {
    const expert = await uebernehmen(fund.treffer.id, user, { vorname, nachname, linkedin, minimalprofilId });
    await bitteProfilErgaenzen(expert, tenantId);
    return { expert, zusammengefuehrt: true, mehrdeutig: false, weg: fund.weg };
  }

  const vorhanden = await db('experts').where({ user_id: user.id }).first();
  if (vorhanden) return { expert: vorhanden, zusammengefuehrt: false, mehrdeutig: fund.mehrdeutig };

  const [expert] = await db('experts').insert({
    tenant_id: tenantId,
    user_id: user.id,
    vorname,
    nachname,
    email: user.email,
    linkedin: linkedinKey(linkedin),
    name_key: nameKey(vorname, nachname),
    status: 'registriert',
  }).returning('*');
  return { expert, zusammengefuehrt: false, mehrdeutig: fund.mehrdeutig };
}

router.post('/register', async (req, res) => {
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: ersterFehler(parsed.error) });
  }
  const { email, password } = parsed.data;

  const tenant = await db('tenants').where({ slug: DEFAULT_TENANT_SLUG }).first();
  if (!tenant) return res.status(500).json({ error: 'Tenant fehlt (Seed ausführen)' });

  const existing = await db('users').whereRaw('lower(trim(email)) = ?', [email.trim().toLowerCase()]).first();
  if (existing) {
    // v1.25.2 — Wer schon eingeladen wurde, landet über den allgemeinen Link sonst
    // vor einer Wand ("bereits registriert"), obwohl er nie ein Passwort hatte.
    // In dem Fall schicken wir die Einladung noch einmal, statt abzuweisen.
    const offen = await db('experts').where({ user_id: existing.id, status: 'eingeladen' }).first();
    const consent = await db('consents').where({ user_id: existing.id, zweck: CONSENT_ZWECK })
      .whereNull('revoked_at').first();
    if (offen && !consent) {
      try {
        const { getTemplate, render } = require('../utils/mailTemplates');
        const APP_URL = process.env.APP_URL ||
          (process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : 'http://localhost:5173');
        const token = signPurposeToken(existing.id, 'expert-invite', '14d');
        const tpl = await getTemplate(existing.tenant_id, 'einladung_neu');
        const msg = render(tpl, {
          vorname: offen.vorname, nachname: offen.nachname,
          link: `${APP_URL}/einladung?token=${encodeURIComponent(token)}`, link_label: 'Profil anlegen',
        });
        await getMailProvider().send({ to: existing.email, ...msg },
          { tenantId: existing.tenant_id, templateKey: 'einladung_neu' });
      } catch (e) { console.error('Einladung erneut senden fehlgeschlagen:', e.message); }
      return res.status(200).json({
        ok: true, einladung_erneut: true,
        message: 'Für diese Adresse liegt schon eine Einladung von uns vor. Wir haben dir den Link gerade noch einmal geschickt, schau bitte in dein Postfach. Darüber vergibst du dein Passwort.',
      });
    }
    return res.status(409).json({ error: 'E-Mail-Adresse bereits registriert' });
  }

  const passwordHash = await bcrypt.hash(password, 10);
  const [user] = await db('users')
    .insert({
      tenant_id: tenant.id,
      email: email.toLowerCase(),
      password_hash: passwordHash,
      role: 'expert',
      is_approved: false,
    })
    .returning(['id', 'email', 'tenant_id']);

  await db('consents').insert({
    tenant_id: tenant.id,
    user_id: user.id,
    zweck: CONSENT_ZWECK,
    text_version: CONSENT_VERSION,
    expires_at: consentExpiry(),
  });

  // v1.19.1 — BUGFIX: Selbstregistrierte Experten brauchen auch ein Profil,
  // sonst tauchen sie nirgends in der Expertenverwaltung auf.
  // v1.25.0 — Vorher prüfen, ob wir diese Person schon vorbereitet haben. Wenn ja,
  // wird der vorbereitete Datensatz übernommen, statt einen zweiten anzulegen.
  const [vorname, ...rest] = String(parsed.data.vorname || email.split('@')[0]).trim().split(' ');
  const nachname = (parsed.data.nachname || rest.join(' ') || '(offen)').slice(0, 100);
  const zugeordnet = await zuordnenOderAnlegen(user, {
    tenantId: tenant.id,
    vorname: vorname.slice(0, 100),
    nachname,
    linkedin: parsed.data.linkedin,
  });

  await db('audit_log').insert({
    tenant_id: tenant.id,
    actor_id: user.id,
    action: 'user.register',
    resource: 'users',
    resource_id: user.id,
    new_value_json: JSON.stringify({ email: user.email, role: 'expert', consent: CONSENT_VERSION }),
    ip: req.ip,
  });

  const token = signPurposeToken(user.id, 'verify-email', '7d');
  try {
    await getMailProvider().send({ to: user.email, ...verificationMail(token) },
      { tenantId: user.tenant_id, templateKey: 'verify-email', einzelkorrespondenz: true });
  } catch (e) {
    console.error('Mail-Versand fehlgeschlagen (Verifizierung):', e.message);
    return res.status(201).json({
      ok: true,
      message: 'Registrierung erfolgreich, aber die Bestätigungs-E-Mail konnte nicht versendet werden. Bitte kontaktieren Sie die Phalanx GmbH.',
    });
  }

  res.status(201).json({ ok: true, message: 'Registrierung erfolgreich. Bitte E-Mail bestätigen.' });
});

/**
 * v1.1.0 — Kunden-Selbstregistrierung (öffentlich, Freigabe durch Admin).
 * Legt users(role=vendor, is_approved=false) + vendor_profiles an.
 */
router.post('/register-kunde', async (req, res) => {
  const b = req.body || {};
  const email = String(b.email || '').toLowerCase().trim();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return res.status(400).json({ error: 'Ungültige E-Mail-Adresse' });
  if (!b.password || String(b.password).length < 10) return res.status(400).json({ error: 'Passwort: mindestens 10 Zeichen' });
  if (b.consent !== true) return res.status(400).json({ error: 'Zustimmung zu AGB/Datenschutz erforderlich' });
  if (!b.firmenname || String(b.firmenname).length < 2) return res.status(400).json({ error: 'Firmenname erforderlich' });
  const ap = b.ansprechpartner || {};
  if (!ap.vorname || !ap.nachname) return res.status(400).json({ error: 'Ansprechpartner (Vor-/Nachname) erforderlich' });

  const tenant = await db('tenants').where({ slug: DEFAULT_TENANT_SLUG }).first();
  if (await db('users').where({ email }).first()) return res.status(409).json({ error: 'E-Mail-Adresse bereits registriert' });

  const [user] = await db('users').insert({
    tenant_id: tenant.id,
    email,
    password_hash: await bcrypt.hash(String(b.password), 10),
    role: 'vendor',
    is_approved: false,
  }).returning('*');

  await db('vendor_profiles').insert({
    tenant_id: tenant.id,
    user_id: user.id,
    firmenname: String(b.firmenname).slice(0, 150),
    branche: b.branche ? String(b.branche).slice(0, 100) : null,
    telefon: b.telefon ? String(b.telefon).slice(0, 40) : null,
    adresse_json: JSON.stringify(b.adresse || {}),
    ansprechpartner_json: JSON.stringify({
      anrede: ap.anrede || null, titel: ap.titel || null,
      vorname: String(ap.vorname).slice(0, 100), nachname: String(ap.nachname).slice(0, 100),
      position: ap.position ? String(ap.position).slice(0, 100) : null,
    }),
  });

  await db('audit_log').insert({
    tenant_id: tenant.id, actor_id: user.id, action: 'vendor.register',
    resource: 'users', resource_id: user.id,
    new_value_json: JSON.stringify({ email, firmenname: b.firmenname }), ip: req.ip,
  });

  try {
    const token = signPurposeToken(user.id, 'verify-email', '7d');
    await getMailProvider().send({ to: email, ...verificationMail(token) },
      { templateKey: 'verify-email', einzelkorrespondenz: true });
  } catch (e) { console.error('Mail-Versand fehlgeschlagen (Kunden-Verifizierung):', e.message); }

  // v1.37.0: Das Büro erfährt davon. Ein Kundenkonto entsteht gesperrt und
  // wartet auf Freigabe. Ohne diese Nachricht könnte jemand wochenlang vor
  // einer verschlossenen Tür stehen, ohne dass es auffällt.
  try {
    const admin = await db('users').where({ tenant_id: tenant.id, role: 'admin' }).orderBy('id').first();
    if (admin) {
      const APP_URL = process.env.APP_URL
        || (process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : 'http://localhost:5173');
      await getMailProvider().send({
        to: admin.email,
        subject: `Neuer Kunde wartet auf Freigabe: ${b.firmenname}`,
        html: `<p>Ein Unternehmen hat sich als Kunde registriert und wartet auf die Freigabe:</p>
<p><strong>${b.firmenname}</strong><br />${email}</p>
<p>Ohne Freigabe kommt der Zugang nicht in den Kundenbereich.</p>
<p><a href="${APP_URL}/admin/kunden">Zur Kundenverwaltung</a></p>`,
        text: `Neuer Kunde wartet auf Freigabe: ${b.firmenname} (${email}). ${APP_URL}/admin/kunden`,
      }, { tenantId: tenant.id, templateKey: 'kunde_wartet_intern', einzelkorrespondenz: true });
    }
  } catch (e) { console.error('Hinweis an das Büro fehlgeschlagen:', e.message); }

  res.status(201).json({ ok: true, message: 'Registrierung eingegangen. Bitte E-Mail bestätigen — die Phalanx GmbH schaltet Ihren Zugang anschließend frei.' });
});

/** E-Mail-Verifizierung per Token-Link. */
router.post('/verify', async (req, res) => {
  try {
    const payload = verifyToken(req.body.token, 'verify-email');
    const user = await db('users').where({ id: payload.sub }).first();
    if (!user) return res.status(404).json({ error: 'Benutzer nicht gefunden' });
    if (!user.email_verified_at) {
      await db('users').where({ id: user.id }).update({ email_verified_at: db.fn.now() });
      await db('audit_log').insert({
        tenant_id: user.tenant_id,
        actor_id: user.id,
        action: 'user.verify_email',
        resource: 'users',
        resource_id: user.id,
        ip: req.ip,
      });
    }
    // v1.25.0 — Zweiter Versuch der Zuordnung: bei der Registrierung war die
    // Adresse noch unbestätigt, und manche tragen LinkedIn erst später nach.
    const profil = await db('experts').where({ user_id: user.id }).first();
    if (profil && !profil.vorreg_zusammengefuehrt_am) {
      await zuordnenOderAnlegen(user, {
        tenantId: user.tenant_id,
        vorname: profil.vorname,
        nachname: profil.nachname,
        linkedin: profil.linkedin,
        minimalprofilId: profil.id,
      });
    }
    res.json({ ok: true, message: 'E-Mail-Adresse bestätigt.' });
  } catch {
    res.status(400).json({ error: 'Link ungültig oder abgelaufen' });
  }
});

/** Login → JWT im httpOnly-Cookie. */
router.post('/login', async (req, res) => {
  const { email, password } = req.body || {};
  if (!email || !password) return res.status(400).json({ error: 'E-Mail und Passwort erforderlich' });

  // v1.24.2: gegen die gespeicherte Adresse ohne Ruecksicht auf Gross- und
  // Kleinschreibung vergleichen, sonst sperren importierte Konten aus.
  const user = await db('users').whereRaw('lower(trim(email)) = ?', [String(email).trim().toLowerCase()]).first();
  const valid = user && (await bcrypt.compare(password, user.password_hash));
  if (!valid) return res.status(401).json({ error: 'E-Mail oder Passwort falsch' });
  if (!user.email_verified_at) {
    return res.status(403).json({ error: 'Bitte bestätigen Sie zuerst Ihre E-Mail-Adresse.' });
  }

  await db('audit_log').insert({
    tenant_id: user.tenant_id,
    actor_id: user.id,
    action: 'auth.login',
    resource: 'users',
    resource_id: user.id,
    ip: req.ip,
  });

  res.cookie('session', signSession(user), cookieOpts);
  res.json({ ok: true, user: { id: user.id, email: user.email, role: user.role, isApproved: user.is_approved } });
});

router.post('/logout', (_req, res) => {
  res.clearCookie('session', { ...cookieOpts, maxAge: 0 });
  res.json({ ok: true });
});

/** Aktueller Benutzer (für Client-Bootstrapping). */
router.get('/me', requireAuth, async (req, res) => {
  const user = await db('users').where({ id: req.user.id }).first();
  if (!user) return res.status(404).json({ error: 'Benutzer nicht gefunden' });
  res.json({
    user: {
      id: user.id,
      email: user.email,
      role: user.role,
      isApproved: user.is_approved,
      impersonated: Boolean(req.user.impersonatedBy),
    },
  });
});

/** Konto ändern (alle Rollen): E-Mail-Adresse — auditiert mit Alt/Neu. */
router.put('/account', requireAuth, async (req, res) => {
  const email = String(req.body?.email || '').toLowerCase().trim();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return res.status(400).json({ error: 'Ungültige E-Mail-Adresse' });
  const user = await db('users').where({ id: req.user.id }).first();
  if (email === user.email) return res.json({ ok: true, message: 'Keine Änderung.' });
  const taken = await db('users').where({ email }).first();
  if (taken) return res.status(409).json({ error: 'E-Mail-Adresse bereits vergeben' });
  await db('users').where({ id: user.id }).update({ email });
  await db('experts').where({ user_id: user.id }).update({ email }); // Expertenprofil synchron halten
  await db('audit_log').insert({
    tenant_id: user.tenant_id,
    actor_id: user.id,
    action: 'account.email_change',
    resource: 'users',
    resource_id: user.id,
    old_value_json: JSON.stringify({ email: user.email }),
    new_value_json: JSON.stringify({ email }),
    ip: req.ip,
  });
  res.json({ ok: true, message: 'E-Mail-Adresse geändert.' });
});

/** Passwort ändern (alle Rollen) — aktuelles Passwort erforderlich. */
router.post('/change-password', requireAuth, async (req, res) => {
  const { current, next } = req.body || {};
  if (!next || String(next).length < 10) return res.status(400).json({ error: 'Neues Passwort: mindestens 10 Zeichen' });
  const user = await db('users').where({ id: req.user.id }).first();
  if (!user || !(await bcrypt.compare(String(current || ''), user.password_hash))) {
    return res.status(401).json({ error: 'Aktuelles Passwort ist falsch' });
  }
  const newTv = (user.token_version || 0) + 1;
  await db('users').where({ id: user.id }).update({
    password_hash: await bcrypt.hash(String(next), 10),
    token_version: newTv, // alle anderen Sessions invalidieren …
  });
  // … die eigene Sitzung bleibt aktiv (frisches Cookie mit neuer Version)
  res.cookie('session', signSession({ ...user, token_version: newTv }), cookieOpts);
  await db('audit_log').insert({
    tenant_id: user.tenant_id,
    actor_id: user.id,
    action: 'account.password_change',
    resource: 'users',
    resource_id: user.id,
    ip: req.ip,
  });
  res.json({ ok: true, message: 'Passwort geändert.' });
});

/** Eigene Änderungshistorie (alle Rollen). */
router.get('/my-audit', requireAuth, async (req, res) => {
  const rows = await db('audit_log')
    .where({ actor_id: req.user.id })
    .orderBy('ts', 'desc')
    .limit(100);
  res.json({ rows: rows.map((r) => ({ ...r, actor_email: null })) });
});

/**
 * Birdview (Admin): in die Sicht eines Experten schalten.
 * Setzt eine Experten-Session mit Rücksprungmarke (impersonatedBy) — auditiert.
 */
router.post('/impersonate/:userId(\\d+)', requireAuth, requireRole('admin'), async (req, res) => {
  const target = await db('users')
    .where({ id: Number(req.params.userId), tenant_id: req.user.tenantId, role: 'expert' })
    .first();
  if (!target) return res.status(404).json({ error: 'Experten-Konto nicht gefunden' });
  await db('audit_log').insert({
    tenant_id: req.user.tenantId,
    actor_id: req.user.id,
    action: 'auth.birdview_start',
    resource: 'users',
    resource_id: target.id,
    ip: req.ip,
  });
  res.cookie('session', signSession(target, { impersonatedBy: req.user.id }), cookieOpts);
  res.json({ ok: true });
});

/** Birdview beenden — zurück zur Admin-Session. */
router.post('/stop-impersonate', requireAuth, async (req, res) => {
  if (!req.user.impersonatedBy) return res.status(400).json({ error: 'Kein Birdview aktiv' });
  const admin = await db('users').where({ id: req.user.impersonatedBy, role: 'admin' }).first();
  if (!admin) return res.status(400).json({ error: 'Admin-Konto nicht gefunden' });
  await db('audit_log').insert({
    tenant_id: admin.tenant_id,
    actor_id: admin.id,
    action: 'auth.birdview_stop',
    resource: 'users',
    resource_id: req.user.id,
    ip: req.ip,
  });
  res.cookie('session', signSession(admin), cookieOpts);
  res.json({ ok: true });
});

/** Passwort vergessen — antwortet immer gleich (kein User-Enumeration-Leak). */
/**
 * v1.35.0 — Zwei Fälle, eine Adresse.
 *
 * Wer ein Passwort hat und es vergessen hat, bekommt einen Reset-Link. Wer
 * dagegen eingeladen wurde, nie ein Passwort vergeben und nie eingewilligt hat,
 * braucht etwas anderes: die Einladung. Ein Reset-Link würde ihm zwar ein
 * Passwort geben, aber die Einwilligung überspringen, und die ist die
 * Grundlage dafür, dass wir sein Profil überhaupt führen dürfen.
 *
 * Aufgefallen an einem echten Fall: Jemand wurde über LinkedIn angesprochen,
 * versuchte sich anzumelden, bekam "E-Mail oder Passwort falsch", probierte
 * "Passwort vergessen" und landete wieder woanders, als er sollte. Von den
 * eingeladenen Kontakten geht es 185 Menschen genauso, falls sie es versuchen.
 *
 * Die Antwort nach außen bleibt in beiden Fällen dieselbe, damit niemand
 * herausfinden kann, welche Adressen bei uns existieren.
 */
router.post('/forgot-password', async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const user = email ? await db('users').whereRaw('lower(trim(email)) = ?', [email]).first() : null;

  if (user) {
    try {
      const offen = await db('experts').where({ user_id: user.id, status: 'eingeladen' }).first();
      const consent = await db('consents')
        .where({ user_id: user.id, zweck: CONSENT_ZWECK }).whereNull('revoked_at').first();

      if (offen && !consent) {
        const { getTemplate, render } = require('../utils/mailTemplates');
        const APP_URL = process.env.APP_URL
          || (process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : 'http://localhost:5173');
        const token = signPurposeToken(user.id, 'expert-invite', '14d');
        const tpl = await getTemplate(user.tenant_id, 'einladung_bestand');
        const msg = render(tpl, {
          vorname: offen.vorname, nachname: offen.nachname,
          link: `${APP_URL}/einladung?token=${encodeURIComponent(token)}`, link_label: 'Zugang aktivieren',
        });
        await getMailProvider().send({ to: user.email, ...msg },
          { tenantId: user.tenant_id, templateKey: 'einladung_bestand', einzelkorrespondenz: true });
        await db('audit_log').insert({
          tenant_id: user.tenant_id, actor_id: user.id, action: 'auth.einladung_statt_reset',
          resource: 'users', resource_id: user.id, ip: req.ip,
        }).catch(() => {});
      } else {
        const token = signPurposeToken(user.id, 'reset-password', '1h');
        await getMailProvider().send({ to: user.email, ...passwordResetMail(token) },
          { tenantId: user.tenant_id, templateKey: 'reset-password', einzelkorrespondenz: true });
      }
    } catch (e) {
      console.error('Mail-Versand fehlgeschlagen (Passwort vergessen):', e.message);
    }
  }
  res.json({ ok: true, message: 'Falls die Adresse existiert, wurde eine E-Mail versendet.' });
});

router.post('/reset-password', async (req, res) => {
  const { token, password } = req.body || {};
  if (!password || String(password).length < 10) {
    return res.status(400).json({ error: 'Passwort: mindestens 10 Zeichen' });
  }
  try {
    const payload = verifyToken(token, 'reset-password');
    const user = await db('users').where({ id: payload.sub }).first();
    if (!user) return res.status(404).json({ error: 'Benutzer nicht gefunden' });
    await db('users').where({ id: user.id }).update({
      password_hash: await bcrypt.hash(password, 10),
      token_version: (user.token_version || 0) + 1, // alle Sessions invalidieren
      // v1.24.2: Wer den Link aus der Mail anklickt, hat die Adresse nachweislich.
      // Ohne das bleiben administrativ angelegte Konten nach dem Reset ausgesperrt.
      ...(user.email_verified_at ? {} : { email_verified_at: db.fn.now() }),
    });
    await db('audit_log').insert({
      tenant_id: user.tenant_id,
      actor_id: user.id,
      action: 'auth.reset_password',
      resource: 'users',
      resource_id: user.id,
      ip: req.ip,
    });
    res.json({ ok: true, message: 'Passwort geändert. Bitte neu anmelden.' });
  } catch {
    res.status(400).json({ error: 'Link ungültig oder abgelaufen' });
  }
});

/**
 * Einladung annehmen (öffentlich, Token aus der Invite-Mail):
 * Einwilligung erteilen + Passwort vergeben → Konto aktiv, E-Mail verifiziert.
 */
router.post('/accept-invite', async (req, res) => {
  const { token, password, consent } = req.body || {};
  if (consent !== true) return res.status(400).json({ error: 'Einwilligung erforderlich' });
  if (!password || String(password).length < 10) {
    return res.status(400).json({ error: 'Passwort: mindestens 10 Zeichen' });
  }
  try {
    const payload = verifyToken(token, 'expert-invite');
    const user = await db('users').where({ id: payload.sub }).first();
    if (!user) return res.status(404).json({ error: 'Benutzer nicht gefunden' });
    await db('users').where({ id: user.id }).update({
      password_hash: await bcrypt.hash(password, 10),
      email_verified_at: db.fn.now(),
      is_approved: true,
    });
    await db('consents').insert({
      tenant_id: user.tenant_id,
      user_id: user.id,
      zweck: CONSENT_ZWECK,
      text_version: CONSENT_VERSION,
      expires_at: consentExpiry(),
    });
    // v1.32.0: Mit der Annahme liegt die Einwilligung vor, die UWG-Sperre fällt.
    await db('experts').where({ user_id: user.id }).whereIn('status', ['eingeladen', 'registriert'])
      .update({ status: 'freigegeben', werbeeinwilligung: true });
    await db('audit_log').insert({
      tenant_id: user.tenant_id,
      actor_id: user.id,
      action: 'user.accept_invite',
      resource: 'users',
      resource_id: user.id,
      new_value_json: JSON.stringify({ consent: CONSENT_VERSION }),
      ip: req.ip,
    });
    res.json({ ok: true, message: 'Zugang aktiviert. Sie können sich jetzt anmelden.' });
  } catch {
    res.status(400).json({ error: 'Link ungültig oder abgelaufen' });
  }
});

/** Einwilligung widerrufen (angemeldeter Experte) — DSGVO-Self-Service. */
router.post('/revoke-consent', requireAuth, async (req, res) => {
  await db('consents').where({ user_id: req.user.id }).whereNull('revoked_at').update({ revoked_at: db.fn.now() });
  await db('experts').where({ user_id: req.user.id }).update({ status: 'inaktiv' });
  await db('users').where({ id: req.user.id }).increment('token_version', 1); // Sessions beenden
  await db('audit_log').insert({
    tenant_id: req.user.tenantId,
    actor_id: req.user.id,
    action: 'consent.revoked',
    resource: 'consents',
    ip: req.ip,
  });
  res.json({
    ok: true,
    message: 'Einwilligung widerrufen. Ihr Profil ist gesperrt; die Phalanx GmbH wird Ihre Daten löschen bzw. anonymisieren.',
  });
});

/** Einwilligung erneuern (öffentlich, Token aus der Reconsent-Mail). */
router.post('/renew-consent', async (req, res) => {
  try {
    const payload = verifyToken(req.body.token, 'renew-consent');
    const user = await db('users').where({ id: payload.sub }).first();
    if (!user) return res.status(404).json({ error: 'Benutzer nicht gefunden' });
    await db('consents').insert({
      tenant_id: user.tenant_id,
      user_id: user.id,
      zweck: CONSENT_ZWECK,
      text_version: CONSENT_VERSION,
      expires_at: consentExpiry(),
    });
    await db('experts').where({ user_id: user.id, status: 'inaktiv' })
      .update({ status: 'freigegeben', werbeeinwilligung: true });
    await db('audit_log').insert({
      tenant_id: user.tenant_id,
      actor_id: user.id,
      action: 'consent.renewed',
      resource: 'consents',
      new_value_json: JSON.stringify({ version: CONSENT_VERSION }),
      ip: req.ip,
    });
    res.json({ ok: true, message: 'Einwilligung erneuert — vielen Dank.' });
  } catch {
    res.status(400).json({ error: 'Link ungültig oder abgelaufen' });
  }
});


/* ---------------- v1.6.0 LinkedIn OIDC ---------------- */
const linkedin = require('../utils/linkedinOidc');

/** Für den Login-Button: ist LinkedIn konfiguriert? */
router.get('/linkedin/status', (_req, res) => res.json({ enabled: linkedin.enabled() }));

/** Start des OIDC-Flows: Redirect zu LinkedIn mit CSRF-State. */
router.get('/linkedin', (req, res) => {
  if (!linkedin.enabled()) return res.redirect('/login?error=linkedin-nicht-konfiguriert');
  const state = require('crypto').randomBytes(16).toString('hex');
  res.cookie('li_state', state, { ...cookieOpts, maxAge: 10 * 60 * 1000 });
  res.redirect(linkedin.authorizeUrl(state));
});

/**
 * Callback: Code gegen Userinfo tauschen und mit BESTEHENDEM Konto verknüpfen.
 * Bewusst KEINE automatische Kontoanlage — Registrierung (inkl. Einwilligung)
 * läuft weiterhin über die regulären Flows (DSGVO-Vorgabe).
 */
router.get('/linkedin/callback', async (req, res) => {
  const { code, state, error } = req.query;
  const expected = req.cookies?.li_state;
  res.clearCookie('li_state', { ...cookieOpts, maxAge: 0 });
  if (error) return res.redirect('/login?error=linkedin-abgebrochen');
  if (!code || !state || !expected || String(state) !== String(expected)) {
    return res.redirect('/login?error=linkedin-state');
  }
  try {
    const info = await linkedin.fetchUserinfo(String(code));
    if (!info?.sub) return res.redirect('/login?error=linkedin-fehler');

    let user = await db('users').where({ linkedin_sub: info.sub }).first();
    if (!user && info.email) {
      user = await db('users').where({ email: String(info.email).toLowerCase() }).first();
      if (user) {
        await db('users').where({ id: user.id }).update({
          linkedin_sub: info.sub,
          ...(user.email_verified_at || !info.email_verified ? {} : { email_verified_at: db.fn.now() }),
        });
        await db('audit_log').insert({
          tenant_id: user.tenant_id, actor_id: user.id, action: 'auth.linkedin_linked',
          resource: 'users', resource_id: user.id,
          new_value_json: JSON.stringify({ linkedin_sub: info.sub }), ip: req.ip,
        });
        user = await db('users').where({ id: user.id }).first();
      }
    }
    if (!user) return res.redirect('/login?error=linkedin-kein-konto');
    if (!user.email_verified_at) return res.redirect('/login?error=email-nicht-bestaetigt');

    await db('audit_log').insert({
      tenant_id: user.tenant_id, actor_id: user.id, action: 'auth.login',
      resource: 'users', resource_id: user.id,
      new_value_json: JSON.stringify({ quelle: 'linkedin' }), ip: req.ip,
    });
    res.cookie('session', signSession(user), cookieOpts);
    res.redirect(user.role === 'vendor' ? '/vendor' : ['admin', 'tenant_owner'].includes(user.role) ? '/admin' : '/dashboard');
  } catch (e) {
    console.error('LinkedIn-Callback:', e.message);
    res.redirect('/login?error=linkedin-fehler');
  }
});

/* ---------------- v1.32.0 Anmeldung über Phalanx OS ---------------- */
const phalanxOs = require('../utils/phalanxOs');

/** Der Knopf auf der Anmeldeseite erscheint nur, wenn die Strecke eingerichtet ist. */
router.get('/phalanx/status', (_req, res) => res.json({
  enabled: phalanxOs.eingerichtet(),
  redirect_uri: phalanxOs.redirectUri(),
}));

/**
 * Start. Verifier und Einmalkennung wandern in ein kurzlebiges Cookie, nicht
 * in die Adresszeile. Zehn Minuten reichen für jeden Anmeldevorgang und
 * begrenzen das Fenster für einen abgefangenen Rücksprung.
 */
router.get('/phalanx', async (req, res) => {
  if (!phalanxOs.eingerichtet()) return res.redirect('/login?error=phalanx-nicht-konfiguriert');
  try {
    const { url, verifier, state, nonce } = await phalanxOs.anmeldeStart();
    const kurz = { ...cookieOpts, maxAge: 10 * 60 * 1000 };
    res.cookie('px_state', state, kurz);
    res.cookie('px_verifier', verifier, kurz);
    res.cookie('px_nonce', nonce, kurz);
    res.redirect(url);
  } catch (e) {
    console.error('Phalanx-OS-Start:', e.message);
    res.redirect('/login?error=phalanx-nicht-erreichbar');
  }
});

/**
 * Rückkehr aus Phalanx OS.
 *
 * Verknüpft wird über `sub`. Beim allerersten Mal erlauben wir die Verknüpfung
 * über die E-Mail, aber nur unter drei Bedingungen gleichzeitig: Die Adresse
 * ist dort verifiziert, hier existiert ein Konto damit, und dieses Konto ist
 * ein Admin- oder Staff-Konto. Ein neues Admin-Konto entsteht hier nie, sonst
 * könnte jeder, der in Phalanx OS ein Konto anlegt, sich hier Rechte holen.
 *
 * Für Experten ist dieser Weg bewusst zu. Deren Registrierung braucht die
 * Einwilligung, und die holt man nicht über einen fremden Anmeldedienst ein.
 */
const SSO_ROLLEN = ['admin', 'tenant_owner'];

router.get('/phalanx/callback', async (req, res) => {
  const { code, state, error } = req.query;
  const erwartet = req.cookies?.px_state;
  const verifier = req.cookies?.px_verifier;
  const nonce = req.cookies?.px_nonce;
  const weg = { ...cookieOpts, maxAge: 0 };
  res.clearCookie('px_state', weg);
  res.clearCookie('px_verifier', weg);
  res.clearCookie('px_nonce', weg);

  if (error) return res.redirect('/login?error=phalanx-abgebrochen');
  if (!code || !state || !erwartet || String(state) !== String(erwartet) || !verifier) {
    return res.redirect('/login?error=phalanx-state');
  }

  try {
    const info = await phalanxOs.anmeldeAbschluss(String(code), verifier, nonce);

    let user = await db('users').where({ phalanx_os_sub: info.sub }).first();

    if (!user) {
      if (!info.email || !info.email_verified) return res.redirect('/login?error=phalanx-kein-konto');
      const kandidat = await db('users').whereRaw('lower(trim(email)) = ?', [info.email]).first();
      if (!kandidat || !SSO_ROLLEN.includes(kandidat.role)) {
        return res.redirect('/login?error=phalanx-kein-konto');
      }
      await db('users').where({ id: kandidat.id }).update({
        phalanx_os_sub: info.sub,
        ...(kandidat.email_verified_at ? {} : { email_verified_at: db.fn.now() }),
      });
      await db('audit_log').insert({
        tenant_id: kandidat.tenant_id, actor_id: kandidat.id, action: 'auth.phalanx_verknuepft',
        resource: 'users', resource_id: kandidat.id,
        new_value_json: JSON.stringify({ sub: info.sub, rollen_dort: info.roles }), ip: req.ip,
      });
      user = await db('users').where({ id: kandidat.id }).first();
    }

    // Die Rolle hier gilt, nicht die in Phalanx OS. Wer dort Rechte bekommt,
    // bekommt sie hier nicht automatisch dazu.
    if (!SSO_ROLLEN.includes(user.role)) return res.redirect('/login?error=phalanx-keine-berechtigung');

    await db('audit_log').insert({
      tenant_id: user.tenant_id, actor_id: user.id, action: 'auth.login',
      resource: 'users', resource_id: user.id,
      new_value_json: JSON.stringify({ quelle: 'phalanx-os' }), ip: req.ip,
    });
    res.cookie('session', signSession(user), cookieOpts);
    res.redirect('/admin');
  } catch (e) {
    console.error('Phalanx-OS-Callback:', e.message);
    res.redirect('/login?error=phalanx-fehler');
  }
});

module.exports = router;
