import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Coins, Loader2, Check, Zap, ArrowRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { api } from '../lib/api';
import { useAuth } from '../lib/store';
import { useToast } from '../components/ui/Toast';
import { formatMoney } from '../lib/money';
import { trDb, trDbBadge, trDbDesc } from '../lib/trDb';
import PaymentModal from '../components/payment/PaymentModal';
import type { CreditPackage, Currency } from '../lib/types';

export default function Pricing() {
  const { t } = useTranslation();
  const { user, refreshUser } = useAuth();
  const { push } = useToast();
  const [packages, setPackages] = useState<CreditPackage[] | null>(null);
  const [tiers, setTiers] = useState<{ min_credits: number; unit_price: number }[]>([]);
  const [currencyInfo, setCurrencyInfo] = useState<Currency | null>(null);
  const [buyingId, setBuyingId] = useState<number | null>(null);
  const [selectedPackage, setSelectedPackage] = useState<CreditPackage | null>(null);

  useEffect(() => {
    api.get<{ packages: CreditPackage[]; currency: string; currency_info: Currency | null; pricing_tiers: { min_credits: number; unit_price: number }[] }>('/api/pricing')
      .then((d) => {
        setPackages(d.packages);
        setTiers(d.pricing_tiers);
        setCurrencyInfo(d.currency_info);
      })
      .catch(() => setPackages([]));
  }, []);

  const buy = async (pkg: CreditPackage) => {
    if (!user) return;
    setBuyingId(pkg.id);
    try {
      const res = await api.post<{ message: string; reference: string; credits_added: number; use_payments?: boolean }>('/api/credits/purchase', { package_id: pkg.id });
      push('success', `${res.message} (réf. ${res.reference})`);
      await refreshUser();
    } catch (err) {
      const error = err as Error & { response?: { data?: { use_payments?: boolean } } };
      // If live mode, show payment modal
      if (error.response?.data?.use_payments) {
        setSelectedPackage(pkg);
      } else {
        push('error', error.message);
      }
    } finally {
      setBuyingId(null);
    }
  };

  const handlePaymentSuccess = async () => {
    setSelectedPackage(null);
    push('success', 'Paiement réussi ! Vos crédits ont été ajoutés.');
    await refreshUser();
  };

  return (
    <div className="container-app py-14">
      <div className="mx-auto max-w-2xl text-center">
        <p className="text-sm font-bold uppercase tracking-[0.2em] text-clay-500">{t('pricing.eyebrow')}</p>
        <h1 className="mt-3 font-display text-4xl font-semibold text-forest-900">{t('pricing.title')}</h1>
        <p className="mt-4 text-ink/55">
          {t('pricing.subtitle')}
        </p>
      </div>

      {user && (
        <div className="mx-auto mt-8 flex max-w-md items-center justify-center gap-2 rounded-2xl border border-gold-500/40 bg-gold-400/10 px-6 py-4">
          <Coins size={22} className="text-gold-600" />
          <p className="text-sm font-semibold text-forest-900">
            {t('pricing.yourBalance')} <span className="font-display text-xl">{Math.floor(user.credits)} {t('common.credits')}</span>
          </p>
        </div>
      )}

      <div className="mt-12 grid gap-5 md:grid-cols-2 lg:grid-cols-4">
        {packages === null ? (
          <div className="col-span-full flex justify-center py-10"><Loader2 className="animate-spin text-forest-700" /></div>
        ) : (
          packages.map((p) => (
            <div key={p.id} className={`card relative flex flex-col p-6 ${p.badge ? 'border-clay-500/40 shadow-lift' : ''}`}>
              {p.badge && (
                <span className="absolute -top-2.5 right-5 rounded-full bg-clay-500 px-3 py-1 text-[10px] font-bold uppercase tracking-wide text-white">
                  {trDbBadge(p.badge)}
                </span>
              )}
              <div className="flex items-center gap-2 text-forest-800">
                <Coins size={18} className="text-gold-600" />
                <h3 className="font-display text-lg font-semibold">{trDb(p.name)}</h3>
              </div>
              <p className="mt-2 font-display text-4xl font-bold text-forest-900">
                {p.credits}
                <span className="ml-1 text-base font-medium text-ink/45">{t('common.credits')}</span>
              </p>
              <div className="mt-3 text-sm text-ink/45">{formatMoney(p.price, currencyInfo)}</div>
              <p className="mt-3 flex-1 text-sm leading-relaxed text-ink/55">{trDbDesc(p.name)}</p>
              <ul className="mt-4 space-y-1.5 text-sm text-ink/70">
                <li className="flex items-center gap-2"><Check size={14} className="text-forest-600" /> {t('pricing.validForever')}</li>
                <li className="flex items-center gap-2"><Check size={14} className="text-forest-600" /> {t('pricing.noSubscription')}</li>
              </ul>
              <button
                onClick={() => buy(p)}
                disabled={!user || buyingId === p.id}
                className={`mt-6 w-full ${p.badge ? 'btn-accent' : 'btn-ghost'}`}
              >
                {buyingId === p.id ? <><Loader2 size={16} className="animate-spin" /> {t('pricing.processing')}</> : user ? t('pricing.buy', { price: formatMoney(p.price, currencyInfo) }) : t('pricing.loginToBuy')}
              </button>
            </div>
          ))
        )}
      </div>

      {tiers.length > 0 && (
        <div className="mx-auto mt-14 max-w-3xl">
          <h2 className="text-center font-display text-xl font-semibold text-forest-900">{t('pricing.tiersTitle')}</h2>
          <div className="mt-5 grid gap-3 sm:grid-cols-3">
            {tiers.map((tier) => (
              <div key={tier.min_credits} className="card p-5 text-center">
                <p className="text-sm text-ink/50">{tier.min_credits === 0 ? t('pricing.fromZeroCredits') : t('pricing.fromCredits', { count: tier.min_credits })}</p>
                <p className="mt-1 font-display text-2xl font-bold text-forest-900">{formatMoney(tier.unit_price, currencyInfo)}</p>
                <p className="text-xs text-ink/45">{t('common.perCredit')}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="mx-auto mt-16 max-w-xl rounded-2xl bg-forest-900 p-8 text-center text-sand-50">
        <Zap className="mx-auto text-gold-400" size={26} />
        <h2 className="mt-3 font-display text-2xl font-semibold">{t('pricing.ctaTitle')}</h2>
        <p className="mt-2 text-sm text-sand-200/70">
          {user ? t('pricing.ctaSubtitleLogged') : t('pricing.ctaSubtitleAnon')}
        </p>
        <Link to={user ? '/documents/new' : '/register'} className="btn-accent mt-5">
          {user ? t('pricing.ctaNewDoc') : t('pricing.ctaCreateAccount')}
          <ArrowRight size={16} />
        </Link>
      </div>

      {/* Payment Modal */}
      {selectedPackage && (
        <PaymentModal
          pkg={selectedPackage}
          currencyInfo={currencyInfo}
          onClose={() => setSelectedPackage(null)}
          onSuccess={handlePaymentSuccess}
        />
      )}
    </div>
  );
}
