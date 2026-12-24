import { lazy, Suspense } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { LangProvider } from './i18n';
import ProtectedRoute from './components/ProtectedRoute';
import Login from './pages/Login';
const Datenschutz = lazy(() => import('./pages/Datenschutz'));
const AdminFunnel = lazy(() => import('./pages/AdminFunnel'));
const AdminMails = lazy(() => import('./pages/AdminMails'));
const PartnerWerden = lazy(() => import('./pages/PartnerWerden'));
const KapitalpartnerWerden = lazy(() => import('./pages/KapitalpartnerWerden'));
const AdminPartner = lazy(() => import('./pages/AdminPartner'));
const AdminKapitalpartner = lazy(() => import('./pages/AdminKapitalpartner'));
const Projektanfrage = lazy(() => import('./pages/Projektanfrage'));
const Profilvorschlag = lazy(() => import('./pages/Profilvorschlag'));
const AdminAnfragen = lazy(() => import('./pages/AdminAnfragen'));
const AdminAdressen = lazy(() => import('./pages/AdminAdressen'));
const AdminPhalanxOs = lazy(() => import('./pages/AdminPhalanxOs'));
const AdminKunden = lazy(() => import('./pages/AdminKunden'));
const AdminBericht = lazy(() => import('./pages/AdminBericht'));
import MarkenUmschalter from './components/MarkenUmschalter';
const AdminAbrechnung = lazy(() => import('./pages/AdminAbrechnung'));
const AdminAnsprache = lazy(() => import('./pages/AdminAnsprache'));
const Bewertung = lazy(() => import('./pages/Bewertung'));
const ReferenzBestaetigen = lazy(() => import('./pages/ReferenzBestaetigen'));
const Abmelden = lazy(() => import('./pages/Abmelden'));
const ProviderPortal = lazy(() => import('./pages/ProviderPortal'));
const Mitmachen = lazy(() => import('./pages/Mitmachen'));
const AdminSkills = lazy(() => import('./pages/AdminSkills'));
const Register = lazy(() => import('./pages/Register'));
const VerifyEmail = lazy(() => import('./pages/VerifyEmail'));
const ForgotPassword = lazy(() => import('./pages/ForgotPassword'));
const ResetPassword = lazy(() => import('./pages/ResetPassword'));
const Verfuegbarkeit = lazy(() => import('./pages/Verfuegbarkeit'));
const Einladung = lazy(() => import('./pages/Einladung'));
const AdminDashboard = lazy(() => import('./pages/AdminDashboard'));
const AdminExperts = lazy(() => import('./pages/AdminExperts'));
const AdminExpertDetail = lazy(() => import('./pages/AdminExpertDetail'));
const AdminAudit = lazy(() => import('./pages/AdminAudit'));
const AdminSearch = lazy(() => import('./pages/AdminSearch'));
const AdminProjects = lazy(() => import('./pages/AdminProjects'));
const AdminProjectDetail = lazy(() => import('./pages/AdminProjectDetail'));
const ExpertProjekte = lazy(() => import('./pages/ExpertProjekte'));
const Konto = lazy(() => import('./pages/Konto'));
const AdminKommunikation = lazy(() => import('./pages/AdminKommunikation'));
const AdminMandanten = lazy(() => import('./pages/AdminMandanten'));
const VendorPortal = lazy(() => import('./pages/VendorPortal'));
const RegisterKunde = lazy(() => import('./pages/RegisterKunde'));
const ProjektOeffentlich = lazy(() => import('./pages/ProjektOeffentlich'));
const ShareView = lazy(() => import('./pages/ShareView'));
const ExpertDashboard = lazy(() => import('./pages/ExpertDashboard'));
const ExpertProfil = lazy(() => import('./pages/ExpertProfil'));

/*
 * v1.64.0 — Jede Seite wird erst geladen, wenn sie gebraucht wird.
 *
 * Vorher lag die ganze Anwendung in einer Datei von 575 Kilobyte: Ein
 * Experte, der sein Profil pflegt, lud die Abrechnung, die Berichte und
 * das Ansprache-Cockpit mit, die er nie zu sehen bekommt.
 *
 * Nur die Anmeldung bleibt fest eingebunden. Sie ist die Seite, die
 * jeder zuerst sieht, und ein Nachladen genau dort waere die eine
 * Stelle, an der es auffaellt.
 */

/**
 * Was zwischen zwei Seiten steht.
 *
 * Bewusst leer statt eines Spinners: Die Teile sind klein und kommen in
 * Millisekunden. Ein Ladekringel, der kurz aufblitzt, wirkt langsamer
 * als nichts.
 */
function Laedt() {
  return null;
}

function Home() {
  const { user, loading } = useAuth();
  if (loading) return null;
  if (!user) return <Navigate to="/login" replace />;
  const home = user.role === 'vendor' ? '/vendor' : ['admin', 'tenant_owner'].includes(user.role) ? '/admin' : '/dashboard';
  return <Navigate to={home} replace />;
}

export default function App() {
  return (
    <LangProvider>
    <AuthProvider>
      <BrowserRouter>
        <Suspense fallback={<Laedt />}>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/login" element={<Login />} />
          <Route path="/datenschutz" element={<Datenschutz />} />
          <Route path="/partner" element={<PartnerWerden />} />
          <Route path="/kapitalpartner" element={<KapitalpartnerWerden />} />
          <Route path="/mitmachen" element={<Mitmachen />} />
          <Route path="/bewertung" element={<Bewertung />} />
          {/* v1.58.0: Ein ehemaliger Auftraggeber bestätigt eine Referenz. Kein Konto. */}
          <Route path="/referenz" element={<ReferenzBestaetigen />} />
          {/* v1.61.0: Abmelden und austragen, ohne Anmeldung. */}
          <Route path="/abmelden" element={<Abmelden />} />
          <Route path="/register" element={<Register />} />
          <Route path="/register-kunde" element={<RegisterKunde />} />
          <Route path="/verify" element={<VerifyEmail />} />
          <Route path="/forgot-password" element={<ForgotPassword />} />
          <Route path="/reset-password" element={<ResetPassword />} />
          <Route path="/verfuegbarkeit" element={<Verfuegbarkeit />} />
          <Route path="/einladung" element={<Einladung />} />
          <Route path="/p/:referenz" element={<ProjektOeffentlich />} />
          <Route path="/s/:token" element={<ShareView />} />
          <Route path="/admin" element={<ProtectedRoute roles={['admin', 'tenant_owner']}><AdminDashboard /></ProtectedRoute>} />
          <Route path="/admin/experten" element={<ProtectedRoute roles={['admin', 'tenant_owner']}><AdminExperts /></ProtectedRoute>} />
          <Route path="/admin/experten/:id" element={<ProtectedRoute roles={['admin', 'tenant_owner']}><AdminExpertDetail /></ProtectedRoute>} />
          <Route path="/admin/audit" element={<ProtectedRoute roles={['admin', 'tenant_owner']}><AdminAudit /></ProtectedRoute>} />
          <Route path="/admin/suche" element={<ProtectedRoute roles={['admin', 'tenant_owner']}><AdminSearch /></ProtectedRoute>} />
          <Route path="/admin/projekte" element={<ProtectedRoute roles={['admin', 'tenant_owner']}><AdminProjects /></ProtectedRoute>} />
          <Route path="/admin/funnel" element={<ProtectedRoute roles={['admin', 'tenant_owner']}><AdminFunnel /></ProtectedRoute>} />
          <Route path="/admin/mails" element={<ProtectedRoute roles={['admin', 'tenant_owner']}><AdminMails /></ProtectedRoute>} />
          <Route path="/admin/skills" element={<ProtectedRoute roles={['admin', 'tenant_owner']}><AdminSkills /></ProtectedRoute>} />
          <Route path="/admin/partner" element={<ProtectedRoute roles={['admin', 'tenant_owner']}><AdminPartner /></ProtectedRoute>} />
          <Route path="/admin/kapitalpartner" element={<ProtectedRoute roles={['admin', 'tenant_owner']}><AdminKapitalpartner /></ProtectedRoute>} />
          <Route path="/profile/:token" element={<Profilvorschlag />} />
          <Route path="/anfrage/:token" element={<Projektanfrage />} />
          <Route path="/admin/anfragen" element={<ProtectedRoute roles={['admin', 'tenant_owner']}><AdminAnfragen /></ProtectedRoute>} />
          <Route path="/admin/adressen" element={<ProtectedRoute roles={['admin', 'tenant_owner']}><AdminAdressen /></ProtectedRoute>} />
          <Route path="/admin/phalanx-os" element={<ProtectedRoute roles={['admin', 'tenant_owner']}><AdminPhalanxOs /></ProtectedRoute>} />
          <Route path="/admin/kunden" element={<ProtectedRoute roles={['admin', 'tenant_owner']}><AdminKunden /></ProtectedRoute>} />
          <Route path="/admin/bericht" element={<ProtectedRoute roles={['admin', 'tenant_owner']}><AdminBericht /></ProtectedRoute>} />
          <Route path="/admin/abrechnung" element={<ProtectedRoute roles={['admin', 'tenant_owner']}><AdminAbrechnung /></ProtectedRoute>} />
          <Route path="/admin/ansprache" element={<ProtectedRoute roles={['admin', 'tenant_owner']}><AdminAnsprache /></ProtectedRoute>} />
          <Route path="/admin/projekte/:id" element={<ProtectedRoute roles={['admin', 'tenant_owner']}><AdminProjectDetail /></ProtectedRoute>} />
          <Route path="/admin/kommunikation" element={<ProtectedRoute roles={['admin', 'tenant_owner']}><AdminKommunikation /></ProtectedRoute>} />
          <Route path="/projekte" element={<ProtectedRoute roles={['expert']}><ExpertProjekte /></ProtectedRoute>} />
          <Route path="/konto" element={<ProtectedRoute><Konto /></ProtectedRoute>} />
          <Route path="/admin/mandanten" element={<ProtectedRoute roles={['admin', 'tenant_owner']}><AdminMandanten /></ProtectedRoute>} />
          <Route path="/vendor" element={<ProtectedRoute roles={['vendor']}><VendorPortal /></ProtectedRoute>} />
          <Route path="/provider" element={<ProtectedRoute roles={['provider']}><ProviderPortal /></ProtectedRoute>} />
          <Route path="/dashboard" element={<ProtectedRoute roles={['expert']}><ExpertDashboard /></ProtectedRoute>} />
          <Route path="/profil" element={<ProtectedRoute roles={['expert']}><ExpertProfil /></ProtectedRoute>} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
        </Suspense>
        {/* v1.34.0: Einmal hier, damit der Umschalter auf jeder Seite steht,
            innen wie außen, ohne dass ihn jede Seite selbst einbinden muss. */}
        <MarkenUmschalter />
      </BrowserRouter>
    </AuthProvider>
    </LangProvider>
  );
}
