import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CreditCard, Loader2, DollarSign, CheckCircle, Clock } from 'lucide-react';
import { api } from '../../lib/api';
import { formatMoney } from '../../lib/money';
import type { PaymentOrder, PaymentStats, Currency } from '../../lib/types';

const STATUS_LABELS: Record<string, { fr: string; en: string; color: string }> = {
  pending: { fr: 'En attente', en: 'Pending', color: 'bg-gold-400/15 text-gold-600' },
  processing: { fr: 'En cours', en: 'Processing', color: 'bg-gold-400/15 text-gold-600' },
  succeeded: { fr: 'Réussi', en: 'Succeeded', color: 'bg-forest-100 text-forest-700' },
  failed: { fr: 'Échoué', en: 'Failed', color: 'bg-red-100 text-red-700' },
  cancelled: { fr: 'Annulé', en: 'Cancelled', color: 'bg-sand-200 text-ink/60' },
};

export default function AdminPayments() {
  const { t } = useTranslation();
  const [orders, setOrders] = useState<PaymentOrder[]>([]);
  const [stats, setStats] = useState<PaymentStats | null>(null);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<string>('');
  const [currencyInfo, setCurrencyInfo] = useState<Currency | null>(null);

  useEffect(() => {
    const fetchAll = async () => {
      try {
        const params = new URLSearchParams();
        if (filter) params.set('status', filter);
        const [ordersRes, statsRes] = await Promise.all([
          api.get<{ orders: PaymentOrder[]; total: number }>(`/api/admin/payments?${params}`),
          api.get<PaymentStats>('/api/admin/payments/stats'),
        ]);
        setOrders(ordersRes.orders);
        setTotal(ordersRes.total);
        setStats(statsRes);
      } catch {
        // ignore
      } finally {
        setLoading(false);
      }
    };
    fetchAll();
  }, [filter]);

  useEffect(() => {
    api.get<{ settings: { currency_info: Currency | null } }>('/api/admin/settings')
      .then((d) => setCurrencyInfo(d.settings.currency_info))
      .catch(() => undefined);
  }, []);

  if (loading) {
    return <div className="grid place-items-center py-24"><Loader2 className="animate-spin text-forest-700" /></div>;
  }

  const statusLabel = (s: string) => {
    const entry = STATUS_LABELS[s];
    if (!entry) return s;
    return entry.fr;
  };

  const statusColor = (s: string) => {
    return STATUS_LABELS[s]?.color ?? 'bg-sand-200 text-ink/60';
  };

  const formatDate = (d: string) => {
    return new Date(d).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  };

  return (
    <div>
      <h1 className="font-display text-3xl font-semibold text-forest-900">{t('admin.payments.title')}</h1>
      <p className="mt-1 text-sm text-ink/50">{t('admin.payments.subtitle')}</p>

      {/* Stats cards */}
      {stats && (
        <div className="mt-7 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="card flex items-center gap-4 p-5">
            <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-gold-500 text-white">
              <DollarSign size={22} />
            </span>
            <div>
              <p className="text-xs text-ink/45">{t('admin.payments.totalCollected')}</p>
              <p className="font-display text-2xl font-bold text-forest-900">{formatMoney(stats.totalCollected, currencyInfo)}</p>
            </div>
          </div>
          <div className="card flex items-center gap-4 p-5">
            <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-forest-700 text-white">
              <CheckCircle size={22} />
            </span>
            <div>
              <p className="text-xs text-ink/45">{t('admin.payments.successRate')}</p>
              <p className="font-display text-2xl font-bold text-forest-900">{Math.round(stats.successRate)}%</p>
            </div>
          </div>
          <div className="card flex items-center gap-4 p-5">
            <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-clay-500 text-white">
              <CreditCard size={22} />
            </span>
            <div>
              <p className="text-xs text-ink/45">{t('admin.payments.totalOrders')}</p>
              <p className="font-display text-2xl font-bold text-forest-900">{stats.totalOrders}</p>
            </div>
          </div>
          <div className="card flex items-center gap-4 p-5">
            <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-forest-800 text-white">
              <Clock size={22} />
            </span>
            <div>
              <p className="text-xs text-ink/45">{t('admin.payments.pendingOrders')}</p>
              <p className="font-display text-2xl font-bold text-forest-900">{stats.pendingOrders}</p>
            </div>
          </div>
        </div>
      )}

      {/* Filters */}
      <div className="mt-7 flex items-center gap-3">
        <span className="text-sm font-medium text-ink/50">{t('common.filter')}:</span>
        {['', 'succeeded', 'pending', 'failed', 'cancelled'].map((f) => (
          <button
            key={f}
            onClick={() => { setFilter(f); setLoading(true); }}
            className={`rounded-full px-3 py-1 text-xs font-semibold transition ${
              filter === f
                ? 'bg-forest-800 text-sand-50'
                : 'bg-sand-100 text-ink/50 hover:bg-sand-200'
            }`}
          >
            {f ? statusLabel(f) : t('common.all')}
          </button>
        ))}
      </div>

      {/* Orders table */}
      <div className="mt-4 card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-ink/5 text-xs font-semibold uppercase tracking-wide text-ink/45">
                <th className="px-5 py-3">{t('admin.payments.thId')}</th>
                <th className="px-5 py-3">{t('admin.payments.thUser')}</th>
                <th className="px-5 py-3">{t('admin.payments.thPackage')}</th>
                <th className="px-5 py-3">{t('admin.payments.thAmount')}</th>
                <th className="px-5 py-3">{t('admin.payments.thStatus')}</th>
                <th className="px-5 py-3">{t('admin.payments.thDate')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-ink/5">
              {orders.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-5 py-8 text-center text-sm text-ink/45">{t('admin.payments.empty')}</td>
                </tr>
              )}
              {orders.map((o) => (
                <tr key={o.id} className="hover:bg-sand-50">
                  <td className="px-5 py-3 font-mono text-xs text-ink/60">#{o.id}</td>
                  <td className="px-5 py-3">
                    <p className="font-medium text-ink">{o.user_name || o.user_email || '—'}</p>
                    {o.user_email && o.user_name && <p className="text-xs text-ink/45">{o.user_email}</p>}
                  </td>
                  <td className="px-5 py-3 text-ink/70">{o.package_name || `Pack #${o.package_id}`}</td>
                  <td className="px-5 py-3 font-semibold text-forest-800">{formatMoney(o.amount, currencyInfo)}</td>
                  <td className="px-5 py-3">
                    <span className={`badge ${statusColor(o.status)}`}>{statusLabel(o.status)}</span>
                  </td>
                  <td className="px-5 py-3 text-xs text-ink/50">{formatDate(o.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {total > orders.length && (
          <div className="border-t border-ink/5 px-5 py-3 text-xs text-ink/45">
            {t('admin.payments.showing', { count: orders.length, total })}
          </div>
        )}
      </div>

      {/* By country breakdown */}
      {stats && Object.keys(stats.byCountry).length > 0 && (
        <div className="mt-8">
          <h2 className="mb-3 font-display text-lg font-semibold text-forest-900">{t('admin.payments.byCountry')}</h2>
          <div className="card divide-y divide-ink/5">
            {Object.entries(stats.byCountry).map(([country, data]) => (
              <div key={country} className="flex items-center justify-between px-5 py-3">
                <span className="text-sm font-medium text-ink">{country}</span>
                <div className="flex items-center gap-4">
                  <span className="text-xs text-ink/45">{data.count} {t('admin.payments.orders')}</span>
                  <span className="font-semibold text-sm text-forest-800">{formatMoney(data.total, currencyInfo)}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
