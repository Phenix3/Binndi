import { useState } from 'react';
import { X, Loader2, Smartphone, CreditCard } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api';
import { formatMoney } from '../../lib/money';
import type { CreditPackage, Currency, PaymentInitiateResponse } from '../../lib/types';
import PaymentWaiting from './PaymentWaiting';

interface PaymentModalProps {
  pkg: CreditPackage;
  currencyInfo: Currency | null;
  onClose: () => void;
  onSuccess: () => void;
}

// Provider mapping by country
const PROVIDERS_BY_COUNTRY: Record<string, { label: string; value: string }[]> = {
  CM: [
    { label: 'Orange Money', value: 'orange_cmr' },
    { label: 'MTN MoMo', value: 'mtn_cmr' },
  ],
  CI: [
    { label: 'Orange Money', value: 'orange_civ' },
    { label: 'MTN MoMo', value: 'mtn_civ' },
  ],
  SN: [
    { label: 'Orange Money', value: 'orange_sen' },
    { label: 'Free Money', value: 'free_sen' },
  ],
  KE: [
    { label: 'M-Pesa (Airtel)', value: 'airtel_ke' },
  ],
  RW: [
    { label: 'Airtel Money', value: 'airtel_rwa' },
    { label: 'MTN MoMo', value: 'mtn_rwa' },
  ],
  UG: [
    { label: 'Airtel Money', value: 'airtel_uga' },
    { label: 'MTN MoMo', value: 'mtn_uga' },
  ],
  BJ: [
    { label: 'MTN MoMo', value: 'mtn_ben' },
    { label: 'Moov Money', value: 'moov_ben' },
  ],
  CD: [
    { label: 'Vodacom M-Pesa', value: 'vodacom_cdf' },
    { label: 'Airtel Money', value: 'airtel_cdf' },
    { label: 'Orange Money', value: 'orange_cdf' },
  ],
  GA: [
    { label: 'Airtel Money', value: 'airtel_gab' },
  ],
  CG: [
    { label: 'Airtel Money', value: 'airtel_cog' },
    { label: 'MTN MoMo', value: 'mtn_cog' },
  ],
  SL: [
    { label: 'Orange Money', value: 'orange_sle' },
  ],
  ZM: [
    { label: 'Airtel Money', value: 'airtel_zmb' },
    { label: 'MTN MoMo', value: 'mtn_zmb' },
    { label: 'Zamtel', value: 'zamtel_zmb' },
  ],
};

// Default providers when country is unknown
const DEFAULT_PROVIDERS = [
  { label: 'Mobile Money', value: 'momo' },
  { label: 'Carte bancaire', value: 'cc' },
];

// Country code to name mapping
const COUNTRY_NAMES: Record<string, string> = {
  CM: 'Cameroun',
  CI: "Côte d'Ivoire",
  SN: 'Sénégal',
  KE: 'Kenya',
  RW: 'Rwanda',
  UG: 'Ouganda',
  BJ: 'Bénin',
  CD: 'Congo DR',
  GA: 'Gabon',
  CG: 'Congo',
  SL: 'Sierra Leone',
  ZM: 'Zambie',
};

export default function PaymentModal({ pkg, currencyInfo, onClose, onSuccess }: PaymentModalProps) {
  const { t } = useTranslation();
  const [phoneNumber, setPhoneNumber] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [selectedProvider, setSelectedProvider] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [paymentResult, setPaymentResult] = useState<PaymentInitiateResponse | null>(null);

  // Detect country from phone number
  const detectCountry = (phone: string): string | null => {
    const cleaned = phone.replace(/\s/g, '');
    if (cleaned.startsWith('+237')) return 'CM';
    if (cleaned.startsWith('+225')) return 'CI';
    if (cleaned.startsWith('+221')) return 'SN';
    if (cleaned.startsWith('+254')) return 'KE';
    if (cleaned.startsWith('+250')) return 'RW';
    if (cleaned.startsWith('+256')) return 'UG';
    if (cleaned.startsWith('+229')) return 'BJ';
    if (cleaned.startsWith('+243')) return 'CD';
    if (cleaned.startsWith('+241')) return 'GA';
    if (cleaned.startsWith('+242')) return 'CG';
    if (cleaned.startsWith('+232')) return 'SL';
    if (cleaned.startsWith('+260')) return 'ZM';
    return null;
  };

  const country = detectCountry(phoneNumber);
  const providers = country ? (PROVIDERS_BY_COUNTRY[country] || DEFAULT_PROVIDERS) : DEFAULT_PROVIDERS;

  const handlePhoneChange = (value: string) => {
    setPhoneNumber(value);
    // Auto-select first provider when country is detected
    const detected = detectCountry(value);
    if (detected && !selectedProvider) {
      const countryProviders = PROVIDERS_BY_COUNTRY[detected];
      if (countryProviders && countryProviders.length > 0) {
        setSelectedProvider(countryProviders[0].value);
      }
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);

    try {
      const result = await api.post<PaymentInitiateResponse>('/api/payments/initiate', {
        package_id: pkg.id,
        phone_number: phoneNumber,
        customer_name: customerName || undefined,
      });

      setPaymentResult(result);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  // If payment initiated, show waiting screen
  if (paymentResult) {
    return (
      <PaymentWaiting
        payment={paymentResult}
        packageName={pkg.name}
        onSuccess={onSuccess}
        onRetry={() => setPaymentResult(null)}
        onCancel={onClose}
      />
    );
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="relative w-full max-w-md rounded-2xl bg-white p-6 shadow-xl">
        {/* Close button */}
        <button
          onClick={onClose}
          className="absolute right-4 top-4 text-ink/40 hover:text-ink/70"
        >
          <X size={20} />
        </button>

        {/* Header */}
        <div className="mb-6">
          <h2 className="font-display text-xl font-semibold text-forest-900">
            {t('payment.title')}
          </h2>
          <p className="mt-1 text-sm text-ink/50">
            {t('payment.subtitle')}
          </p>
        </div>

        {/* Package summary */}
        <div className="mb-6 rounded-xl bg-forest-50 p-4">
          <div className="flex items-center justify-between">
            <div>
              <p className="font-medium text-forest-900">{pkg.name}</p>
              <p className="text-sm text-ink/50">{pkg.credits} {t('common.credits')}</p>
            </div>
            <p className="font-display text-xl font-bold text-forest-900">
              {formatMoney(pkg.price, currencyInfo)}
            </p>
          </div>
        </div>

        {/* Form */}
        <form onSubmit={handleSubmit} className="space-y-4">
          {/* Phone number */}
          <div>
            <label className="block text-sm font-medium text-forest-800">
              {t('payment.phoneNumber')}
            </label>
            <div className="mt-1 relative">
              <Smartphone size={18} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink/30" />
              <input
                type="tel"
                value={phoneNumber}
                onChange={(e) => handlePhoneChange(e.target.value)}
                placeholder="+237 6XX XXX XXX"
                required
                className="w-full rounded-lg border border-clay-200 py-2.5 pl-10 pr-4 text-sm focus:border-forest-500 focus:outline-none focus:ring-1 focus:ring-forest-500"
              />
            </div>
            {country && (
              <p className="mt-1 text-xs text-forest-600">
                {t('payment.detectedCountry')}: {COUNTRY_NAMES[country] || country}
              </p>
            )}
          </div>

          {/* Customer name (optional) */}
          <div>
            <label className="block text-sm font-medium text-forest-800">
              {t('payment.customerName')} ({t('common.optional')})
            </label>
            <input
              type="text"
              value={customerName}
              onChange={(e) => setCustomerName(e.target.value)}
              placeholder={t('payment.customerNamePlaceholder')}
              className="mt-1 w-full rounded-lg border border-clay-200 px-4 py-2.5 text-sm focus:border-forest-500 focus:outline-none focus:ring-1 focus:ring-forest-500"
            />
          </div>

          {/* Payment method */}
          <div>
            <label className="block text-sm font-medium text-forest-800">
              {t('payment.paymentMethod')}
            </label>
            <div className="mt-2 space-y-2">
              {providers.map((provider) => (
                <label
                  key={provider.value}
                  className={`flex cursor-pointer items-center gap-3 rounded-lg border p-3 transition-colors ${
                    selectedProvider === provider.value
                      ? 'border-forest-500 bg-forest-50'
                      : 'border-clay-200 hover:border-clay-300'
                  }`}
                >
                  <input
                    type="radio"
                    name="provider"
                    value={provider.value}
                    checked={selectedProvider === provider.value}
                    onChange={(e) => setSelectedProvider(e.target.value)}
                    className="text-forest-600 focus:ring-forest-500"
                  />
                  <CreditCard size={18} className="text-ink/40" />
                  <span className="text-sm font-medium text-forest-800">{provider.label}</span>
                </label>
              ))}
            </div>
          </div>

          {/* Error message */}
          {error && (
            <div className="rounded-lg bg-red-50 p-3 text-sm text-red-700">
              {error}
            </div>
          )}

          {/* Submit button */}
          <button
            type="submit"
            disabled={loading || !phoneNumber || !selectedProvider}
            className="w-full btn-accent flex items-center justify-center gap-2"
          >
            {loading ? (
              <>
                <Loader2 size={16} className="animate-spin" />
                {t('payment.processing')}
              </>
            ) : (
              t('payment.pay', { amount: formatMoney(pkg.price, currencyInfo) })
            )}
          </button>
        </form>

        {/* Footer info */}
        <p className="mt-4 text-center text-xs text-ink/40">
          {t('payment.securedBy')} <span className="font-medium">K-PAY</span>
        </p>
      </div>
    </div>
  );
}
