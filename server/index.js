require('dotenv').config();
const path = require('path');
const express = require('express');
const helmet = require('helmet');
const compression = require('compression');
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

/*
 * Sicherheits-Header.
 *
 * v1.64.0: Die Content-Security-Policy ist dazugekommen. Sie steht in
 * utils/csp.js, mitsamt der Begründung für jedes Zugeständnis, und läuft
 * zunächst nur im Meldebetrieb — eine zu enge Regel macht Seiten weiss,
 * und zwar erst beim Aufruf, nicht beim Bauen. Umgeschaltet wird über
 * CSP_MODUS=erzwingen.
 */
const { helmetEinstellung: cspEinstellung, modus: cspModus, MELDEWEG } = require('./utils/csp');
app.use(helmet({ contentSecurityPolicy: cspEinstellung(), crossOriginEmbedderPolicy: false }));

/*
 * Wohin der Browser einen Verstoss meldet.
 *
 * Ohne diese Stelle sind die Meldungen wertlos: Der Browser schickt sie
 * ins Leere und niemand erfährt, was die Regel bricht. Sie steht vor
 * express.json(), weil Browser hier einen eigenen Inhaltstyp schicken
 * (`application/csp-report`), den der normale Leser nicht annimmt.
 *
 * Offen und ohne Anmeldung, denn ein Verstoss kann auf der Anmeldeseite
 * passieren. Die Begrenzung weiter unten verhindert, dass jemand das
 * Protokoll damit flutet.
 */
app.post(MELDEWEG,
  express.json({ type: ['application/csp-report', 'application/reports+json', 'application/json'], limit: '16kb' }),
  (req, res) => {
    const b = req.body?.['csp-report'] || req.body?.body || req.body || {};
    const verletzt = b['violated-directive'] || b.effectiveDirective || '?';
    const quelle = b['blocked-uri'] || b.blockedURL || '?';
    const seite = b['document-uri'] || b.documentURL || '?';
    // Eine Zeile je Verstoss. Mehr braucht es nicht: Die Frage lautet
    // "welche Regel bricht woran", und die steht damit da.
    console.log(`CSP-Verstoss: ${verletzt} blockierte ${String(quelle).slice(0, 200)} auf ${String(seite).slice(0, 200)}`);
    res.status(204).end();
  });

/*
 * v1.64.0 — Komprimiert ausliefern.
 *
 * Bis hierher ging alles roh über die Leitung: das Bündel der Oberfläche
 * mit 575 Kilobyte statt 153, und jede JSON-Antwort der Expertenliste in
 * voller Länge. Railway schiebt keinen Webserver davor, der das von
 * allein täte, also muss es hier passieren.
 *
 * Die Schwelle von 1 Kilobyte ist kein Geschmack: Darunter kostet das
 * Komprimieren mehr Zeit, als die kleineren Pakete einsparen, und die
 * Antwort passt ohnehin in ein Netzwerkpaket.
 */
app.use(compression({ threshold: 1024 }));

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
/*
 * v1.64.0 — Was einen Namen mit Fingerabdruck trägt, darf ein Jahr bleiben.
 *
 * Vite hängt jeder gebauten Datei einen Hash an: `index-BisQCacs.js`.
 * Ändert sich der Inhalt, ändert sich der Name. Diese Dateien können
 * also nie veralten, und sie jedes Mal neu zu holen oder auch nur
 * nachzufragen ist verschenkte Zeit.
 *
 * `immutable` sagt dem Browser, dass er nicht einmal nachfragen muss.
 * Ohne das schickt er bei jedem Aufruf eine Anfrage und bekommt ein
 * "unverändert" zurück — billig, aber eine Rundreise, die bei einer
 * Mobilverbindung mehr kostet als die Datei selbst.
 *
 * index.html ist ausgenommen und bleibt ungecacht. Sie trägt keinen
 * Hash, sie verweist auf die gehashten Dateien, und sie ist die eine
 * Stelle, an der eine neue Fassung bekannt wird. Würde sie gecacht,
 * bekäme niemand je ein Update zu sehen.
 */
app.use(express.static(clientDist, {
  setHeaders(res, dateipfad) {
    if (/[-.][A-Za-z0-9_-]{8,}\.(js|css|woff2?|png|jpe?g|svg|webp)$/.test(dateipfad)) {
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    } else if (dateipfad.endsWith('index.html')) {
      res.setHeader('Cache-Control', 'no-cache');
    }
  },
}));
app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api/')) return next();
  res.setHeader('Cache-Control', 'no-cache');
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

  /*
   * v1.64.0 — Woran man erkennt, dass die CSP noch nicht scharf ist.
   *
   * Der Meldebetrieb ist ein Übergang, kein Zustand. Ohne diese Zeile
   * bleibt er unbemerkt bestehen, und dann hat man eine Regel, die
   * nichts verhindert.
   */
  const m = cspModus();
  console.log(m === 'erzwingen'
    ? 'Content-Security-Policy: wird durchgesetzt'
    : m === 'melden'
      ? `Content-Security-Policy: Meldebetrieb, nichts wird blockiert. Verstoesse stehen hier im Protokoll. Scharf stellen mit CSP_MODUS=erzwingen.`
      : 'Content-Security-Policy: ABGESCHALTET (CSP_MODUS=aus)');

  app.listen(PORT, () => console.log(`Phalanx Expert Network Server auf Port ${PORT}`));
}

if (require.main === module) {
  start().catch((e) => { console.error('Startfehler:', e); process.exit(1); });
}

module.exports = { app, start };
