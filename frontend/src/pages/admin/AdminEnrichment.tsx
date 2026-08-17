import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Loader2, Sparkles, Plus, Check, ShieldAlert, BadgeCheck, FilePlus2, MessageSquareWarning } from 'lucide-react';
import { api, ApiError } from '../../lib/api';
import { trDb } from '../../lib/trDb';
import { rejectionReasonKey } from '../../lib/rejectionReasons';
import type { EnrichmentKind, VariantCandidate, VariantEnrichmentGroup } from '../../lib/types';

export default function AdminEnrichment() {
  const { t } = useTranslation();
  const [groups, setGroups] = useState<VariantEnrichmentGroup[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [applying, setApplying] = useState(false);

  const load = () => {
    api
      .get<{ groups: VariantEnrichmentGroup[] }>('/api/admin/enrichment')
      .then((d) => setGroups(d.groups))
      .catch(() => setGroups([]));
  };

  useEffect(() => {
    load();
  }, []);

  const apply = (g: VariantEnrichmentGroup, c: VariantCandidate) => {
    if (!g.variant_id || applying) return;
    setApplying(true);
    setError(null);
    api
      .post('/api/admin/enrichment/apply', { variant_id: g.variant_id, kind: c.kind, value: c.value })
      .then(() => {
        load();
      })
      .catch((err) => {
        setError(err instanceof ApiError ? err.message : String(err));
      })
      .finally(() => setApplying(false));
  };

  if (!groups) {
    return (
      <div className="grid place-items-center py-24">
        <Loader2 className="animate-spin text-forest-700" />
      </div>
    );
  }

  return (
    <div>
      <h1 className="font-display text-3xl font-semibold text-forest-900">{t('admin.enrichment.title')}</h1>
      <p className="mt-1 text-sm text-ink/50">{t('admin.enrichment.subtitle')}</p>

      {error && (
        <p className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>
      )}

      {groups.length === 0 && (
        <div className="card mt-6 flex flex-col items-center gap-3 px-6 py-16 text-center">
          <Sparkles className="text-ink/30" size={32} />
          <p className="max-w-md text-sm text-ink/50">{t('admin.enrichment.empty')}</p>
        </div>
      )}

      <div className="mt-6 space-y-6">
        {groups.map((g) => (
          <GroupCard key={g.variant_id ?? `${g.document_type_id}:${g.country ?? ''}`} group={g} applying={applying} onApply={apply} t={t} />
        ))}
      </div>
    </div>
  );
}

function GroupCard({
  group: g,
  applying,
  onApply,
  t,
}: {
  group: VariantEnrichmentGroup;
  applying: boolean;
  onApply: (g: VariantEnrichmentGroup, c: VariantCandidate) => void;
  t: (k: string, opts?: Record<string, unknown>) => string;
}) {
  const hasVariant = g.variant_id !== null;
  const label = hasVariant
    ? [g.country ?? 'Tous pays', g.institution_kind].filter(Boolean).join(' · ')
    : t('admin.enrichment.noVariant');
  const maxReason = Math.max(1, ...g.by_reason.map((r) => r.count));

  const kindLabel = (kind: EnrichmentKind): string =>
    t(
      kind === 'mention'
        ? 'admin.enrichment.kindMention'
        : kind === 'attachment'
          ? 'admin.enrichment.kindAttachment'
          : kind === 'recipient'
            ? 'admin.enrichment.kindRecipient'
            : 'admin.enrichment.kindClosing'
    );

  return (
    <div className="card p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-display text-lg font-semibold text-forest-900">{label}</h2>
            {hasVariant && g.verified ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-forest-100 px-2.5 py-0.5 text-[11px] font-semibold text-forest-700">
                <BadgeCheck size={12} /> {t('admin.enrichment.verified')}
              </span>
            ) : (
              hasVariant && (
                <span className="inline-flex items-center gap-1 rounded-full bg-sand-200 px-2.5 py-0.5 text-[11px] font-semibold text-ink/50">
                  {t('admin.enrichment.notVerified')}
                </span>
              )
            )}
            <span className="inline-flex items-center gap-1 rounded-full bg-red-100 px-2.5 py-0.5 text-[11px] font-semibold text-red-700">
              <ShieldAlert size={12} /> {t('admin.enrichment.rejectionCount', { count: g.total_rejections })}
            </span>
          </div>
          <p className="mt-0.5 text-sm text-ink/55">{trDb(g.type_name ?? '')}</p>
        </div>
        {!hasVariant && (
          <Link
            to={`/admin/format-variants?document_type_id=${g.document_type_id}`}
            className="inline-flex items-center gap-1.5 rounded-xl bg-forest-800 px-3.5 py-2 text-sm font-semibold text-sand-50 transition hover:bg-forest-900"
          >
            <FilePlus2 size={15} /> {t('admin.enrichment.createVariant')}
          </Link>
        )}
      </div>

      {g.by_reason.length > 0 && (
        <div className="mt-4 space-y-2">
          {g.by_reason.map((r) => (
            <div key={r.reason}>
              <div className="flex items-center justify-between text-sm">
                <span className="font-medium text-ink">{t(rejectionReasonKey(r.reason))}</span>
                <span className="font-bold text-forest-900">{r.count}</span>
              </div>
              <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-sand-100">
                <div className="h-full rounded-full bg-clay-500" style={{ width: `${Math.round((r.count / maxReason) * 100)}%` }} />
              </div>
            </div>
          ))}
        </div>
      )}

      {g.candidates.length > 0 && (
        <div className="mt-5">
          <h3 className="text-xs font-bold uppercase tracking-widest text-ink/40">{t('admin.enrichment.candidatesTitle')}</h3>
          <div className="mt-3 space-y-2">
            {g.candidates.map((c, i) => (
              <div key={`${c.kind}:${c.value}:${i}`} className="flex items-center justify-between gap-3 rounded-xl border border-ink/5 bg-sand-50 px-4 py-2.5">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-ink">
                    <span className="mr-2 rounded bg-forest-100 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-forest-700">
                      {kindLabel(c.kind)}
                    </span>
                    « {c.value} »
                  </p>
                  {c.frequency > 1 && <p className="mt-0.5 text-xs text-ink/45">{t('admin.enrichment.frequency', { count: c.frequency })}</p>}
                </div>
                {c.already_applied ? (
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-forest-100 px-2.5 py-1.5 text-xs font-semibold text-forest-700">
                    <Check size={13} /> {t('admin.enrichment.alreadyApplied')}
                  </span>
                ) : (
                  <button
                    onClick={() => onApply(g, c)}
                    disabled={applying || !g.variant_id}
                    className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-forest-800 px-3 py-1.5 text-xs font-semibold text-sand-50 transition hover:bg-forest-900 disabled:opacity-40"
                  >
                    <Plus size={13} /> {t('admin.enrichment.apply')}
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {g.samples.length > 0 && (
        <details className="mt-5">
          <summary className="cursor-pointer text-sm font-semibold text-ink/60 hover:text-forest-900">
            {t('admin.enrichment.samplesTitle')}
          </summary>
          <div className="mt-3 space-y-2">
            {g.samples.slice(0, 6).map((s, i) => (
              <p key={i} className="flex items-start gap-2 rounded-lg bg-sand-50 px-3 py-2 text-xs text-ink/55">
                <MessageSquareWarning size={13} className="mt-0.5 shrink-0 text-clay-500" />
                <span>
                  « {s.details} »
                  {s.feedback_at && (
                    <span className="block text-ink/35">{new Date(s.feedback_at + 'Z').toLocaleString('fr-FR')}</span>
                  )}
                </span>
              </p>
            ))}
          </div>
        </details>
      )}
    </div>
  );
}
