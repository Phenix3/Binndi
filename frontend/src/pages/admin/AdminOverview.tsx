import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Users, FileText, Coins, Cable, Loader2, ArrowRight, ShieldCheck, Globe2, CreditCard } from 'lucide-react';
import { api } from '../../lib/api';
import { formatMoney } from '../../lib/money';
import { trDb, trDbStatus } from '../../lib/trDb';
import type { Currency } from '../../lib/types';

interface Overview {
  stats: {
    users: number;
    docs: number;
    generated: number;
    creditsTotal: number;
    creditsSpent: number;
    purchases: number;
    docTypes: number;
    providers: number;
  };
  recent_documents: { id: number; title: string; status: string; created_at: string; user_name: string; type_name: string }[];
  recent_transactions: { id: number; amount: number; type: string; description: string; created_at: string; user_name: string }[];
  format_coverage: { variants: number; countries_covered: number };
  conformity_pass_rate: { scored: number; passed: number; rate: number };
  conformity_by_type: { type_name: string; scored: number; passed: number }[];
  payments: {
    totalOrders: number;
    successfulOrders: number;
    pendingOrders: number;
    collected: number;
    successRate: number;
  };
}

const statusMap: Record<string, string> = {
  generated: 'Généré',
  draft: 'Brouillon',
  error: 'Erreur',
  generating: 'Génération…',
};

export default function AdminOverview() {
  const { t } = useTranslation();
  const [data, setData] = useState<Overview | null>(null);
  const [currencyInfo, setCurrencyInfo] = useState<Currency | null>(null);

  useEffect(() => {
    api.get<Overview>('/api/admin/overview').then(setData).catch(() => setData(null));
    api.get<{ settings: { currency_info: Currency | null } }>('/api/admin/settings').then((d) => setCurrencyInfo(d.settings.currency_info)).catch(() => undefined);
  }, []);

  if (!data) {
    return <div className="grid place-items-center py-24"><Loader2 className="animate-spin text-forest-700" /></div>;
  }

  const cards = [
    { label: t('admin.overview.users'), value: data.stats.users, icon: Users, color: 'bg-forest-700' },
    { label: t('admin.overview.documents'), value: data.stats.docs, icon: FileText, color: 'bg-clay-500' },
    { label: t('admin.overview.creditsCirculating'), value: Math.floor(data.stats.creditsTotal), icon: Coins, color: 'bg-gold-500' },
    { label: t('admin.overview.activeProviders'), value: data.stats.providers, icon: Cable, color: 'bg-forest-800' },
  ];

  return (
    <div>
      <h1 className="font-display text-3xl font-semibold text-forest-900">{t('admin.overview.title')}</h1>
      <p className="mt-1 text-sm text-ink/50">{t('admin.overview.subtitle')}</p>

      <div className="mt-7 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {cards.map((c) => (
          <div key={c.label} className="card flex items-center gap-4 p-5">
            <span className={`grid h-12 w-12 shrink-0 place-items-center rounded-2xl ${c.color} text-white`}>
              <c.icon size={22} />
            </span>
            <div>
              <p className="text-xs text-ink/45">{c.label}</p>
              <p className="font-display text-2xl font-bold text-forest-900">{c.value}</p>
            </div>
          </div>
        ))}
      </div>

      <div className="mt-8 grid gap-6 lg:grid-cols-2">
        <section>
          <div className="mb-3 flex items-center justify-between">
            <h2 className="font-display text-lg font-semibold text-forest-900">{t('admin.overview.recentDocs')}</h2>
            <Link to="/admin/document-types" className="text-xs font-semibold text-clay-600 hover:underline">{t('admin.overview.manage')}</Link>
          </div>
          <div className="card divide-y divide-ink/5">
            {data.recent_documents.length === 0 && <p className="px-5 py-6 text-sm text-ink/45">{t('admin.overview.noDocs')}</p>}
            {data.recent_documents.map((d) => (
              <div key={d.id} className="flex items-center gap-3 px-5 py-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-ink">{d.title}</p>
                  <p className="text-xs text-ink/45">{d.user_name} · {trDb(d.type_name)}</p>
                </div>
                <span className={`badge ${d.status === 'generated' ? 'bg-forest-100 text-forest-700' : d.status === 'error' ? 'bg-red-100 text-red-700' : 'bg-sand-200 text-ink/60'}`}>
                  {trDbStatus(statusMap[d.status] ?? d.status)}
                </span>
              </div>
            ))}
          </div>
        </section>

        <section>
          <h2 className="mb-3 font-display text-lg font-semibold text-forest-900">{t('admin.overview.recentTx')}</h2>
          <div className="card divide-y divide-ink/5">
            {data.recent_transactions.length === 0 && <p className="px-5 py-6 text-sm text-ink/45">{t('admin.overview.noTx')}</p>}
            {data.recent_transactions.map((t) => (
              <div key={t.id} className="flex items-center gap-3 px-5 py-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm text-ink">{t.description}</p>
                  <p className="text-xs text-ink/45">{t.user_name}</p>
                </div>
                <span className={`font-bold text-sm ${t.amount >= 0 ? 'text-forest-700' : 'text-clay-600'}`}>
                  {t.amount >= 0 ? '+' : ''}{t.amount}
                </span>
              </div>
            ))}
          </div>
        </section>
      </div>

      <div className="mt-8 grid gap-4 sm:grid-cols-3">
        {[
          { label: t('admin.overview.formatCoverage'), value: `${data.format_coverage.countries_covered} ${t('admin.overview.countriesShort')} · ${data.format_coverage.variants}`, icon: Globe2 },
          { label: t('admin.overview.conformityPassRate'), value: `${data.conformity_pass_rate.rate}%`, icon: ShieldCheck },
      { label: t('admin.overview.genDocs'), value: data.stats.generated, icon: FileText },
      { label: t('admin.overview.paymentsCollected'), value: formatMoney(data.payments.collected, currencyInfo), icon: CreditCard },
    ].map((s) => (
          <div key={s.label} className="card flex items-center gap-4 p-5">
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-forest-100 text-forest-700">
              <s.icon size={20} />
            </span>
            <div>
              <p className="text-xs text-ink/45">{s.label}</p>
              <p className="font-display text-xl font-bold text-forest-900">{s.value}</p>
            </div>
          </div>
        ))}
      </div>

      {data.conformity_by_type.length > 0 && (
        <div className="mt-8">
          <h2 className="mb-3 font-display text-lg font-semibold text-forest-900">{t('admin.overview.conformityByType')}</h2>
          <div className="card divide-y divide-ink/5">
            {data.conformity_by_type.map((r) => (
              <div key={r.type_name} className="flex items-center gap-3 px-5 py-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-ink">{trDb(r.type_name)}</p>
                  <p className="text-xs text-ink/45">{t('admin.overview.conformityScored', { count: r.scored })}</p>
                </div>
                <span className={`badge ${r.passed / Math.max(1, r.scored) >= 0.8 ? 'bg-forest-100 text-forest-700' : 'bg-gold-400/15 text-gold-600'}`}>
                  {Math.round((r.passed / Math.max(1, r.scored)) * 100)}%
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="mt-8 grid gap-4 sm:grid-cols-3">
        {[
          { label: t('admin.overview.creditsSpent'), value: Math.floor(data.stats.creditsSpent) },
          { label: t('admin.overview.revenue'), value: formatMoney(data.stats.purchases, currencyInfo) },
        ].map((s) => (
          <div key={s.label} className="card flex items-center justify-between p-5">
            <p className="text-sm text-ink/50">{s.label}</p>
            <p className="font-display text-xl font-bold text-forest-900">{s.value}</p>
          </div>
        ))}
      </div>

      <div className="mt-8 rounded-2xl border border-gold-500/30 bg-gold-400/10 p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h3 className="font-display text-lg font-semibold text-forest-900">{t('admin.overview.configureProviderTitle')}</h3>
            <p className="mt-1 text-sm text-ink/55">{t('admin.overview.configureProviderText')}</p>
          </div>
          <Link to="/admin/providers" className="btn-accent">
            {t('admin.overview.configure')} <ArrowRight size={15} />
          </Link>
        </div>
      </div>
    </div>
  );
}
