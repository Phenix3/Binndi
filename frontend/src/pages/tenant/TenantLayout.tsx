import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { LogOut } from 'lucide-react';
import { useTenantAuth } from '../../lib/tenantStore';
import { LayoutDashboard, FileText, ShieldCheck, Key, Coins, Mail, Settings } from 'lucide-react';

export default function TenantLayout() {
  const { t } = useTranslation();
  const { tenant, logout, user } = useTenantAuth();
  const navigate = useNavigate();

  const nav = [
    { to: '/tenant', label: t('tenant.nav.dashboard'), icon: LayoutDashboard, end: true },
    { to: '/tenant/documents', label: t('tenant.nav.documents'), icon: FileText },
    { to: '/tenant/formats', label: t('tenant.nav.formats'), icon: ShieldCheck },
    { to: '/tenant/api-keys', label: t('tenant.nav.apiKeys'), icon: Key },
    { to: '/tenant/usage', label: t('tenant.nav.usage'), icon: Coins },
    { to: '/tenant/webhooks', label: t('tenant.nav.webhooks'), icon: Mail },
    { to: '/tenant/settings', label: t('tenant.nav.settings'), icon: Settings },
  ];

  const handleLogout = () => {
    logout();
    navigate('/tenant/login');
  };

  return (
    <div className="container-app grid gap-8 py-10 lg:grid-cols-[240px_1fr]">
      <aside className="flex flex-col gap-1">
        <div className="px-4 py-4">
          <NavLink to="/tenant" className="flex items-center gap-2.5">
            <span className="grid h-9 w-9 place-items-center rounded-xl bg-forest-800 shadow-card">
              <span className="font-display text-lg font-semibold text-sand-50">A</span>
            </span>
            <span className="font-display text-xl font-semibold tracking-tight text-forest-900">
              Afro<span className="text-clay-500">Docs</span>
            </span>
          </NavLink>
          {tenant && (
            <p className="mt-2 text-xs font-bold uppercase tracking-widest text-ink/40">{tenant.name}</p>
          )}
        </div>
        <nav className="mt-1 space-y-1 px-2">
          {nav.map((n) => (
            <NavLink
              key={n.to}
              to={n.to}
              end={n.end}
              className={({ isActive }) =>
                `flex items-center gap-3 rounded-xl px-4 py-2.5 text-sm font-semibold transition ${isActive
                  ? 'bg-forest-800 text-sand-50 shadow-card'
                  : 'text-ink/60 hover:bg-forest-100 hover:text-forest-900'
                }`
              }
            >
              <n.icon size={18} />
              {n.label}
            </NavLink>
          ))}
        </nav>
      </aside>
      <div className="min-w-0 flex flex-col">
        <header className="flex items-center justify-between px-4 py-4 border-b border-ink/5 bg-sand-50">
          <div>
            <p className="text-xs font-bold uppercase tracking-widest text-ink/40">{t('tenant.nav.portalTitle')}</p>
            <h1 className="font-display text-lg font-semibold text-forest-900">
              {user ? t('tenant.nav.welcome', { name: user.name }) : t('tenant.nav.portal')}
            </h1>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={handleLogout}
              className="rounded-lg p-2 text-ink/40 transition hover:bg-red-50 hover:text-red-600"
              title={t('nav.logoutShort')}
            >
              <LogOut size={18} />
            </button>
          </div>
        </header>
        <main className="flex-1 p-4">{<Outlet />}</main>
      </div>
    </div>
  );
}
