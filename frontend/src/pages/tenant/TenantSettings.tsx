import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { apiTenant, getApiKey, getTenant } from '../../lib/apiTenant';
import { useToast } from '../../components/ui/Toast';
import { Mail, ShieldCheck, Globe, Save } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/Card';
import { Button } from '../../components/ui/Button';
import { Field } from '../../components/ui/Field';

export default function TenantSettings() {
  const { t } = useTranslation();
  const [loading, setLoading] = useState(false);
  const [webhookUrl, setWebhookUrl] = useState('');
  const [webhookSecret, setWebhookSecret] = useState('');
  const { push } = useToast();

  useEffect(() => {
    apiTenant
      .get<{ data: { webhook_url: string | null; has_webhook_secret: boolean; events: string[] } }>('/webhooks/config')
      .then((d) => {
        setWebhookUrl(d.data.webhook_url || '');
      })
      .catch(() => {
        /* ignore — config non dispo */
      });
  }, []);

  const rawApiKey = getApiKey();
  const tenant = getTenant();

  const onSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      await apiTenant.put('/webhooks/config', {
        webhook_url: webhookUrl || null,
        webhook_secret: webhookSecret || undefined,
      });
      push('success', t('tenant.settings.saved'));
    } catch (err: any) {
      push('error', err?.message || t('tenant.settings.saveError'));
    } finally {
      setLoading(false);
    }
  };

  const onEmitTest = async () => {
    setLoading(true);
    try {
      await apiTenant.post('/webhooks/emit', {
        event: 'document.generated',
        payload: { document_id: 0, title: 'Test webhook', tenant_id: tenant?.id },
      });
      push('success', t('tenant.settings.webhookSent'));
    } catch (err: any) {
      push('error', err?.message || t('tenant.settings.webhookError'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="container-app py-10">
      <div className="flex flex-wrap items-center justify-between gap-4 mb-8">
        <div>
          <p className="text-sm text-ink/50">{t('tenant.settings.eyebrow')}</p>
          <h1 className="mt-1 font-display text-3xl font-semibold text-forest-900">{t('tenant.settings.title')}</h1>
        </div>
      </div>

      <div className="grid gap-8 lg:grid-cols-3">
        {/* Webhook config */}
        <Card className="lg:col-span-2">
          <CardHeader className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Mail size={20} className="text-forest-700" />
              <CardTitle className="text-sm font-medium text-ink">{t('tenant.settings.webhook')}</CardTitle>
            </div>
            <p className="text-xs text-ink/45">{t('tenant.settings.webhookDesc')}</p>
          </CardHeader>
          <CardContent>
            <form onSubmit={onSave} className="space-y-5">
              <Field
                field={{
                  name: 'webhook_url',
                  label: t('tenant.settings.webhookUrl'),
                  type: 'text',
                  required: false,
                  placeholder: 'https://api.mon-tenant.com/webhooks/afrodocs',
                }}
                value={webhookUrl}
                onChange={(v) => setWebhookUrl(v)}
              />
              <Field
                field={{
                  name: 'webhook_secret',
                  label: t('tenant.settings.webhookSecret'),
                  type: 'text',
                  required: false,
                  placeholder: t('tenant.settings.webhookSecretPlaceholder'),
                  help: t('tenant.settings.webhookSecretHelp'),
                }}
                value={webhookSecret}
                onChange={(v) => setWebhookSecret(v)}
              />
              <div className="flex items-center gap-3">
                <Button type="submit" variant="accent" loading={loading}>
                  <Save size={16} /> {t('common.save')}
                </Button>
                <Button variant="ghost" onClick={onEmitTest} loading={loading}>
                  <Globe size={16} /> {t('tenant.settings.testWebhook')}
                </Button>
              </div>
              <p className="text-xs text-ink/45">
                {t('tenant.settings.webhookEvents')}:
                <br />
                <span className="text-xs text-forest-600">document.generated • document.rework_refused • document.delivered • document.expired • quota.threshold</span>
              </p>
            </form>
          </CardContent>
        </Card>

        {/* Tenant info */}
        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-medium text-ink">{t('tenant.settings.tenantInfo')}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex items-center justify-between">
              <span className="text-sm text-ink">{t('tenant.settings.name')}</span>
              <span className="text-sm font-medium text-forest-900">{tenant?.name}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-sm text-ink">{t('tenant.settings.slug')}</span>
              <span className="text-xs font-mono text-ink/45">{tenant?.slug}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-sm text-ink">{t('tenant.settings.plan')}</span>
              <span className="text-sm font-medium text-forest-700">{'plan' in (tenant || {}) ? (tenant as { plan?: string }).plan : '-'}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-sm text-ink">{t('tenant.settings.status')}</span>
              <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${(tenant as { status?: string })?.status === 'active' || (tenant as { status?: string })?.status === 'trial' ? 'bg-forest-100 text-forest-700' : 'bg-red-100 text-red-700'}`}>
                {(tenant as { status?: string })?.status}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-sm text-ink">{t('tenant.settings.apiKey')}</span>
              <code className="text-xs font-mono text-forest-600 break-all">{rawApiKey ? rawApiKey.slice(0, 16) + '…' : '—'}</code>
            </div>
          </CardContent>
        </Card>

        {/* Supported events */}
        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-medium text-ink">{t('tenant.settings.events')}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex items-center justify-between p-3 rounded-lg bg-sand-50 border border-ink/5">
              <div className="flex items-center gap-3">
                <ShieldCheck size={16} className="text-forest-600" />
                <span className="text-sm text-ink">{t('tenant.settings.eventDocGenerated')}</span>
              </div>
              <span className="text-xs font-mono text-forest-700">document.generated</span>
            </div>
            <div className="flex items-center justify-between p-3 rounded-lg bg-sand-50 border border-ink/5">
              <div className="flex items-center gap-3">
                <ShieldCheck size={16} className="text-forest-600" />
                <span className="text-sm text-ink">{t('tenant.settings.eventDocRefused')}</span>
              </div>
              <span className="text-xs font-mono text-forest-700">document.rework_refused</span>
            </div>
            <div className="flex items-center justify-between p-3 rounded-lg bg-sand-50 border border-ink/5">
              <div className="flex items-center gap-3">
                <ShieldCheck size={16} className="text-forest-600" />
                <span className="text-sm text-ink">{t('tenant.settings.eventDocDelivered')}</span>
              </div>
              <span className="text-xs font-mono text-forest-700">document.delivered</span>
            </div>
            <div className="flex items-center justify-between p-3 rounded-lg bg-sand-50 border border-ink/5">
              <div className="flex items-center gap-3">
                <ShieldCheck size={16} className="text-forest-600" />
                <span className="text-sm text-ink">{t('tenant.settings.eventDocExpired')}</span>
              </div>
              <span className="text-xs font-mono text-forest-700">document.expired</span>
            </div>
            <div className="flex items-center justify-between p-3 rounded-lg bg-sand-50 border border-ink/5">
              <div className="flex items-center gap-3">
                <ShieldCheck size={16} className="text-forest-600" />
                <span className="text-sm text-ink">{t('tenant.settings.eventQuotaThreshold')}</span>
              </div>
              <span className="text-xs font-mono text-forest-700">quota.threshold</span>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
