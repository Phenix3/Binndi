import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useTenantAuth } from '../../lib/tenantStore';
import { apiTenant } from '../../lib/apiTenant';
import type { TenantUsage } from '../../lib/types';
import { FileText, ShieldCheck, Key, Coins, CheckCircle2 } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/Card';

export default function TenantDashboard() {
  const { t } = useTranslation();
  const { tenant } = useTenantAuth();
  const [usage, setUsage] = useState<TenantUsage | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    apiTenant
      .get<TenantUsage>('/billing/usage')
      .then((d) => setUsage(d))
      .catch(() => setUsage(null))
      .finally(() => setLoading(false));
  }, []);

  const planLabels: Record<string, string> = {
    trial: t('tenant.nav.planTrial'),
    starter: t('tenant.nav.planStarter'),
    pro: t('tenant.nav.planPro'),
    enterprise: t('tenant.nav.planEnterprise'),
  };

  if (loading) {
    return (
      <div className="container-app py-10 grid place-items-center min-h-[400px]">
        <FileText className="animate-spin text-forest-700" size={32} />
      </div>
    );
  }

  return (
    <div className="container-app py-10">
      <div className="flex flex-wrap items-center justify-between gap-4 mb-8">
        <div>
          <p className="text-sm text-ink/50">{t('tenant.dashboard.eyebrow')}</p>
          <h1 className="mt-1 font-display text-3xl font-semibold text-forest-900">{t('tenant.dashboard.title')}</h1>
        </div>
      </div>

      <div className="grid gap-6 mb-8 lg:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-medium text-ink">{t('tenant.dashboard.tenant')}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="font-medium text-forest-900">{tenant?.name}</p>
            <p className="text-xs text-ink/45">{tenant?.slug}</p>
            <span className="mt-2 inline-flex items-center gap-1 rounded-full bg-forest-100 px-3 py-1 text-[11px] font-semibold text-forest-700">
              {planLabels[tenant?.plan ?? 'trial']}
            </span>
          </CardContent>
        </Card>

        {usage && (
          <Card>
            <CardHeader>
              <CardTitle className="text-sm font-medium text-ink">{t('tenant.dashboard.documents')}</CardTitle>
            </CardHeader>
            <CardContent className="flex items-center justify-between">
              <div>
                <p className="text-2xl font-bold text-forest-900">{usage.documents.used}</p>
                <p className="text-xs text-ink/45">{t('tenant.dashboard.thisMonth', { count: usage.documents.used })}</p>
              </div>
              <div className="text-right">
                <span className="badge bg-sand-100 text-ink/60">
                  {usage.documents.remaining} {t('common.remaining')}
                </span>
              </div>
            </CardContent>
          </Card>
        )}

        {usage && (
          <Card>
            <CardHeader>
              <CardTitle className="text-sm font-medium text-ink">{t('tenant.dashboard.credits')}</CardTitle>
            </CardHeader>
            <CardContent className="flex items-center justify-between">
              <div>
                <p className="text-2xl font-bold text-forest-900">{usage.credits.used}</p>
                <p className="text-xs text-ink/45">{t('tenant.dashboard.creditsUsed')}</p>
              </div>
              <div className="text-right">
                <span className="badge bg-sand-100 text-ink/60">
                  {usage.credits.remaining} {t('common.remaining')}
                </span>
              </div>
            </CardContent>
          </Card>
        )}
      </div>

      <div className="grid gap-4 lg:grid-cols-4 mb-8">
        <Card className="cursor-pointer hover:bg-forest-50 transition" onClick={() => {}}>
          <CardContent className="pt-6 pb-8">
            <FileText size={28} className="text-forest-700 mb-3" />
            <h3 className="font-medium text-forest-900">{t('tenant.dashboard.newDocument')}</h3>
            <p className="text-xs text-ink/45 mt-1">{t('tenant.dashboard.newDocumentDesc')}</p>
          </CardContent>
        </Card>
        <Card className="cursor-pointer hover:bg-forest-50 transition" onClick={() => {}}>
          <CardContent className="pt-6 pb-8">
            <ShieldCheck size={28} className="text-forest-700 mb-3" />
            <h3 className="font-medium text-forest-900">{t('tenant.dashboard.formats')}</h3>
            <p className="text-xs text-ink/45 mt-1">{t('tenant.dashboard.formatsDesc')}</p>
          </CardContent>
        </Card>
        <Card className="cursor-pointer hover:bg-forest-50 transition" onClick={() => {}}>
          <CardContent className="pt-6 pb-8">
            <Key size={28} className="text-forest-700 mb-3" />
            <h3 className="font-medium text-forest-900">{t('tenant.dashboard.apiKeys')}</h3>
            <p className="text-xs text-ink/45 mt-1">{t('tenant.dashboard.apiKeysDesc')}</p>
          </CardContent>
        </Card>
        <Card className="cursor-pointer hover:bg-forest-50 transition" onClick={() => {}}>
          <CardContent className="pt-6 pb-8">
            <Coins size={28} className="text-forest-700 mb-3" />
            <h3 className="font-medium text-forest-900">{t('tenant.dashboard.usage')}</h3>
            <p className="text-xs text-ink/45 mt-1">{t('tenant.dashboard.usageDesc')}</p>
          </CardContent>
        </Card>
      </div>

      <div className="card overflow-hidden">
        <div className="border-b border-ink/5 bg-sand-50 px-6 py-4">
          <h2 className="font-display text-sm font-semibold text-forest-900">{t('tenant.dashboard.status')}</h2>
        </div>
        <div className="px-6 py-4 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <ShieldCheck size={16} className="text-forest-600" />
              <span className="text-sm text-ink">{t('tenant.dashboard.statusActive')}</span>
            </div>
            <span className="text-xs font-medium text-forest-700">{t('tenant.dashboard.apiReady')}</span>
          </div>
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <CheckCircle2 size={16} className="text-sky-600" />
              <span className="text-sm text-ink">{t('tenant.dashboard.webhookReady')}</span>
            </div>
            <span className="text-xs font-medium text-sky-700">{t('tenant.dashboard.configured')}</span>
          </div>
        </div>
      </div>
    </div>
  );
}
