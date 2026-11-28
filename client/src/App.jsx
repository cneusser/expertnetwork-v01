import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { LangProvider } from './i18n';
import ProtectedRoute from './components/ProtectedRoute';
import Login from './pages/Login';
import Datenschutz from './pages/Datenschutz';
import AdminFunnel from './pages/AdminFunnel';
import AdminMails from './pages/AdminMails';
import PartnerWerden from './pages/PartnerWerden';
import KapitalpartnerWerden from './pages/KapitalpartnerWerden';
import AdminPartner from './pages/AdminPartner';
import AdminKapitalpartner from './pages/AdminKapitalpartner';
import Projektanfrage from './pages/Projektanfrage';
import Profilvorschlag from './pages/Profilvorschlag';
import AdminAnfragen from './pages/AdminAnfragen';
import AdminAdressen from './pages/AdminAdressen';
import AdminPhalanxOs from './pages/AdminPhalanxOs';
import AdminKunden from './pages/AdminKunden';
import AdminBericht from './pages/AdminBericht';
import MarkenUmschalter from './components/MarkenUmschalter';
import AdminAbrechnung from './pages/AdminAbrechnung';
import AdminAnsprache from './pages/AdminAnsprache';
import Bewertung from './pages/Bewertung';
import ReferenzBestaetigen from './pages/ReferenzBestaetigen';
import Abmelden from './pages/Abmelden';
import ProviderPortal from './pages/ProviderPortal';
import Mitmachen from './pages/Mitmachen';
import AdminSkills from './pages/AdminSkills';
import Register from './pages/Register';
import VerifyEmail from './pages/VerifyEmail';
import ForgotPassword from './pages/ForgotPassword';
import ResetPassword from './pages/ResetPassword';
import Verfuegbarkeit from './pages/Verfuegbarkeit';
import Einladung from './pages/Einladung';
import AdminDashboard from './pages/AdminDashboard';
import AdminExperts from './pages/AdminExperts';
import AdminExpertDetail from './pages/AdminExpertDetail';
import AdminAudit from './pages/AdminAudit';
import AdminSearch from './pages/AdminSearch';
import AdminProjects from './pages/AdminProjects';
import AdminProjectDetail from './pages/AdminProjectDetail';
import ExpertProjekte from './pages/ExpertProjekte';
import Konto from './pages/Konto';
import AdminKommunikation from './pages/AdminKommunikation';
import AdminMandanten from './pages/AdminMandanten';
import VendorPortal from './pages/VendorPortal';
import RegisterKunde from './pages/RegisterKunde';
import ProjektOeffentlich from './pages/ProjektOeffentlich';
import ShareView from './pages/ShareView';
import ExpertDashboard from './pages/ExpertDashboard';
import ExpertProfil from './pages/ExpertProfil';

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
        {/* v1.34.0: Einmal hier, damit der Umschalter auf jeder Seite steht,
            innen wie außen, ohne dass ihn jede Seite selbst einbinden muss. */}
        <MarkenUmschalter />
      </BrowserRouter>
    </AuthProvider>
    </LangProvider>
  );
}
