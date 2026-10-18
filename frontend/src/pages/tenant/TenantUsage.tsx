import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { apiTenant } from '../../lib/apiTenant';
import { Loader2, Coins, Calendar, TrendingUp } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/Card';
import type { TenantUsage, TenantUsageHistoryItem } from '../../lib/types';

export default function TenantUsage() {
  const { t } = useTranslation();
  const [usage, setUsage] = useState<TenantUsage | null>(null);
  const [history, setHistory] = useState<TenantUsageHistoryItem[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    Promise.all([
      apiTenant.get<TenantUsage>('/billing/usage').then((d) => setUsage(d)).catch(() => setUsage(null)),
      apiTenant.get<{ data: TenantUsageHistoryItem[] }>('/usage/history').then((d) => setHistory(d.data)).catch(() => setHistory([])),
    ]).finally(() => setLoading(false));
  }, []);

  if (loading) {
    return (
      <div className="container-app py-10 grid place-items-center min-h-[400px]">
        <Loader2 className="animate-spin text-forest-700" size={32} />
      </div>
    );
  }

  if (!usage) {
    return (
      <div className="container-app py-10 text-center">
        <p className="text-ink/45">{t('tenant.usage.noData')}</p>
      </div>
    );
  }

  const pctDocs = Math.round((usage.documents.used / Math.max(usage.documents.limit, 1)) * 100);
  const pctCredits = Math.round((usage.credits.used / Math.max(usage.credits.limit, 1)) * 100);

  return (
    <div className="container-app py-10">
      <div className="flex flex-wrap items-center justify-between gap-4 mb-8">
        <div>
          <p className="text-sm text-ink/50">{t('tenant.usage.eyebrow')}</p>
          <h1 className="mt-1 font-display text-3xl font-semibold text-forest-900">{t('tenant.usage.title')}</h1>
        </div>
      </div>

      <div className="grid gap-6 mb-8 lg:grid-cols-3">
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <CardTitle className="text-sm font-medium text-ink">{t('tenant.usage.documents')}</CardTitle>
              <Coins size={20} className="text-forest-700" />
            </div>
          </CardHeader>
          <CardContent>
            <div className="flex items-center justify-between">
              <div>
                <p className="text-3xl font-bold text-forest-900">{usage.documents.used}</p>
                <p className="text-xs text-ink/45">{t('tenant.usage.of', { total: usage.documents.limit })}</p>
              </div>
              <div className="text-right">
                <span className={`badge ${pctDocs > 90 ? 'bg-red-100 text-red-700' : pctDocs > 70 ? 'bg-gold-400/20 text-gold-600' : 'bg-forest-100 text-forest-700'}`}>
                  {pctDocs}%
                </span>
              </div>
            </div>
            <div className="mt-4 h-2 w-full bg-sand-200 rounded-full overflow-hidden">
              <div className={`h-full bg-forest-600 ${pctDocs > 90 ? 'bg-red-600' : pctDocs > 70 ? 'bg-gold-600' : ''}`} style={{ width: `${Math.min(pctDocs, 100)}%` }} />
            </div>
            <p className="mt-2 text-xs text-ink/45">{usage.documents.remaining} {t('tenant.usage.remaining')}</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <CardTitle className="text-sm font-medium text-ink">{t('tenant.usage.credits')}</CardTitle>
              <TrendingUp size={20} className="text-gold-600" />
            </div>
          </CardHeader>
          <CardContent>
            <div className="flex items-center justify-between">
              <div>
                <p className="text-3xl font-bold text-forest-900">{usage.credits.used}</p>
                <p className="text-xs text-ink/45">{t('tenant.usage.of', { total: usage.credits.limit })}</p>
              </div>
              <div className="text-right">
                <span className={`badge ${pctCredits > 90 ? 'bg-red-100 text-red-700' : pctCredits > 70 ? 'bg-gold-400/20 text-gold-600' : 'bg-forest-100 text-forest-700'}`}>
                  {pctCredits}%
                </span>
              </div>
            </div>
            <div className="mt-4 h-2 w-full bg-sand-200 rounded-full overflow-hidden">
              <div className={`h-full bg-forest-600 ${pctCredits > 90 ? 'bg-red-600' : pctCredits > 70 ? 'bg-gold-600' : ''}`} style={{ width: `${Math.min(pctCredits, 100)}%` }} />
            </div>
            <p className="mt-2 text-xs text-ink/45">{usage.credits.remaining} {t('tenant.usage.remaining')}</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <CardTitle className="text-sm font-medium text-ink">{t('tenant.usage.reworks')}</CardTitle>
              <Calendar size={20} className="text-clay-600" />
            </div>
          </CardHeader>
          <CardContent>
            <div className="flex items-center justify-between">
              <div>
                <p className="text-3xl font-bold text-forest-900">{usage.reworks.used}</p>
                <p className="text-xs text-ink/45">{t('tenant.usage.of', { total: usage.reworks.limit })}</p>
              </div>
              <div className="text-right">
                <span className="badge bg-sand-100 text-ink/60">
                  {Math.round((usage.reworks.used / Math.max(usage.reworks.limit, 1)) * 100)}%
                </span>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      <div className="card overflow-hidden">
        <div className="border-b border-ink/5 bg-sand-50 px-6 py-4">
          <h2 className="font-display text-sm font-semibold text-forest-900">{t('tenant.usage.history')}</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="table-app w-full">
            <thead>
              <tr className="bg-sand-50/70">
                <th>{t('tenant.usage.thPeriod')}</th>
                <th>{t('tenant.usage.thDocuments')}</th>
                <th>{t('tenant.usage.thReworks')}</th>
                <th className="text-right">{t('tenant.usage.thCredits')}</th>
              </tr>
            </thead>
            <tbody>
              {history.length > 0 ? (
                history.map((h) => (
                  <tr key={h.period}>
                    <td className="font-medium text-ink">{h.period}</td>
                    <td className="text-ink/60">{h.documents_used}</td>
                    <td className="text-ink/60">{h.rework_used}</td>
                    <td className="text-right text-ink/60">{h.credits_used}</td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={4} className="text-center py-8 text-ink/45">
                    {t('tenant.usage.noHistory')}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
