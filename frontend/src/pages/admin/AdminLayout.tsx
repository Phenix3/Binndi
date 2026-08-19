import { NavLink, Outlet } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  LayoutDashboard,
  Users,
  FileType2,
  Bot,
  ShieldAlert,
  ShieldCheck,
  ClipboardCheck,
  Sparkles,
  CreditCard,
  Cable,
  Package,
  Coins,
  Settings,
  ScrollText,
} from 'lucide-react';

export default function AdminLayout() {
  const { t } = useTranslation();
  const nav = [
    { to: '/admin', label: t('admin.nav.overview'), icon: LayoutDashboard, end: true },
    { to: '/admin/users', label: t('admin.nav.users'), icon: Users },
    { to: '/admin/document-types', label: t('admin.nav.docTypes'), icon: FileType2 },
    { to: '/admin/format-variants', label: t('admin.nav.formatVariants'), icon: ShieldCheck },
    { to: '/admin/agents', label: t('admin.nav.agents'), icon: Bot },
    { to: '/admin/rework-refusals', label: t('admin.nav.reworkRefusals'), icon: ShieldAlert },
    { to: '/admin/deliveries', label: t('admin.nav.deliveries'), icon: ClipboardCheck },
    { to: '/admin/enrichment', label: t('admin.nav.enrichment'), icon: Sparkles },
    { to: '/admin/payments', label: t('admin.nav.payments'), icon: CreditCard },
    { to: '/admin/audit-logs', label: t('admin.nav.auditLogs'), icon: ScrollText },
    { to: '/admin/providers', label: t('admin.nav.providers'), icon: Cable },
    { to: '/admin/packages', label: t('admin.nav.packages'), icon: Package },
    { to: '/admin/currencies', label: t('admin.nav.currencies'), icon: Coins },
    { to: '/admin/settings', label: t('admin.nav.settings'), icon: Settings },
  ];
  return (
    <div className="container-app grid gap-8 py-10 lg:grid-cols-[240px_1fr]">
      <aside>
        <p className="text-xs font-bold uppercase tracking-widest text-ink/40">{t('admin.nav.administration')}</p>
        <nav className="mt-3 space-y-1">
          {nav.map((n) => (
            <NavLink
              key={n.to}
              to={n.to}
              end={n.end}
              className={({ isActive }) =>
                `flex items-center gap-3 rounded-xl px-4 py-2.5 text-sm font-semibold transition ${
                  isActive ? 'bg-forest-800 text-sand-50 shadow-card' : 'text-ink/60 hover:bg-forest-100 hover:text-forest-900'
                }`
              }
            >
              <n.icon size={18} />
              {n.label}
            </NavLink>
          ))}
        </nav>
      </aside>
      <div className="min-w-0">
        <Outlet />
      </div>
    </div>
  );
}
