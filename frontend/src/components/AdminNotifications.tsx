import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { Bell, CheckCheck, ShieldAlert, Timer } from 'lucide-react';
import type { AdminNotification } from '../lib/notifications';

interface Props {
  notifications: AdminNotification[];
  unread: number;
  open: boolean;
  setOpen: (open: boolean) => void;
  markRead: (id: number) => void;
  markAllRead: () => void;
}

function formatDate(iso: string): string {
  const d = new Date(iso.endsWith('Z') ? iso : `${iso}Z`);
  return d.toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

export default function AdminNotifications({ notifications, unread, open, setOpen, markRead, markAllRead }: Props) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, [open, setOpen]);

  const text = (n: AdminNotification): { title: string; body: string } => {
    const d = n.data;
    if (n.type === 'user_warned') {
      return {
        title: t('admin.notifications.userWarnedTitle'),
        body: t('admin.notifications.userWarnedBody', {
          name: d.name,
          email: d.email,
          remaining: d.remaining_refusals ?? 0,
          date: d.grace_expires_at ? new Date(d.grace_expires_at).toLocaleDateString('fr-FR') : t('admin.notifications.noExpiry'),
        }),
      };
    }
    return {
      title: t('admin.notifications.graceExpiringTitle'),
      body: t('admin.notifications.graceExpiringBody', {
        name: d.name,
        email: d.email,
        days: d.days_left ?? 0,
        date: d.grace_expires_at ? new Date(d.grace_expires_at).toLocaleDateString('fr-FR') : '—',
      }),
    };
  };

  return (
    <div className="relative" ref={ref}>
      <button
        onClick={() => setOpen(!open)}
        className="relative rounded-full p-2 text-ink/50 transition hover:bg-sand-100 hover:text-ink"
        title={t('admin.notifications.bell')}
        aria-label={t('admin.notifications.bell')}
      >
        <Bell size={19} />
        {unread > 0 && (
          <span className="absolute -right-0.5 -top-0.5 grid min-w-[18px] place-items-center rounded-full bg-red-600 px-1 text-[10px] font-bold leading-4 text-white">
            {unread > 9 ? '9+' : unread}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 z-50 mt-2 w-[380px] max-w-[calc(100vw-2rem)] overflow-hidden rounded-2xl border border-ink/5 bg-white shadow-xl">
          <div className="flex items-center justify-between border-b border-ink/5 px-4 py-3">
            <p className="text-sm font-semibold text-forest-900">{t('admin.notifications.title')}</p>
            {unread > 0 && (
              <button onClick={markAllRead} className="flex items-center gap-1 text-xs font-semibold text-clay-600 hover:underline">
                <CheckCheck size={14} />
                {t('admin.notifications.markAllRead')}
              </button>
            )}
          </div>

          <div className="max-h-[380px] overflow-y-auto">
            {notifications.length === 0 && (
              <p className="px-4 py-10 text-center text-sm text-ink/45">{t('admin.notifications.empty')}</p>
            )}
            {notifications.map((n) => {
              const { title, body } = text(n);
              const unreadItem = n.read_at === null;
              const Icon = n.type === 'user_warned' ? ShieldAlert : Timer;
              return (
                <button
                  key={n.id}
                  onClick={() => {
                    if (unreadItem) markRead(n.id);
                    setOpen(false);
                    navigate('/admin/rework-refusals');
                  }}
                  className={`flex w-full items-start gap-3 border-b border-ink/5 px-4 py-3 text-left transition hover:bg-sand-50 ${
                    unreadItem ? 'bg-amber-50/60' : 'opacity-70'
                  }`}
                >
                  <span
                    className={`mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-full text-white ${
                      n.type === 'user_warned' ? 'bg-amber-500' : 'bg-clay-500'
                    }`}
                  >
                    <Icon size={15} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2">
                      <span className="truncate text-sm font-semibold text-ink">{title}</span>
                      {unreadItem && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-red-500" />}
                    </span>
                    <span className="mt-0.5 block text-xs leading-relaxed text-ink/60">{body}</span>
                    <span className="mt-1 block text-[11px] text-ink/40">{formatDate(n.created_at)}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
