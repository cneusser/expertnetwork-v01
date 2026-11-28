require('dotenv').config();
const path = require('path');
const express = require('express');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const cookieParser = require('cookie-parser');
const cors = require('cors');
const { registerJob, registerIntervallJob } = require('./scheduler');
const { db } = require('./db/knex');
const { seed } = require('./db/seed');
const { importAll } = require('./db/import-experts');
const { auditContext, autoAudit } = require('./middleware/audit');
const authRoutes = require('./routes/auth');
const expertRoutes = require('./routes/experts');
const availabilityRoutes = require('./routes/availability');
const auditRoutes = require('./routes/audit');
const searchRoutes = require('./routes/search');
const projectRoutes = require('./routes/projects');
const communicationRoutes = require('./routes/communications');
const vendorRoutes = require('./routes/vendor');
const tenantRoutes = require('./routes/tenants');
const aiRoutes = require('./routes/ai');
const publicRoutes = require('./routes/public');
const { runAvailabilityReminders, runConsentJobs, runSearchAgents, runInviteLifecycle, runProviderDigest, runProfilCheck, runVorregLoeschfrist, runGeplanteRundmails } = require('./jobs');
const { startScheduler } = require('./scheduler');

// Ein fehlgeschlagener Mail-Versand o. ä. darf den Server nie mitreißen.
process.on('unhandledRejection', (e) => console.error('UNHANDLED REJECTION:', e?.message || e));
process.on('uncaughtException', (e) => console.error('UNCAUGHT EXCEPTION:', e?.message || e));

const app = express();
app.set('trust proxy', 1); // Railway-Proxy → korrekte req.ip

// Sicherheits-Header (CSP folgt separat, SPA-kompatibel konfiguriert)
app.use(helmet({ contentSecurityPolicy: false, crossOriginEmbedderPolicy: false }));

// CSRF-Schutz (Defense in Depth zu SameSite=lax-Cookies): Bei mutierenden
// Requests MIT Origin-Header muss der Origin zum eigenen Host passen.
app.use((req, res, next) => {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return next();
  const origin = req.headers.origin;
  if (!origin) return next(); // Nicht-Browser-Clients/ältere Browser
  try {
    const host = new URL(origin).host;
    const ownHosts = [req.headers.host, process.env.APP_URL ? new URL(process.env.APP_URL).host : null,
      process.env.RAILWAY_PUBLIC_DOMAIN || null, 'localhost:5173'].filter(Boolean);
    if (!ownHosts.includes(host)) return res.status(403).json({ error: 'Ungültiger Origin' });
  } catch { return res.status(403).json({ error: 'Ungültiger Origin' }); }
  next();
});

// Brute-Force-Schutz auf Auth-Routen (Limit per Env AUTH_RATE_LIMIT anpassbar)
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: Number(process.env.AUTH_RATE_LIMIT) || 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Zu viele Versuche — bitte in 15 Minuten erneut versuchen.' },
});
app.use(['/api/auth/login', '/api/auth/register', '/api/auth/forgot-password',
  '/api/auth/reset-password', '/api/auth/accept-invite'], authLimiter);

app.use(express.json({ limit: '1mb' }));
app.use(cookieParser());
if (process.env.NODE_ENV !== 'production') {
  app.use(cors({ origin: 'http://localhost:5173', credentials: true }));
}

// Audit-Prinzip: Kontext + Auto-Logging für ALLE Routen (Grundregel Sprint 0).
app.use(auditContext);
app.use('/api', autoAudit);

app.get('/api/health', (_req, res) => res.json({ ok: true, app: 'expertnetwork', sprint: 0 }));
app.use('/api/auth', authRoutes);
app.use('/api/experts', expertRoutes);
app.use('/api/mails', require('./routes/inbound')); // v1.14.0: Webhook OHNE Login, eigener Schutz
app.use('/api/mails', require('./routes/mails'));
app.use('/api/partner', require('./routes/partner'));
app.use('/api/ratings', require('./routes/ratings'));
app.use('/api/provider', require('./routes/provider'));
app.use('/api/skills', require('./routes/skills'));
app.use('/api/availability', availabilityRoutes);
app.use('/api/audit', auditRoutes);
app.use('/api/search', searchRoutes);
app.use('/api/projects', projectRoutes);
app.use('/api/communications', communicationRoutes);
app.use('/api/vendor', vendorRoutes);
app.use('/api/tenants', tenantRoutes);
app.use('/api/ai', aiRoutes);
app.use('/api/public', publicRoutes);
app.use('/api/billing', require('./routes/billing'));
app.use('/api/ansprache', require('./routes/ansprache'));
app.use('/api/kapitalpartner', require('./routes/kapitalpartner').router);
app.use('/api/phalanx-os', require('./routes/phalanxos'));
app.use('/api/adressen', require('./routes/adressen'));
app.use('/api/konfig', require('./routes/konfig').router);
app.use('/api/anfragen', require('./routes/anfragen'));
app.use('/api/vorlagen', require('./routes/vorlagen'));
app.use('/api/kandidatenanfrage', require('./routes/kandidatenanfrage'));
app.use('/api/kunden', require('./routes/kunden'));
app.use('/api/bericht', require('./routes/bericht').router);
app.use('/api', require('./routes/handover')); // Uebergabe an Capitalmatch (Admin + Maschine)
app.use('/api/changelog', require('./routes/changelog').router); // v1.62.0: Was steckt hinter der Versionsnummer

// Produktion: gebauten Client ausliefern (ein Railway-Service für beides).
const clientDist = path.join(__dirname, '..', 'client', 'dist');

/*
 * v1.61.3 — Markenbilder duerfen von aussen geladen werden.
 *
 * Helmet setzt auf jede Antwort `Cross-Origin-Resource-Policy:
 * same-origin`. Fuer API-Antworten ist das richtig und bleibt. Fuer das
 * Logo ist es falsch, und zwar an zwei Stellen gleichzeitig:
 *
 *   - Die Mailvorschau in der Verwaltung zeigt das HTML in einem
 *     abgeschotteten Rahmen (`sandbox=""`). Der hat keinen eigenen
 *     Ursprung, also ist jedes Bild fuer ihn fremd, und der Browser
 *     verwirft es. Genau deshalb stand dort ein leerer Rahmen, obwohl
 *     APP_URL gesetzt und die Datei erreichbar war.
 *   - Ein Mailprogramm laedt das Logo ohnehin von fremdem Ursprung aus.
 *
 * Ein oeffentliches Logo ist nichts, was geschuetzt werden muesste: Es
 * steht so schon auf phalanx.de. Deshalb hier, und nur hier, die
 * Freigabe. Die Regel greift vor `express.static`, damit sie auch fuer
 * Dateien gilt, die von dort kommen.
 */
app.use((req, res, next) => {
  if (/\.(png|jpe?g|gif|svg|webp|ico)$/i.test(req.path)) {
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  }
  next();
});
app.use(express.static(clientDist));
app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api/')) return next();
  res.sendFile(path.join(clientDist, 'index.html'), (err) => err && next());
});

// Zentraler Fehler-Handler: nie Stacktraces an Clients, Multer/Upload-Fehler als 400.
app.use((err, _req, res, _next) => {
  const clientError = err?.message === 'Nur PDF erlaubt' || err?.name === 'MulterError';
  if (!clientError) console.error('UNBEHANDELTER FEHLER:', err);
  res.status(clientError ? 400 : 500).json({ error: clientError ? err.message : 'Interner Fehler' });
});

const PORT = process.env.PORT || 3001;

async function waitForDb(retries = 15, delayMs = 3000) {
  // Railway: Postgres/Private Networking kann beim Kaltstart einige Sekunden
  // brauchen — statt Crash-Loop warten wir mit klarer Diagnose.
  for (let i = 1; i <= retries; i++) {
    try {
      await db.raw('select 1');
      return;
    } catch (e) {
      console.log(`DB nicht erreichbar (Versuch ${i}/${retries}): ${e.message}`);
      if (i === retries) throw e;
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
}

async function start() {
  if (!process.env.DATABASE_URL) {
    console.error(
      'FEHLER: DATABASE_URL ist nicht gesetzt.\n' +
      'Railway: im App-Service unter "Variables" anlegen mit dem Wert ${{Postgres.DATABASE_URL}}\n' +
      '(Referenz auf den PostgreSQL-Service; Namen ggf. anpassen, siehe README).'
    );
    process.exit(1);
  }
  // Migrationen + idempotentes Seeding bei jedem Start (Lehre aus phalanx-v01).
  await waitForDb();
  await db.migrate.latest();
  await seed();
  await importAll(); // kuratierte Expertenprofile (idempotent)
  registerJob('availability-reminders', runAvailabilityReminders);
  registerJob('consent-jobs', runConsentJobs);
  registerJob('search-agents', runSearchAgents);
  registerJob('invite-lifecycle', runInviteLifecycle);
  registerJob('provider-digest', runProviderDigest);
  registerJob('profil-check', runProfilCheck); // quartalsweise Nachfrage, ob das Profil noch stimmt
  registerJob('vorreg-loeschfrist', runVorregLoeschfrist); // Aufbewahrungsfrist fuer vorbereitete Kontakte

  // v1.32.0: Abgleich mit dem Phalanx-OS-Datenpool. Laeuft oefter als der
  // Tageslauf, PHALANX_SYNC_INTERVALL_MIN=0 schaltet ihn ab.
  const { laufAlleMandanten } = require('./sync/phalanxpool');
  registerIntervallJob('phalanx-pool-sync', process.env.PHALANX_SYNC_INTERVALL_MIN || 30, laufAlleMandanten);
  // v1.54.0: Alle fünf Minuten, damit "Montag um 9" auch Montag um 9 heißt.
  // Der Job tut nichts, solange nichts freigegeben und fällig ist.
  registerIntervallJob('rundmail-geplant', process.env.RUNDMAIL_INTERVALL_MIN || 5, runGeplanteRundmails);

  // v1.40.0: Stunden nach Phalanx OS. Einmal am Tag reicht, Leistungsnachweise
  // ändern sich nicht im Minutentakt. Wer früher will, drückt den Knopf.
  const { laufAlleMandanten: zeitenLauf } = require('./sync/phalanxzeiten');
  registerJob('phalanx-zeiten', zeitenLauf);
  startScheduler();
  /*
   * v1.61.2 — Sagen, wohin die Links zeigen.
   *
   * Steht weder APP_URL noch RAILWAY_PUBLIC_DOMAIN, rät die Anwendung.
   * Das Raten ist im Betrieb richtig geraten, aber eine Rundmail, deren
   * Abmeldelinks ins Leere zeigen, lässt sich nicht zurückholen. Also
   * steht die Adresse beim Start im Protokoll, und wenn sie geraten ist,
   * steht es dabei.
   */
  const { appUrl, geraten } = require('./utils/appUrl');
  console.log(`Links in Mails zeigen auf ${appUrl()}${geraten() ? ' (geraten, APP_URL nicht gesetzt)' : ''}`);

  app.listen(PORT, () => console.log(`Phalanx Expert Network Server auf Port ${PORT}`));
}

if (require.main === module) {
  start().catch((e) => { console.error('Startfehler:', e); process.exit(1); });
}

module.exports = { app, start };
