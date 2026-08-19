import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Save, Loader2, Coins, Cable, Bot, ShieldAlert, Mail, MailCheck, CreditCard, Smartphone } from 'lucide-react';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/store';
import { useToast } from '../../components/ui/Toast';
import { Button } from '../../components/ui/Button';
import { formatMoney } from '../../lib/money';
import type { Agent, Currency, Provider, Settings } from '../../lib/types';

interface AdminSettingsResponse {
  settings: Settings;
  currencies: Currency[];
}

export default function AdminSettings() {
  const { t } = useTranslation();
  const { push } = useToast();
  const { refreshUser } = useAuth();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testingMail, setTestingMail] = useState(false);
  const [providers, setProviders] = useState<Provider[]>([]);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [currencies, setCurrencies] = useState<Currency[]>([]);
  const [form, setForm] = useState({
    site_name: '',
    site_tagline: '',
    currency: 'XOF',
    registration_bonus_credits: '0',
    min_credits_for_generation: '1',
    rework_refusal_block_threshold: '0',
    rework_refusal_grace_refusals: '2',
    rework_refusal_grace_days: '7',
    rework_refusal_grace_alert_days: '2',
    conformity_autofix: true,
    acceptance_reminder_days: '7',
    mail_enabled: false,
    smtp_host: '',
    smtp_port: '587',
    smtp_user: '',
    smtp_pass: '',
    smtp_from: '',
    default_provider_id: '',
    default_writer_agent_id: '',
    default_reviewer_agent_id: '',
    // K-PAY settings
    payment_mode: 'sandbox' as 'sandbox' | 'live',
    kpay_enabled: false,
    kpay_api_key: '',
    kpay_username: '',
    kpay_password: '',
    kpay_retailer_id: '',
    kpay_webhook_secret: '',
    kpay_default_provider: 'auto',
  });
  const [kpaySettings, setKpaySettings] = useState<{
    hasApiKey: boolean;
    hasUsername: boolean;
    hasPassword: boolean;
    hasRetailerId: boolean;
    hasWebhookSecret: boolean;
  } | null>(null);
  const [tiers, setTiers] = useState<{ min_credits: number; unit_price: number }[]>([]);

  useEffect(() => {
    Promise.all([
      api.get<AdminSettingsResponse>('/api/admin/settings'),
      api.get<{ providers: Provider[] }>('/api/admin/providers'),
      api.get<{ agents: Agent[] }>('/api/admin/agents'),
    ])
      .then(([s, p, a]) => {
        const settings = s.settings;
        setForm({
          site_name: settings.site_name,
          site_tagline: settings.site_tagline,
          currency: settings.currency,
          registration_bonus_credits: String(settings.registration_bonus_credits),
          min_credits_for_generation: String(settings.min_credits_for_generation),
          rework_refusal_block_threshold: String(settings.rework_refusal_block_threshold ?? 0),
          rework_refusal_grace_refusals: String(settings.rework_refusal_grace_refusals ?? 2),
          rework_refusal_grace_days: String(settings.rework_refusal_grace_days ?? 7),
          rework_refusal_grace_alert_days: String(settings.rework_refusal_grace_alert_days ?? 2),
          conformity_autofix: settings.conformity_autofix ?? true,
          acceptance_reminder_days: String(settings.acceptance_reminder_days ?? 7),
          mail_enabled: settings.mail_enabled ?? false,
          smtp_host: settings.smtp_host ?? '',
          smtp_port: String(settings.smtp_port ?? 587),
          smtp_user: settings.smtp_user ?? '',
          smtp_pass: '', // écriture seule : jamais rechargé depuis l'API
          smtp_from: settings.smtp_from ?? '',
          default_provider_id: settings.default_provider_id ? String(settings.default_provider_id) : '',
          default_writer_agent_id: settings.default_writer_agent_id ? String(settings.default_writer_agent_id) : '',
          default_reviewer_agent_id: settings.default_reviewer_agent_id ? String(settings.default_reviewer_agent_id) : '',
          // K-PAY settings
          payment_mode: (settings as unknown as Record<string, unknown>).payment_mode as 'sandbox' | 'live' || 'sandbox',
          kpay_enabled: (settings as unknown as Record<string, unknown>).kpay_enabled === '1',
          kpay_api_key: '', // Write-only
          kpay_username: '', // Write-only
          kpay_password: '', // Write-only
          kpay_retailer_id: '', // Write-only
          kpay_webhook_secret: '', // Write-only
          kpay_default_provider: (settings as unknown as Record<string, unknown>).kpay_default_provider as string || 'auto',
        });
        setTiers(settings.pricing_tiers);
        setCurrencies(s.currencies);
        setProviders(p.providers);
        setAgents(a.agents);
      })
      // Load K-PAY settings
      .then(async () => {
        try {
          const kpay = await api.get<{ hasApiKey: boolean; hasUsername: boolean; hasPassword: boolean; hasRetailerId: boolean; hasWebhookSecret: boolean }>('/api/admin/payments/kpay-settings');
          setKpaySettings(kpay);
        } catch {
          // K-PAY not configured yet
        }
      })
      .finally(() => setLoading(false));
  }, []);

  const selectedCurrency = currencies.find((c) => c.code === form.currency) ?? null;

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  const testMail = async () => {
    setTestingMail(true);
    try {
      await api.post('/api/admin/settings/test-email');
      push('success', t('admin.settings.mailTestSent'));
    } catch (err) {
      push('error', (err as Error).message);
    } finally {
      setTestingMail(false);
    }
  };

  const save = async () => {
    setSaving(true);
    try {
      await api.patch('/api/admin/settings', {
        site_name: form.site_name,
        site_tagline: form.site_tagline,
        currency: form.currency,
        registration_bonus_credits: Number(form.registration_bonus_credits) || 0,
        min_credits_for_generation: Number(form.min_credits_for_generation) || 0,
        rework_refusal_block_threshold: Number(form.rework_refusal_block_threshold) || 0,
        rework_refusal_grace_refusals: Number(form.rework_refusal_grace_refusals) || 0,
        rework_refusal_grace_days: Number(form.rework_refusal_grace_days) || 0,
        rework_refusal_grace_alert_days: Number(form.rework_refusal_grace_alert_days) || 0,
        conformity_autofix: form.conformity_autofix,
        acceptance_reminder_days: Number(form.acceptance_reminder_days) || 0,
        mail_enabled: form.mail_enabled,
        smtp_host: form.smtp_host,
        smtp_port: Number(form.smtp_port) || 587,
        smtp_user: form.smtp_user,
        smtp_pass: form.smtp_pass,
        smtp_from: form.smtp_from,
        default_provider_id: form.default_provider_id ? Number(form.default_provider_id) : null,
        default_writer_agent_id: form.default_writer_agent_id ? Number(form.default_writer_agent_id) : null,
        default_reviewer_agent_id: form.default_reviewer_agent_id ? Number(form.default_reviewer_agent_id) : null,
        pricing_tiers: tiers,
        // K-PAY settings
        payment_mode: form.payment_mode,
        kpay_enabled: form.kpay_enabled,
        kpay_api_key: form.kpay_api_key || undefined, // Don't send empty
        kpay_username: form.kpay_username || undefined,
        kpay_password: form.kpay_password || undefined,
        kpay_retailer_id: form.kpay_retailer_id || undefined,
        kpay_webhook_secret: form.kpay_webhook_secret || undefined,
        kpay_default_provider: form.kpay_default_provider,
      });
      push('success', t('admin.settings.saved'));
      refreshUser();
    } catch (err) {
      push('error', (err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return <div className="grid place-items-center py-24"><Loader2 className="animate-spin text-forest-700" /></div>;
  }

  return (
    <div className="max-w-3xl">
      <h1 className="font-display text-3xl font-semibold text-forest-900">{t('admin.settings.title')}</h1>
      <p className="mt-1 text-sm text-ink/50">{t('admin.settings.subtitle')}</p>

      <div className="mt-7 space-y-6">
        <section className="card p-6">
          <h2 className="font-display text-lg font-semibold text-forest-900">{t('admin.settings.siteIdentity')}</h2>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <div>
              <label className="label">{t('admin.settings.siteName')}</label>
              <input className="input" value={form.site_name} onChange={set('site_name')} />
            </div>
            <div>
              <label className="label">{t('admin.settings.displayCurrency')}</label>
              <select className="input" value={form.currency} onChange={set('currency')}>
                {currencies.filter((c) => c.is_active).map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.name} — {c.symbol}
                  </option>
                ))}
              </select>
              {selectedCurrency && (
                <p className="mt-1.5 text-xs text-ink/45">
                  {t('admin.settings.currencyPreview', { preview: formatMoney(1000, selectedCurrency), code: selectedCurrency.code })}
                </p>
              )}
              <p className="mt-1 text-xs text-ink/40">{t('admin.settings.currencyManageHint')}</p>
            </div>
          </div>
          <div className="mt-4">
            <label className="label">{t('admin.settings.siteTagline')}</label>
            <textarea className="input" rows={2} value={form.site_tagline} onChange={set('site_tagline')} />
          </div>
        </section>

        <section className="card p-6">
          <h2 className="font-display text-lg font-semibold text-forest-900">{t('admin.settings.creditsEconomy')}</h2>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <div>
              <label className="label flex items-center gap-1.5"><Coins size={14} className="text-gold-600" /> {t('admin.settings.signupBonus')}</label>
              <input className="input" type="number" value={form.registration_bonus_credits} onChange={set('registration_bonus_credits')} />
            </div>
            <div>
              <label className="label">{t('admin.settings.minCredits')}</label>
              <input className="input" type="number" value={form.min_credits_for_generation} onChange={set('min_credits_for_generation')} />
            </div>
          </div>

          <div className="mt-6">
            <p className="label">{t('admin.settings.tiersTitle')}</p>
            <div className="space-y-2.5">
              {tiers.map((tier, i) => (
                <div key={i} className="flex items-center gap-3">
                  <span className="text-xs font-medium text-ink/50">{t('admin.settings.tierFrom', { count: tier.min_credits })}</span>
                  <input
                    className="input w-28"
                    type="number"
                    step="0.001"
                    value={tier.unit_price}
                    onChange={(e) => setTiers((prev) => prev.map((x, j) => (j === i ? { ...x, unit_price: Number(e.target.value) || 0 } : x)))}
                  />
                  <span className="text-xs text-ink/45">{selectedCurrency ? t('admin.settings.tierPerCredit', { symbol: selectedCurrency.symbol }) : t('admin.settings.tierFallback')}</span>
                  <button
                    className="ml-auto text-xs font-semibold text-red-500 hover:underline"
                    onClick={() => setTiers((prev) => prev.filter((_, j) => j !== i))}
                  >
                    {t('admin.settings.removeTier')}
                  </button>
                </div>
              ))}
            </div>
            <button
              className="mt-3 text-sm font-semibold text-clay-600 hover:underline"
              onClick={() => setTiers((prev) => [...prev, { min_credits: prev.length ? Math.max(...prev.map((x) => x.min_credits)) + 100 : 100, unit_price: 0.1 }])}
            >
              {t('admin.settings.addTier')}
            </button>
          </div>
        </section>

        <section className="card p-6">
          <h2 className="font-display text-lg font-semibold text-forest-900">{t('admin.settings.moderation')}</h2>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <div>
              <label className="label flex items-center gap-1.5"><ShieldAlert size={14} /> {t('admin.settings.refusalThreshold')}</label>
              <input
                className="input"
                type="number"
                min={0}
                value={form.rework_refusal_block_threshold}
                onChange={set('rework_refusal_block_threshold')}
              />
              <p className="mt-1.5 text-xs text-ink/45">{t('admin.settings.refusalThresholdHint')}</p>
            </div>
            <div>
              <label className="label flex items-center gap-1.5"><ShieldAlert size={14} /> {t('admin.settings.graceRefusals')}</label>
              <input
                className="input"
                type="number"
                min={0}
                value={form.rework_refusal_grace_refusals}
                onChange={set('rework_refusal_grace_refusals')}
              />
              <p className="mt-1.5 text-xs text-ink/45">{t('admin.settings.graceRefusalsHint')}</p>
            </div>
            <div>
              <label className="label flex items-center gap-1.5"><ShieldAlert size={14} /> {t('admin.settings.graceDays')}</label>
              <input
                className="input"
                type="number"
                min={0}
                value={form.rework_refusal_grace_days}
                onChange={set('rework_refusal_grace_days')}
              />
              <p className="mt-1.5 text-xs text-ink/45">{t('admin.settings.graceDaysHint')}</p>
            </div>
            <div>
              <label className="label flex items-center gap-1.5"><ShieldAlert size={14} /> {t('admin.settings.graceAlertDays')}</label>
              <input
                className="input"
                type="number"
                min={0}
                value={form.rework_refusal_grace_alert_days}
                onChange={set('rework_refusal_grace_alert_days')}
              />
              <p className="mt-1.5 text-xs text-ink/45">{t('admin.settings.graceAlertDaysHint')}</p>
            </div>
          </div>
        </section>

        <section className="card p-6">
          <h2 className="font-display text-lg font-semibold text-forest-900">{t('admin.settings.conformitySection')}</h2>
          <label className="mt-4 flex items-center gap-2.5 text-sm font-medium text-ink">
            <input
              type="checkbox"
              checked={form.conformity_autofix}
              onChange={(e) => setForm((f) => ({ ...f, conformity_autofix: e.target.checked }))}
              className="h-4 w-4 rounded border-ink/20 accent-forest-700"
            />
            {t('admin.settings.conformityAutofix')}
          </label>
          <p className="mt-1.5 text-xs text-ink/45">{t('admin.settings.conformityAutofixHint')}</p>
        </section>

        <section className="card p-6">
          <h2 className="font-display text-lg font-semibold text-forest-900">{t('admin.settings.acceptanceReminderSection')}</h2>
          <div className="mt-4 max-w-sm">
            <label className="label flex items-center gap-1.5"><MailCheck size={14} /> {t('admin.settings.acceptanceReminderDays')}</label>
            <input
              className="input"
              type="number"
              min={0}
              max={3650}
              value={form.acceptance_reminder_days}
              onChange={set('acceptance_reminder_days')}
            />
            <p className="mt-1.5 text-xs text-ink/45">{t('admin.settings.acceptanceReminderDaysHint')}</p>
          </div>
        </section>

        <section className="card p-6">
          <h2 className="font-display text-lg font-semibold text-forest-900">{t('admin.settings.emailSection')}</h2>
          <label className="mt-4 flex items-center gap-2.5 text-sm font-medium text-ink">
            <input
              type="checkbox"
              checked={form.mail_enabled}
              onChange={(e) => setForm((f) => ({ ...f, mail_enabled: e.target.checked }))}
              className="h-4 w-4 rounded border-ink/20 accent-forest-700"
            />
            {t('admin.settings.mailEnabled')}
          </label>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <div>
              <label className="label flex items-center gap-1.5"><Mail size={14} /> {t('admin.settings.smtpHost')}</label>
              <input className="input" placeholder="smtp.example.com" value={form.smtp_host} onChange={set('smtp_host')} />
            </div>
            <div>
              <label className="label">{t('admin.settings.smtpPort')}</label>
              <input className="input" type="number" value={form.smtp_port} onChange={set('smtp_port')} />
            </div>
            <div>
              <label className="label">{t('admin.settings.smtpUser')}</label>
              <input className="input" autoComplete="off" value={form.smtp_user} onChange={set('smtp_user')} />
            </div>
            <div>
              <label className="label">{t('admin.settings.smtpPass')}</label>
              <input className="input" type="password" autoComplete="new-password" placeholder={t('admin.settings.smtpPassKeep')} value={form.smtp_pass} onChange={set('smtp_pass')} />
            </div>
            <div className="sm:col-span-2">
              <label className="label">{t('admin.settings.smtpFrom')}</label>
              <input className="input" placeholder="no-reply@exemple.com" value={form.smtp_from} onChange={set('smtp_from')} />
            </div>
          </div>
          <p className="mt-3 text-xs text-ink/45">{t('admin.settings.emailHint')}</p>
          <div className="mt-4 flex justify-end">
            <Button variant="soft" size="sm" loading={testingMail} onClick={testMail} disabled={!form.mail_enabled}>
              <Mail size={14} /> {t('admin.settings.mailTest')}
            </Button>
          </div>
        </section>

        <section className="card p-6">
          <h2 className="font-display text-lg font-semibold text-forest-900 flex items-center gap-2">
            <CreditCard size={20} className="text-forest-600" />
            Paiement (K-PAY)
          </h2>
          <p className="mt-1 text-sm text-ink/50">Configuration du provider de paiement Mobile Money.</p>
          
          <div className="mt-4 space-y-4">
            {/* Enable/Disable */}
            <label className="flex items-center gap-2.5 text-sm font-medium text-ink">
              <input
                type="checkbox"
                checked={form.kpay_enabled}
                onChange={(e) => setForm((f) => ({ ...f, kpay_enabled: e.target.checked }))}
                className="h-4 w-4 rounded border-ink/20 accent-forest-700"
              />
              Activer le paiement K-PAY
            </label>

            {/* Mode */}
            <div className="max-w-sm">
              <label className="label flex items-center gap-1.5"><Smartphone size={14} /> Mode</label>
              <select
                className="input"
                value={form.payment_mode}
                onChange={(e) => setForm((f) => ({ ...f, payment_mode: e.target.value as 'sandbox' | 'live' }))}
              >
                <option value="sandbox">Sandbox (simulation)</option>
                <option value="live">Live (paiement réel)</option>
              </select>
              <p className="mt-1.5 text-xs text-ink/45">
                {form.payment_mode === 'sandbox' ? 'Mode test : aucun vrai paiement.' : 'Mode production : paiements réels via K-PAY.'}
              </p>
            </div>

            {/* API Credentials */}
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="label">Clé API K-PAY</label>
                <input
                  className="input"
                  type="password"
                  autoComplete="off"
                  placeholder={kpaySettings?.hasApiKey ? '••••••••' : 'kp_live_...'}
                  value={form.kpay_api_key}
                  onChange={(e) => setForm((f) => ({ ...f, kpay_api_key: e.target.value }))}
                />
                {kpaySettings?.hasApiKey && !form.kpay_api_key && (
                  <p className="mt-1 text-xs text-green-600">✓ Configuré</p>
                )}
              </div>
              <div>
                <label className="label">Identifiant K-PAY</label>
                <input
                  className="input"
                  type="password"
                  autoComplete="off"
                  placeholder={kpaySettings?.hasUsername ? '••••••••' : 'Votre identifiant'}
                  value={form.kpay_username}
                  onChange={(e) => setForm((f) => ({ ...f, kpay_username: e.target.value }))}
                />
              </div>
              <div>
                <label className="label">Mot de passe K-PAY</label>
                <input
                  className="input"
                  type="password"
                  autoComplete="new-password"
                  placeholder={kpaySettings?.hasPassword ? '••••••••' : 'Votre mot de passe'}
                  value={form.kpay_password}
                  onChange={(e) => setForm((f) => ({ ...f, kpay_password: e.target.value }))}
                />
              </div>
              <div>
                <label className="label">ID Revendeur (Retailer ID)</label>
                <input
                  className="input"
                  autoComplete="off"
                  placeholder={kpaySettings?.hasRetailerId ? '••••••••' : 'Votre retailer ID'}
                  value={form.kpay_retailer_id}
                  onChange={(e) => setForm((f) => ({ ...f, kpay_retailer_id: e.target.value }))}
                />
              </div>
            </div>

            {/* Webhook Secret */}
            <div className="max-w-sm">
              <label className="label">Secret Webhook (optionnel)</label>
              <input
                className="input"
                type="password"
                autoComplete="new-password"
                placeholder={kpaySettings?.hasWebhookSecret ? '••••••••' : 'Pour vérifier les webhooks'}
                value={form.kpay_webhook_secret}
                onChange={(e) => setForm((f) => ({ ...f, kpay_webhook_secret: e.target.value }))}
              />
              <p className="mt-1 text-xs text-ink/45">
                Utilisé pour vérifier la signature HMAC-SHA256 des webhooks K-PAY.
              </p>
            </div>

            {/* Default Provider */}
            <div className="max-w-sm">
              <label className="label">Provider par défaut</label>
              <select
                className="input"
                value={form.kpay_default_provider}
                onChange={(e) => setForm((f) => ({ ...f, kpay_default_provider: e.target.value }))}
              >
                <option value="auto">Automatique (selon pays)</option>
                <option value="orange_cmr">Orange Money (Cameroun)</option>
                <option value="mtn_cmr">MTN MoMo (Cameroun)</option>
                <option value="orange_civ">Orange Money (Côte d'Ivoire)</option>
                <option value="mtn_civ">MTN MoMo (Côte d'Ivoire)</option>
                <option value="orange_sen">Orange Money (Sénégal)</option>
                <option value="airtel_ke">Airtel (Kenya)</option>
                <option value="mtn_rwa">MTN MoMo (Rwanda)</option>
                <option value="mtn_uga">MTN MoMo (Ouganda)</option>
              </select>
            </div>
          </div>

          <p className="mt-4 text-xs text-ink/45">
            Documentation : <a href="https://developers.kpay.africa" target="_blank" rel="noopener noreferrer" className="text-forest-600 hover:underline">developers.kpay.africa</a>
          </p>
        </section>

        <section className="card p-6">
          <h2 className="font-display text-lg font-semibold text-forest-900">{t('admin.settings.defaultAi')}</h2>
          <div className="mt-4 grid gap-4 sm:grid-cols-3">
            <div>
              <label className="label flex items-center gap-1.5"><Cable size={14} /> {t('admin.settings.defaultProvider')}</label>
              <select className="input" value={form.default_provider_id} onChange={set('default_provider_id')}>
                <option value="">{t('common.none')}</option>
                {providers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </div>
            <div>
              <label className="label flex items-center gap-1.5"><Bot size={14} /> {t('admin.settings.defaultWriter')}</label>
              <select className="input" value={form.default_writer_agent_id} onChange={set('default_writer_agent_id')}>
                <option value="">{t('common.none')}</option>
                {agents.filter((a) => a.role === 'writer').map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </div>
            <div>
              <label className="label flex items-center gap-1.5"><Bot size={14} /> {t('admin.settings.defaultReviewer')}</label>
              <select className="input" value={form.default_reviewer_agent_id} onChange={set('default_reviewer_agent_id')}>
                <option value="">{t('common.none')}</option>
                {agents.filter((a) => a.role === 'reviewer').map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </div>
          </div>
        </section>

        <div className="flex justify-end">
          <Button onClick={save} loading={saving}>
            <Save size={16} />
            {t('admin.settings.saveSettings')}
          </Button>
        </div>
      </div>
    </div>
  );
}
