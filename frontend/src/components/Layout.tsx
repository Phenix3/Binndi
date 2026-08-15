import React from 'react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import { Sparkles, Coins, LogOut, LayoutDashboard, FileText, Menu, X, Bell } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../lib/store';
import { LangSwitcher } from './ui/LangSwitcher';
import AdminNotifications from './AdminNotifications';
import { useAdminNotifications } from '../lib/notifications';

export function Logo({ light }: { light?: boolean }) {
  return (
    <Link to="/" className="flex items-center gap-2.5">
      <span className="grid h-9 w-9 place-items-center rounded-xl bg-forest-800 shadow-card">
        <span className="font-display text-lg font-semibold text-sand-50">A</span>
      </span>
      <span className={`font-display text-xl font-semibold tracking-tight ${light ? 'text-sand-50' : 'text-forest-900'}`}>
        Afro<span className="text-clay-500">Docs</span>
      </span>
    </Link>
  );
}

export function Navbar() {
  const { user, logout } = useAuth();
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [open, setOpen] = React.useState(false);
  const [notifOpen, setNotifOpen] = React.useState(false);
  const notif = useAdminNotifications(user?.role === 'admin');

  const links = user
    ? [
        { to: '/dashboard', label: t('nav.dashboard'), icon: LayoutDashboard },
        { to: '/documents', label: t('nav.myDocuments'), icon: FileText },
        { to: '/pricing', label: t('nav.credits'), icon: Coins },
      ]
    : [
        { to: '/', label: t('nav.home') },
        { to: '/pricing', label: t('nav.pricing') },
      ];

  const close = () => setOpen(false);

  return (
    <header className="print:hidden sticky top-0 z-40 border-b border-ink/5 bg-sand-50/85 backdrop-blur-md">
      <div className="container-app flex h-16 items-center justify-between">
        <div className="flex items-center gap-8">
          <Logo />
          <nav className="hidden items-center gap-1 md:flex">
            {links.map((l) => (
              <NavLink
                key={l.to}
                to={l.to}
                className={({ isActive }) =>
                  `rounded-full px-3.5 py-2 text-sm font-medium transition ${isActive && user ? 'bg-forest-100 text-forest-900' : 'text-ink/60 hover:text-forest-900'}`
                }
              >
                {l.label}
              </NavLink>
            ))}
            {user?.role === 'admin' && (
              <NavLink
                to="/admin"
                className={({ isActive }) =>
                  `rounded-full px-3.5 py-2 text-sm font-medium transition ${isActive ? 'bg-forest-100 text-forest-900' : 'text-ink/60 hover:text-forest-900'}`
                }
              >
                {t('nav.admin')}
              </NavLink>
            )}
          </nav>
        </div>

        <div className="hidden items-center gap-3 md:flex">
          <LangSwitcher />
          {user ? (
            <>
              {user.role === 'admin' && (
                <AdminNotifications
                  notifications={notif.notifications}
                  unread={notif.unread}
                  open={notifOpen}
                  setOpen={setNotifOpen}
                  markRead={notif.markRead}
                  markAllRead={notif.markAllRead}
                />
              )}
              <div className="flex items-center gap-1.5 rounded-full border border-gold-500/30 bg-gold-400/10 px-3 py-1.5 text-sm font-semibold text-forest-900">
                <Coins size={15} className="text-gold-600" />
                {t('nav.creditsBalance', { count: Math.floor(user.credits) })}
              </div>
              <Link to="/profile" className="flex items-center gap-2 rounded-full border border-ink/5 bg-white py-1 pl-1 pr-3.5 shadow-card transition hover:border-forest-800/20">
                <span className="grid h-8 w-8 place-items-center rounded-full bg-forest-800 text-xs font-bold text-sand-50">
                  {user.name.slice(0, 1).toUpperCase()}
                </span>
                <span className="max-w-[120px] truncate text-sm font-medium text-ink">{user.name.split(' ')[0]}</span>
              </Link>
              <button
                onClick={() => {
                  logout();
                  navigate('/');
                }}
                className="rounded-full p-2 text-ink/40 transition hover:bg-sand-100 hover:text-ink"
                title={t('nav.logout')}
              >
                <LogOut size={18} />
              </button>
            </>
          ) : (
            <>
              <Link to="/login" className="btn-ghost px-4 py-2 text-sm">
                {t('nav.login')}
              </Link>
              <Link to="/register" className="btn-accent px-4 py-2 text-sm">
                <Sparkles size={15} />
                {t('nav.register')}
              </Link>
            </>
          )}
        </div>

        <button className="rounded-lg p-2 text-ink md:hidden" onClick={() => setOpen(!open)}>
          {open ? <X size={22} /> : <Menu size={22} />}
        </button>
      </div>

      {open && (
        <div className="border-t border-ink/5 bg-sand-50 px-5 py-4 md:hidden">
          <nav className="flex flex-col gap-1">
            {links.map((l) => (
              <Link key={l.to} to={l.to} onClick={close} className="rounded-lg px-3 py-2.5 text-sm font-medium text-ink/70 hover:bg-forest-100">
                {l.label}
              </Link>
            ))}
            {user?.role === 'admin' && (
              <>
                <Link to="/admin" onClick={close} className="rounded-lg px-3 py-2.5 text-sm font-medium text-ink/70 hover:bg-forest-100">
                  {t('nav.admin')}
                </Link>
                <Link to="/admin/rework-refusals" onClick={close} className="flex items-center gap-2 rounded-lg px-3 py-2.5 text-sm font-medium text-ink/70 hover:bg-forest-100">
                  <Bell size={15} />
                  {t('admin.notifications.menuTitle')}
                  {notif.unread > 0 && (
                    <span className="grid min-w-[18px] place-items-center rounded-full bg-red-600 px-1 text-[10px] font-bold leading-4 text-white">
                      {notif.unread > 9 ? '9+' : notif.unread}
                    </span>
                  )}
                </Link>
              </>
            )}
            <div className="mt-3 flex items-center gap-2 border-t border-ink/5 pt-3">
              <LangSwitcher />
              {user ? (
                <>
                  <span className="flex-1 text-sm font-semibold text-ink">{user.name}</span>
                  <button
                    onClick={() => {
                      logout();
                      navigate('/');
                    }}
                    className="btn-danger"
                  >
                    {t('nav.logoutShort')}
                  </button>
                </>
              ) : (
                <>
                  <Link to="/login" onClick={close} className="btn-ghost flex-1">
                    {t('nav.login')}
                  </Link>
                  <Link to="/register" onClick={close} className="btn-accent flex-1">
                    {t('nav.signup')}
                  </Link>
                </>
              )}
            </div>
          </nav>
        </div>
      )}
    </header>
  );
}

export function Footer() {
  const { publicConfig } = useAuth();
  const { t } = useTranslation();
  return (
    <footer className="print:hidden mt-auto border-t border-ink/5 bg-forest-950 text-sand-200">
      <div className="container-app grid gap-10 py-14 sm:grid-cols-3">
        <div>
          <Logo light />
          <p className="mt-4 max-w-xs text-sm leading-relaxed text-sand-200/60">
            {publicConfig?.site_tagline ?? t('footer.taglineFallback')}
          </p>
        </div>
        <div>
          <h4 className="font-display text-sm font-semibold text-sand-50">{t('footer.regionsTitle')}</h4>
          <ul className="mt-4 space-y-2 text-sm text-sand-200/60">
            <li>{t('footer.regionsCentral')}</li>
            <li>{t('footer.regionsWest')}</li>
            <li>{t('footer.regionsOther')}</li>
          </ul>
        </div>
        <div>
          <h4 className="font-display text-sm font-semibold text-sand-50">{t('footer.platformTitle')}</h4>
          <ul className="mt-4 space-y-2 text-sm text-sand-200/60">
            <li>{t('footer.platformDocs')}</li>
            <li>{t('footer.platformProviders')}</li>
            <li>{t('footer.platformCredits')}</li>
          </ul>
        </div>
      </div>
      <div className="border-t border-white/5 py-5">
        <div className="container-app flex flex-col items-center justify-between gap-2 text-xs text-sand-200/40 sm:flex-row">
          <span>© {new Date().getFullYear()} AfroDocs — {publicConfig?.site_name ?? 'AfroDocs'}</span>
          <span>{t('footer.madeForAfrica')}</span>
        </div>
      </div>
    </footer>
  );
}
