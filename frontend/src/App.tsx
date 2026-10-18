import React from 'react';
import { Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from './lib/store';
import { Navbar, Footer } from './components/Layout';
import { Loader2 } from 'lucide-react';

import Landing from './pages/Landing';
import Login from './pages/Login';
import Register from './pages/Register';
import Dashboard from './pages/Dashboard';
import Documents from './pages/Documents';
import DocumentWizard from './pages/DocumentWizard';
import DocumentView from './pages/DocumentView';
import Pricing from './pages/Pricing';
import Profile from './pages/Profile';
import AdminOverview from './pages/admin/AdminOverview';
import AdminUsers from './pages/admin/AdminUsers';
import AdminDocTypes from './pages/admin/AdminDocTypes';
import AdminFormatVariants from './pages/admin/AdminFormatVariants';
import AdminAgents from './pages/admin/AdminAgents';
import AdminProviders from './pages/admin/AdminProviders';
import AdminPackages from './pages/admin/AdminPackages';
import AdminCurrencies from './pages/admin/AdminCurrencies';
import AdminSettings from './pages/admin/AdminSettings';
import AdminReworkRefusals from './pages/admin/AdminReworkRefusals';
import AdminDeliveries from './pages/admin/AdminDeliveries';
import AdminEnrichment from './pages/admin/AdminEnrichment';
import AdminPayments from './pages/admin/AdminPayments';
import AdminAuditLogs from './pages/admin/AdminAuditLogs';
import AdminLayout from './pages/admin/AdminLayout';

// Tenant (Approche C — B2B)
import { TenantAuthProvider, useTenantAuth } from './lib/tenantStore';
import TenantLayout from './pages/tenant/TenantLayout';
import TenantLogin from './pages/tenant/TenantLogin';
import TenantDashboard from './pages/tenant/TenantDashboard';
import TenantDocuments from './pages/tenant/TenantDocuments';
import TenantFormats from './pages/tenant/TenantFormats';
import TenantApiKeys from './pages/tenant/TenantApiKeys';
import TenantUsage from './pages/tenant/TenantUsage';
import TenantSettings from './pages/tenant/TenantSettings';

function FullScreenLoader() {
  const { t } = useTranslation();
  return (
    <div className="grid min-h-screen place-items-center bg-sand-50">
      <div className="flex flex-col items-center gap-3">
        <Loader2 className="animate-spin text-forest-700" size={32} />
        <p className="text-sm text-ink/50">{t('app.loading')}</p>
      </div>
    </div>
  );
}

function Protected({ children, admin }: { children: React.ReactNode; admin?: boolean }) {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) return <FullScreenLoader />;
  if (!user) return <Navigate to="/login" state={{ from: location.pathname }} replace />;
  if (admin && user.role !== 'admin') return <Navigate to="/dashboard" replace />;
  return <>{children}</>;
}

function ProtectedTenant({ children }: { children: React.ReactNode }) {
  const { user, tenant, loading } = useTenantAuth();
  const location = useLocation();
  if (loading) return <FullScreenLoader />;
  if (!user || !tenant) return <Navigate to="/tenant/login" state={{ from: location.pathname }} replace />;
  return <>{children}</>;
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col">
      <Navbar />
      <main className="flex-1">{children}</main>
      <Footer />
    </div>
  );
}

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<Shell><Landing /></Shell>} />
      <Route path="/login" element={<Shell><Login /></Shell>} />
      <Route path="/register" element={<Shell><Register /></Shell>} />
      <Route path="/pricing" element={<Shell><Pricing /></Shell>} />

      <Route
        path="/dashboard"
        element={
          <Protected>
            <Shell><Dashboard /></Shell>
          </Protected>
        }
      />
      <Route
        path="/documents"
        element={
          <Protected>
            <Shell><Documents /></Shell>
          </Protected>
        }
      />
      <Route
        path="/documents/new"
        element={
          <Protected>
            <Shell><DocumentWizard /></Shell>
          </Protected>
        }
      />
      <Route
        path="/documents/:id"
        element={
          <Protected>
            <Shell><DocumentView /></Shell>
          </Protected>
        }
      />
      <Route
        path="/profile"
        element={
          <Protected>
            <Shell><Profile /></Shell>
          </Protected>
        }
      />

      <Route
        path="/admin"
        element={
          <Protected admin>
            <Shell><AdminLayout /></Shell>
          </Protected>
        }
      >
        <Route index element={<AdminOverview />} />
        <Route path="users" element={<AdminUsers />} />
        <Route path="document-types" element={<AdminDocTypes />} />
        <Route path="format-variants" element={<AdminFormatVariants />} />
        <Route path="agents" element={<AdminAgents />} />
        <Route path="providers" element={<AdminProviders />} />
        <Route path="packages" element={<AdminPackages />} />
        <Route path="currencies" element={<AdminCurrencies />} />
        <Route path="rework-refusals" element={<AdminReworkRefusals />} />
        <Route path="deliveries" element={<AdminDeliveries />} />
        <Route path="enrichment" element={<AdminEnrichment />} />
        <Route path="payments" element={<AdminPayments />} />
        <Route path="audit-logs" element={<AdminAuditLogs />} />
        <Route path="settings" element={<AdminSettings />} />
      </Route>

      {/* Routes tenant (Approche C — B2B) */}
      <Route
        path="/tenant/login"
        element={<TenantLogin />}
      />
      <Route
        path="/tenant"
        element={
          <TenantAuthProvider>
            <ProtectedTenant>
              <TenantLayout />
            </ProtectedTenant>
          </TenantAuthProvider>
        }
      >
        <Route index element={<TenantDashboard />} />
        <Route path="documents" element={<TenantDocuments />} />
        <Route path="formats" element={<TenantFormats />} />
        <Route path="api-keys" element={<TenantApiKeys />} />
        <Route path="usage" element={<TenantUsage />} />
        <Route path="settings" element={<TenantSettings />} />
      </Route>

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
