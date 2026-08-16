import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Loader2, PackageCheck, MessageSquareText, CheckCircle2, AlertTriangle, TrendingUp } from 'lucide-react';
import { api } from '../../lib/api';
import type { AcceptanceGroup, AcceptanceStats, RecentRejection } from '../../lib/types';
import { REJECTION_REASONS, rejectionReasonKey } from '../../lib/rejectionReasons';
import { trDb } from '../../lib/trDb';

export default function AdminDeliveries() {
  const { t } = useTranslation();
  const [data, setData] = useState<{ stats: AcceptanceStats; recent: RecentRejection[] } | null>(null);

  const load = () => {
    api
      .get<{ stats: AcceptanceStats; recent: RecentRejection[] }>('/api/admin/deliveries')
      .then(setData)
      .catch(() => setData(null));
  };

  useEffect(() => {
    load();
  }, []);

  if (!data) {
    return <div className="grid place-items-center py-24"><Loader2 className="animate-spin text-forest-700" /></div>;
  }

  const { stats, recent } = data;
  const maxReason = Math.max(1, ...stats.rejection_reasons.map((r) => r.count));
  const allReasons = REJECTION_REASONS.map((r) => ({
    reason: r,
    count: stats.rejection_reasons.find((x) => x.reason === r)?.count ?? 0,
  }));

  return (
    <div>
      <h1 className="font-display text-3xl font-semibold text-forest-900">{t('admin.acceptance.title')}</h1>
      <p className="mt-1 text-sm text-ink/50">{t('admin.acceptance.subtitle')}</p>

      <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <div className="card flex items-center gap-4 p-5">
          <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-sky-100 text-sky-700">
            <PackageCheck size={22} />
          </span>
          <div>
            <p className="text-xs text-ink/45">{t('admin.acceptance.totalDeliveries')}</p>
            <p className="font-display text-2xl font-bold text-forest-900">{stats.total}</p>
          </div>
        </div>
        <div className="card flex items-center gap-4 p-5">
          <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-sand-200 text-ink/60">
            <MessageSquareText size={22} />
          </span>
          <div>
            <p className="text-xs text-ink/45">{t('admin.acceptance.answered')}</p>
            <p className="font-display text-2xl font-bold text-forest-900">{stats.answered}</p>
          </div>
        </div>
        <div className="card flex items-center gap-4 p-5">
          <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-forest-100 text-forest-700">
            <CheckCircle2 size={22} />
          </span>
          <div>
            <p className="text-xs text-ink/45">{t('admin.acceptance.accepted')}</p>
            <p className="font-display text-2xl font-bold text-forest-900">{stats.accepted}</p>
          </div>
        </div>
        <div className="card flex items-center gap-4 p-5">
          <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-red-100 text-red-700">
            <AlertTriangle size={22} />
          </span>
          <div>
            <p className="text-xs text-ink/45">{t('admin.acceptance.rejected')}</p>
            <p className="font-display text-2xl font-bold text-forest-900">{stats.rejected}</p>
          </div>
        </div>
        <div className="card flex items-center gap-4 p-5">
          <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-forest-800 text-sand-50">
            <TrendingUp size={22} />
          </span>
          <div>
            <p className="text-xs text-ink/45">{t('admin.acceptance.rate')}</p>
            <p className="font-display text-2xl font-bold text-forest-900">{stats.acceptance_rate} %</p>
            <p className="text-[11px] text-ink/40">{t('admin.acceptance.rateHint')}</p>
          </div>
        </div>
      </div>

      <div className="mt-8 grid gap-6 lg:grid-cols-2">
        <GroupsCard title={t('admin.acceptance.byTypeTitle')} groups={stats.by_type} t={t} />
        <GroupsCard title={t('admin.acceptance.byCountryTitle')} groups={stats.by_country} t={t} />
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <div className="card p-5">
          <h2 className="font-display text-lg font-semibold text-forest-900">{t('admin.acceptance.reasonsTitle')}</h2>
          <p className="mt-1 text-sm text-ink/50">{t('admin.acceptance.reasonsSubtitle')}</p>
          <div className="mt-5 space-y-3">
            {allReasons.every((r) => r.count === 0) && (
              <p className="text-sm text-ink/45">{t('admin.acceptance.emptyReasons')}</p>
            )}
            {allReasons.filter((r) => r.count > 0).map((r) => (
              <div key={r.reason}>
                <div className="flex items-center justify-between text-sm">
                  <span className="font-medium text-ink">{t(rejectionReasonKey(r.reason))}</span>
                  <span className="font-bold text-forest-900">{r.count}</span>
                </div>
                <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-sand-100">
                  <div
                    className="h-full rounded-full bg-clay-500"
                    style={{ width: `${Math.round((r.count / maxReason) * 100)}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>

        <GroupsCard title={t('admin.acceptance.byVariantTitle')} groups={stats.by_variant} t={t} />
      </div>

      <div className="mt-8">
        <h2 className="font-display text-lg font-semibold text-forest-900">{t('admin.acceptance.recentTitle')}</h2>
        <div className="card mt-4 divide-y divide-ink/5">
          {recent.length === 0 && (
            <p className="px-5 py-6 text-sm text-ink/45">{t('admin.acceptance.empty')}</p>
          )}
          {recent.map((r) => (
            <div key={r.id} className="flex items-start gap-4 px-5 py-4">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-red-100 text-red-700">
                <AlertTriangle size={15} />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-ink">
                  {r.doc_title}
                  <span className="font-normal text-ink/50"> · {trDb(r.type_name ?? '')}</span>
                  {r.country && <span className="font-normal text-ink/50"> · {trDb(r.country)}</span>}
                </p>
                <p className="mt-0.5 text-xs text-ink/55">
                  {r.user_name} ({r.user_email}) · #{r.document_id}
                </p>
                <p className="mt-1 text-sm text-clay-600">
                  {r.rejection_reason ? t(rejectionReasonKey(r.rejection_reason)) : t('admin.acceptance.noReason')}
                </p>
                {r.details && <p className="mt-1 text-xs text-ink/50">« {r.details} »</p>}
                <p className="mt-1 text-xs text-ink/40">
                  {r.feedback_at ? new Date(r.feedback_at + 'Z').toLocaleString('fr-FR') : '—'}
                </p>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function GroupsCard({ title, groups, t }: { title: string; groups: AcceptanceGroup[]; t: (k: string, opts?: Record<string, unknown>) => string }) {
  const hasGroups = groups.length > 0;
  return (
    <div className="card p-5">
      <h2 className="font-display text-lg font-semibold text-forest-900">{title}</h2>
      {!hasGroups && <p className="mt-2 text-sm text-ink/45">{t('admin.acceptance.empty')}</p>}
      {hasGroups && (
        <div className="mt-5 space-y-3.5">
          {groups.map((g) => (
            <div key={g.key}>
              <div className="flex items-center justify-between text-sm">
                <span className="font-medium text-ink">{trDb(g.label)}</span>
                <span className="flex items-center gap-2">
                  <span className="text-xs text-ink/45">
                    {t('admin.acceptance.answeredCount', { count: g.answered })}
                  </span>
                  <span className={`font-bold ${g.acceptance_rate >= 80 ? 'text-forest-700' : g.acceptance_rate >= 50 ? 'text-gold-600' : 'text-red-600'}`}>
                    {g.acceptance_rate} %
                  </span>
                </span>
              </div>
              <div className="mt-1.5 flex h-2 overflow-hidden rounded-full bg-sand-100">
                <div className="h-full bg-forest-600" style={{ width: `${Math.round((g.accepted / Math.max(1, g.answered)) * 100)}%` }} />
                <div
                  className="h-full bg-red-400"
                  style={{ width: `${Math.round((g.rejected / Math.max(1, g.answered)) * 100)}%` }}
                />
              </div>
              <p className="mt-0.5 text-[11px] text-ink/40">
                {t('admin.acceptance.progressHint', {
                  accepted: g.accepted,
                  rejected: g.rejected,
                  total: g.total,
                })}
              </p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
