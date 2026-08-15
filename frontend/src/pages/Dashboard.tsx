import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { FileText, Coins, Wand2, ArrowRight, Plus, Loader2, CheckCircle2, Clock3, AlertTriangle } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../lib/store';
import { trDb } from '../lib/trDb';

interface DashboardData {
  documents: Record<string, unknown>[];
  stats: {
    total: number;
    generated: number;
    credits_balance: number;
    credits_spent: number;
  };
}

export default function Dashboard() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const [data, setData] = useState<DashboardData | null>(null);

  useEffect(() => {
    api.get<DashboardData>('/api/dashboard').then(setData).catch(() => setData(null));
  }, []);

  const statusMeta: Record<string, { label: string; cls: string; icon: React.ReactNode }> = {
    generated: { label: t('dashboard.statusGenerated'), cls: 'bg-forest-100 text-forest-700', icon: <CheckCircle2 size={13} /> },
    draft: { label: t('dashboard.statusDraft'), cls: 'bg-sand-200 text-ink/60', icon: <Clock3 size={13} /> },
    generating: { label: t('dashboard.statusGenerating'), cls: 'bg-gold-400/20 text-gold-600', icon: <Loader2 size={13} className="animate-spin" /> },
    error: { label: t('dashboard.statusError'), cls: 'bg-red-100 text-red-700', icon: <AlertTriangle size={13} /> },
  };

  const s = data?.stats;
  const quickActions = [
    { to: '/documents/new', icon: Wand2, label: t('dashboard.qaCreate'), desc: t('dashboard.qaCreateDesc'), accent: 'bg-clay-500' },
    { to: '/documents', icon: FileText, label: t('dashboard.qaMyDocs'), desc: t('dashboard.qaMyDocsDesc'), accent: 'bg-forest-700' },
    { to: '/pricing', icon: Coins, label: t('dashboard.qaRecharge'), desc: t('dashboard.qaRechargeDesc'), accent: 'bg-gold-500' },
  ];

  return (
    <div className="container-app py-10">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-sm text-ink/50">{t('dashboard.eyebrow')}</p>
          <h1 className="mt-1 font-display text-3xl font-semibold text-forest-900">
            {t('dashboard.hello', { name: user?.name.split(' ')[0] })}
          </h1>
        </div>
        <Link to="/documents/new" className="btn-accent">
          <Plus size={16} />
          {t('dashboard.newDoc')}
        </Link>
      </div>

      <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="card p-5">
          <div className="flex items-center justify-between">
            <p className="text-sm text-ink/50">{t('dashboard.creditsLeft')}</p>
            <Coins size={18} className="text-gold-600" />
          </div>
          <p className="mt-2 font-display text-3xl font-bold text-forest-900">{Math.floor(s?.credits_balance ?? 0)}</p>
          <Link to="/pricing" className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-clay-600 hover:underline">
            {t('dashboard.recharge')} <ArrowRight size={12} />
          </Link>
        </div>
        <div className="card p-5">
          <div className="flex items-center justify-between">
            <p className="text-sm text-ink/50">{t('dashboard.documents')}</p>
            <FileText size={18} className="text-forest-600" />
          </div>
          <p className="mt-2 font-display text-3xl font-bold text-forest-900">{s?.total ?? 0}</p>
          <p className="mt-2 text-xs text-ink/40">{t('dashboard.generatedCount', { count: s?.generated ?? 0 })}</p>
        </div>
        <div className="card p-5">
          <div className="flex items-center justify-between">
            <p className="text-sm text-ink/50">{t('dashboard.creditsSpent')}</p>
            <Wand2 size={18} className="text-clay-500" />
          </div>
          <p className="mt-2 font-display text-3xl font-bold text-forest-900">{Math.floor(s?.credits_spent ?? 0)}</p>
          <p className="mt-2 text-xs text-ink/40">{t('dashboard.sinceBeginning')}</p>
        </div>
        <div className="card bg-forest-900 p-5 text-sand-50">
          <p className="text-sm text-sand-200/60">{t('dashboard.tip')}</p>
          <p className="mt-2 text-sm leading-snug text-sand-100">
            {t('dashboard.tipText')}
          </p>
        </div>
      </div>

      <div className="mt-10 grid gap-8 lg:grid-cols-[1fr_320px]">
        <section>
          <div className="mb-4 flex items-center justify-between">
            <h2 className="font-display text-xl font-semibold text-forest-900">{t('dashboard.recentDocs')}</h2>
            <Link to="/documents" className="text-sm font-semibold text-clay-600 hover:underline">
              {t('dashboard.viewAll')}
            </Link>
          </div>
          {!data ? (
            <div className="grid place-items-center py-16"><Loader2 className="animate-spin text-forest-700" /></div>
          ) : data.documents.length === 0 ? (
            <div className="card flex flex-col items-center gap-3 px-6 py-14 text-center">
              <span className="grid h-14 w-14 place-items-center rounded-2xl bg-forest-100 text-forest-700"><FileText size={26} /></span>
              <p className="font-display text-lg font-semibold text-forest-900">{t('dashboard.noDocsTitle')}</p>
              <p className="max-w-sm text-sm text-ink/50">{t('dashboard.noDocsText')}</p>
              <Link to="/documents/new" className="btn-accent mt-2">{t('dashboard.qaCreate')}</Link>
            </div>
          ) : (
            <div className="card divide-y divide-ink/5">
              {(data.documents as { id: number; title: string; name: string; type_name: string; type_icon: string; status: string; country: string | null; created_at: string }[]).map((d) => {
                const meta = statusMeta[d.status] ?? statusMeta.draft;
                return (
                  <Link key={d.id} to={`/documents/${d.id}`} className="flex items-center gap-4 px-5 py-4 transition hover:bg-sand-50">
                    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-forest-100 text-lg">{d.type_icon}</span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium text-ink">{d.name || d.title}</p>
                      <p className="truncate text-xs text-ink/45">
                        {trDb(d.type_name)} {d.country ? `· ${trDb(d.country)}` : ''} · {new Date(d.created_at + 'Z').toLocaleDateString('fr-FR')}
                      </p>
                    </div>
                    <span className={`badge ${meta.cls}`}>{meta.icon}{meta.label}</span>
                  </Link>
                );
              })}
            </div>
          )}
        </section>

        <aside>
          <h2 className="mb-4 font-display text-xl font-semibold text-forest-900">{t('dashboard.quickActions')}</h2>
          <div className="space-y-3">
            {quickActions.map((a) => (
              <Link key={a.to} to={a.to} className="card flex items-center gap-4 p-4 transition-shadow hover:shadow-lift">
                <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-xl ${a.accent} text-white`}>
                  <a.icon size={20} />
                </span>
                <div className="flex-1">
                  <p className="text-sm font-semibold text-ink">{a.label}</p>
                  <p className="text-xs text-ink/45">{a.desc}</p>
                </div>
                <ArrowRight size={16} className="text-ink/25" />
              </Link>
            ))}
          </div>
        </aside>
      </div>
    </div>
  );
}
