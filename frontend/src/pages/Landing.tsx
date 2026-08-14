import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  Sparkles,
  ArrowRight,
  FileText,
  Globe2,
  Bot,
  Coins,
  ShieldCheck,
  PenLine,
  Wand2,
  ChevronRight,
  MapPin,
  Loader2,
} from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../lib/store';
import { formatMoney } from '../lib/money';
import { trDb, trDbCat, trDbDesc, trDbBadge } from '../lib/trDb';
import type { CreditPackage, DocumentType, Region } from '../lib/types';

function useCatalog() {
  const [docTypes, setDocTypes] = useState<DocumentType[] | null>(null);
  const [regions, setRegions] = useState<Region[] | null>(null);
  const [packages, setPackages] = useState<CreditPackage[] | null>(null);

  useEffect(() => {
    api.get<{ document_types: DocumentType[] }>('/api/document-types').then((d) => setDocTypes(d.document_types)).catch(() => setDocTypes([]));
    api.get<{ regions: Region[] }>('/api/regions').then((d) => setRegions(d.regions)).catch(() => setRegions([]));
    api.get<{ packages: CreditPackage[] }>('/api/packages').then((d) => setPackages(d.packages)).catch(() => setPackages([]));
  }, []);

  return { docTypes, regions, packages };
}

function Hero() {
  const { user, publicConfig } = useAuth();
  const { t } = useTranslation();
  return (
    <section className="relative overflow-hidden bg-forest-950 bg-adinkra-fade">
      <div className="absolute inset-0 bg-hero-pattern [background-size:22px_22px]" />
      <div className="container-app relative grid items-center gap-12 py-20 lg:grid-cols-[1.1fr_0.9fr] lg:py-28">
        <div className="animate-fade-up">
          <div className="mb-5 inline-flex items-center gap-2 rounded-full border border-sand-200/15 bg-white/5 px-4 py-1.5 text-xs font-semibold text-sand-100">
            <Sparkles size={13} className="text-gold-400" />
            {t('landing.hero.badge')}
          </div>
          <h1 className="font-display text-4xl font-semibold leading-[1.08] tracking-tight text-sand-50 sm:text-5xl lg:text-[3.6rem]">
            {t('landing.hero.title1')}{' '}
            <span className="text-gold-400">{t('landing.hero.titleHighlight')}</span> {t('landing.hero.title2')}
          </h1>
          <p className="mt-6 max-w-xl text-lg leading-relaxed text-sand-200/70">
            {t('landing.hero.subtitle')}
          </p>
          <div className="mt-9 flex flex-wrap items-center gap-4">
            {user ? (
              <Link to="/documents/new" className="btn-accent px-7 py-3.5 text-base">
                {t('landing.hero.ctaCreate')}
                <ArrowRight size={18} />
              </Link>
            ) : (
              <>
                <Link to="/register" className="btn-accent px-7 py-3.5 text-base">
                  {t('landing.hero.ctaStart')}
                  <ArrowRight size={18} />
                </Link>
                <Link to="/pricing" className="text-sm font-semibold text-sand-200/70 underline-offset-4 hover:text-sand-50 hover:underline">
                  {t('landing.hero.ctaPricing')}
                </Link>
              </>
            )}
          </div>
          <div className="mt-10 flex flex-wrap gap-x-8 gap-y-3 text-sm text-sand-200/60">
            <span className="flex items-center gap-2"><ShieldCheck size={16} className="text-forest-300" /> {t('landing.hero.trustProtected')}</span>
            <span className="flex items-center gap-2"><Globe2 size={16} className="text-forest-300" /> {t('landing.hero.trustCountries')}</span>
            <span className="flex items-center gap-2"><Bot size={16} className="text-forest-300" /> {t('landing.hero.trustAgents')}</span>
          </div>
          {publicConfig && publicConfig.registration_bonus_credits > 0 && (
            <p className="mt-5 inline-block rounded-full bg-gold-400/15 px-4 py-1.5 text-xs font-semibold text-gold-400">
              {t('landing.hero.bonus', { count: publicConfig.registration_bonus_credits })}
            </p>
          )}
        </div>

        <div className="relative mx-auto w-full max-w-md animate-fade-up lg:max-w-none">
          <div className="relative mx-auto aspect-[3/4.1] w-full max-w-[340px] rotate-2 rounded-2xl border border-white/10 bg-sand-50 p-7 shadow-2xl transition-transform duration-500 hover:rotate-0">
            <div className="flex items-center justify-between border-b border-ink/10 pb-4">
              <div>
                <p className="font-display text-lg font-semibold text-forest-900">{t('landing.hero.mockName')}</p>
                <p className="text-[11px] uppercase tracking-widest text-ink/40">{t('landing.hero.mockRole')}</p>
              </div>
              <span className="grid h-9 w-9 place-items-center rounded-full bg-clay-500 font-bold text-white">AK</span>
            </div>
            <div className="mt-5 space-y-3 text-[13px] leading-relaxed text-ink">
              <p className="text-justify">
                <span className="font-semibold text-forest-800">{t('landing.hero.mockSubject')}</span> {t('landing.hero.mockSubjectText')}
              </p>
              <p className="text-justify text-ink/70">Madame, Monsieur,</p>
              <p className="text-justify text-ink/80">
                {t('landing.hero.mockBody')}
              </p>
              <div className="rounded-xl bg-sand-100 p-3 text-[12px] text-ink/60">
                {t('landing.hero.mockQuote')}
              </div>
              <p className="pt-2 font-semibold text-ink">{t('landing.hero.mockName')}</p>
            </div>
            <div className="absolute -bottom-4 -right-4 rounded-xl border border-gold-500/40 bg-white px-4 py-2.5 shadow-lift">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-ink/40">{t('landing.hero.mockGeneratedIn')}</p>
              <p className="font-display text-xl font-bold text-forest-800">{t('landing.hero.mockDuration')}</p>
            </div>
            <div className="absolute -left-5 -top-5 animate-float rounded-xl bg-clay-500 px-3.5 py-2.5 text-white shadow-lift">
              <div className="flex items-center gap-2 text-xs font-semibold">
                <Wand2 size={14} />
                {t('landing.hero.mockAi')}
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

function TrustStrip() {
  const { t } = useTranslation();
  return (
    <section className="border-b border-ink/5 bg-sand-100">
      <div className="container-app grid grid-cols-2 gap-6 py-8 text-center sm:grid-cols-4">
        {[
          { v: '40+', l: t('landing.trust.countries') },
          { v: '10+', l: t('landing.trust.docTypes') },
          { v: '3', l: t('landing.trust.agentsPerDoc') },
          { v: '100%', l: t('landing.trust.customizable') },
        ].map((s) => (
          <div key={s.l}>
            <p className="font-display text-3xl font-bold text-forest-800">{s.v}</p>
            <p className="mt-1 text-sm text-ink/50">{s.l}</p>
          </div>
        ))}
      </div>
    </section>
  );
}

function HowItWorks() {
  const { t } = useTranslation();
  const steps = [
    {
      icon: PenLine,
      title: t('landing.how.step1Title'),
      text: t('landing.how.step1Text'),
    },
    {
      icon: MapPin,
      title: t('landing.how.step2Title'),
      text: t('landing.how.step2Text'),
    },
    {
      icon: Sparkles,
      title: t('landing.how.step3Title'),
      text: t('landing.how.step3Text'),
    },
  ];
  return (
    <section className="py-20">
      <div className="container-app">
        <div className="mx-auto max-w-2xl text-center">
          <p className="text-sm font-bold uppercase tracking-[0.2em] text-clay-500">{t('landing.how.eyebrow')}</p>
          <h2 className="mt-3 font-display text-3xl font-semibold text-forest-900 sm:text-4xl">
            {t('landing.how.title')}
          </h2>
          <p className="mt-4 text-ink/55">
            {t('landing.how.subtitle')}
          </p>
        </div>
        <div className="mt-14 grid gap-6 md:grid-cols-3">
          {steps.map((s) => (
            <div key={s.title} className="card relative overflow-hidden p-7 transition-shadow hover:shadow-lift">
              <span className="grid h-12 w-12 place-items-center rounded-2xl bg-forest-100 text-forest-700">
                <s.icon size={22} />
              </span>
              <h3 className="mt-5 font-display text-lg font-semibold text-forest-900">{s.title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-ink/55">{s.text}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function DocumentShowcase({ docTypes }: { docTypes: DocumentType[] | null }) {
  const { t } = useTranslation();
  return (
    <section className="bg-forest-950 py-20">
      <div className="container-app">
        <div className="flex flex-wrap items-end justify-between gap-6">
          <div className="max-w-xl">
            <p className="text-sm font-bold uppercase tracking-[0.2em] text-gold-400">{t('landing.showcase.eyebrow')}</p>
            <h2 className="mt-3 font-display text-3xl font-semibold text-sand-50 sm:text-4xl">
              {t('landing.showcase.title')}
            </h2>
            <p className="mt-4 text-sand-200/60">
              {t('landing.showcase.subtitle')}
            </p>
          </div>
        </div>

        <div className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {docTypes === null ? (
            <div className="col-span-full flex justify-center py-10 text-sand-200/50"><Loader2 className="animate-spin" /></div>
          ) : (
            docTypes.slice(0, 9).map((d, i) => (
              <div
                key={d.id}
                className="group rounded-2xl border border-white/10 bg-white/5 p-6 backdrop-blur-sm transition-all hover:-translate-y-1 hover:border-gold-400/40 hover:bg-white/10"
                style={{ animationDelay: `${i * 40}ms` }}
              >
                <div className="flex items-start justify-between">
                  <span className="grid h-11 w-11 place-items-center rounded-xl bg-white/10 text-xl">{d.icon}</span>
                  <span className="badge border border-gold-400/30 bg-gold-400/10 text-gold-400">{d.credits_cost} {t('common.credits_short')}</span>
                </div>
                <h3 className="mt-4 font-display text-lg font-semibold text-sand-50">{trDb(d.name)}</h3>
                <p className="mt-1.5 line-clamp-2 text-sm text-sand-200/55">{trDbDesc(d.name)}</p>
                <div className="mt-4 flex flex-wrap gap-1.5">
                  <span className="badge bg-white/10 text-sand-200/70">{trDbCat(d.category)}</span>
                </div>
              </div>
            ))
          )}
        </div>
        <div className="mt-10 text-center">
          <Link to={docTypes ? '/documents/new' : '/register'} className="btn-accent">
            {t('landing.showcase.cta')}
            <ArrowRight size={16} />
          </Link>
        </div>
      </div>
    </section>
  );
}

function AgentsSection() {
  const { t } = useTranslation();
  const agents = [
    { role: t('landing.agents.agent1Role'), desc: t('landing.agents.agent1Desc'), color: 'bg-forest-700' },
    { role: t('landing.agents.agent2Role'), desc: t('landing.agents.agent2Desc'), color: 'bg-clay-500' },
    { role: t('landing.agents.agent3Role'), desc: t('landing.agents.agent3Desc'), color: 'bg-gold-500' },
  ];
  return (
    <section className="py-20">
      <div className="container-app grid items-center gap-14 lg:grid-cols-2">
        <div>
          <p className="text-sm font-bold uppercase tracking-[0.2em] text-clay-500">{t('landing.agents.eyebrow')}</p>
          <h2 className="mt-3 font-display text-3xl font-semibold text-forest-900 sm:text-4xl">
            {t('landing.agents.title')}
          </h2>
          <p className="mt-5 leading-relaxed text-ink/60">
            {t('landing.agents.subtitle')}
          </p>
          <ul className="mt-7 space-y-3">
            {[
              t('landing.agents.feature1'),
              t('landing.agents.feature2'),
              t('landing.agents.feature3'),
              t('landing.agents.feature4'),
            ].map((f) => (
              <li key={f} className="flex items-start gap-3 text-sm text-ink/70">
                <span className="mt-1.5 grid h-4 w-4 shrink-0 place-items-center rounded-full bg-forest-100 text-forest-700">
                  <ChevronRight size={12} />
                </span>
                {f}
              </li>
            ))}
          </ul>
        </div>
        <div className="relative space-y-4">
          <div className="absolute -left-6 top-1/2 hidden h-48 w-48 -translate-y-1/2 rounded-full bg-gold-400/20 blur-3xl lg:block" />
          {agents.map((a, i) => (
            <div key={a.role} className="card relative flex items-center gap-5 p-5 transition-shadow hover:shadow-lift" style={{ marginLeft: `${i * 18}px` }}>
              <span className={`grid h-12 w-12 shrink-0 place-items-center rounded-2xl ${a.color} text-white`}>
                <Bot size={22} />
              </span>
              <div>
                <h3 className="font-semibold text-forest-900">{a.role}</h3>
                <p className="text-sm text-ink/55">{a.desc}</p>
              </div>
            </div>
          ))}
          {[
            { from: 'A', to: 'B' },
            { from: 'B', to: 'C' },
          ].map((_, idx) => (
            <div key={idx} className="absolute right-8 hidden h-6 w-px bg-forest-200 lg:block" style={{ top: `${idx * 108 + 68}px` }} />
          ))}
        </div>
      </div>
    </section>
  );
}

function RegionsSection({ regions }: { regions: Region[] | null }) {
  const { t } = useTranslation();
  return (
    <section className="border-y border-ink/5 bg-sand-100 py-20">
      <div className="container-app">
        <div className="mx-auto max-w-2xl text-center">
          <p className="text-sm font-bold uppercase tracking-[0.2em] text-clay-500">{t('landing.regions.eyebrow')}</p>
          <h2 className="mt-3 font-display text-3xl font-semibold text-forest-900 sm:text-4xl">
            {t('landing.regions.title')}
          </h2>
          <p className="mt-4 text-ink/55">{t('landing.regions.subtitle')}</p>
        </div>
        <div className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {regions === null ? (
            <div className="col-span-full flex justify-center py-8"><Loader2 className="animate-spin text-forest-700" /></div>
          ) : (
            regions.map((r) => (
              <div key={r.code} className="card flex items-start gap-4 p-6 transition-shadow hover:shadow-lift">
                <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-forest-800 text-sand-50">
                  <Globe2 size={20} />
                </span>
                <div>
                  <h3 className="font-semibold text-forest-900">{trDb(r.name)}</h3>
                  <p className="mt-1 text-sm leading-relaxed text-ink/55">{r.description}</p>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </section>
  );
}

function PricingPreview({ packages }: { packages: CreditPackage[] | null }) {
  const { user, publicConfig } = useAuth();
  const { t } = useTranslation();
  const currencyInfo = publicConfig?.currency_info ?? null;
  return (
    <section className="py-20">
      <div className="container-app">
        <div className="mx-auto max-w-2xl text-center">
          <p className="text-sm font-bold uppercase tracking-[0.2em] text-clay-500">{t('landing.pricing.eyebrow')}</p>
          <h2 className="mt-3 font-display text-3xl font-semibold text-forest-900 sm:text-4xl">
            {t('landing.pricing.title')}
          </h2>
          <p className="mt-4 text-ink/55">
            {t('landing.pricing.subtitle')}
          </p>
        </div>
        <div className="mt-12 grid gap-5 md:grid-cols-2 lg:grid-cols-4">
          {packages === null ? (
            <div className="col-span-full flex justify-center py-8"><Loader2 className="animate-spin text-forest-700" /></div>
          ) : (
            packages.map((p) => (
              <div key={p.id} className={`card relative flex flex-col p-6 ${p.badge ? 'border-gold-500/50 shadow-lift' : ''}`}>
                {p.badge && (
                  <span className="absolute -top-2.5 right-5 rounded-full bg-clay-500 px-3 py-1 text-[10px] font-bold uppercase tracking-wide text-white">
                    {trDbBadge(p.badge)}
                  </span>
                )}
                <div className="flex items-center gap-2 text-forest-800">
                  <Coins size={18} className="text-gold-600" />
                  <h3 className="font-display text-lg font-semibold">{trDb(p.name)}</h3>
                </div>
                <p className="mt-2 text-2xl font-bold text-forest-900">
                  {p.credits}
                  <span className="ml-1 text-sm font-medium text-ink/45">{t('common.credits')}</span>
                </p>
                <p className="mt-2 flex-1 text-sm text-ink/55">{trDbDesc(p.name)}</p>
                <Link
                  to={user ? '/pricing' : '/register'}
                  className={`mt-5 ${p.badge ? 'btn-accent' : 'btn-ghost'} w-full`}
                >
                  {formatMoney(p.price, currencyInfo)}
                </Link>
              </div>
            ))
          )}
        </div>
      </div>
    </section>
  );
}

function FinalCta() {
  const { user } = useAuth();
  const { t } = useTranslation();
  return (
    <section className="container-app pb-24">
      <div className="relative overflow-hidden rounded-3xl bg-forest-800 px-8 py-16 text-center shadow-lift">
        <div className="absolute inset-0 bg-hero-pattern [background-size:22px_22px] opacity-60" />
        <div className="relative">
          <h2 className="mx-auto max-w-2xl font-display text-3xl font-semibold text-sand-50 sm:text-4xl">
            {t('landing.finalCta.title')}
          </h2>
          <p className="mx-auto mt-4 max-w-xl text-sand-200/70">
            {t('landing.finalCta.subtitle')}
          </p>
          <div className="mt-8 flex flex-wrap justify-center gap-4">
            {user ? (
              <Link to="/documents/new" className="btn-accent px-7 py-3.5 text-base">
                <FileText size={18} />
                {t('landing.finalCta.newDoc')}
              </Link>
            ) : (
              <>
                <Link to="/register" className="btn-accent px-7 py-3.5 text-base">
                  {t('landing.finalCta.createAccount')}
                  <ArrowRight size={18} />
                </Link>
                <Link to="/login" className="btn bg-white/10 px-7 py-3.5 text-base text-sand-50 hover:bg-white/20">
                  {t('landing.finalCta.login')}
                </Link>
              </>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

export default function Landing() {
  const { docTypes, regions, packages } = useCatalog();
  return (
    <>
      <Hero />
      <TrustStrip />
      <HowItWorks />
      <DocumentShowcase docTypes={docTypes} />
      <AgentsSection />
      <RegionsSection regions={regions} />
      <PricingPreview packages={packages} />
      <FinalCta />
    </>
  );
}
