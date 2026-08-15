import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ShieldAlert, Loader2 } from 'lucide-react';
import { api } from '../../lib/api';
import { trDb } from '../../lib/trDb';

interface Refusal {
  id: number;
  instruction: string;
  reason: string;
  model: string | null;
  document_id: number | null;
  created_at: string;
  user_name: string | null;
  user_email: string | null;
  type_name: string | null;
}

export default function AdminReworkRefusals() {
  const { t } = useTranslation();
  const [data, setData] = useState<{ refusals: Refusal[]; total: number } | null>(null);

  useEffect(() => {
    api
      .get<{ refusals: Refusal[]; total: number }>('/api/admin/rework-refusals')
      .then(setData)
      .catch(() => setData(null));
  }, []);

  if (!data) {
    return <div className="grid place-items-center py-24"><Loader2 className="animate-spin text-forest-700" /></div>;
  }

  return (
    <div>
      <h1 className="font-display text-3xl font-semibold text-forest-900">{t('admin.reworkRefusals.title')}</h1>
      <p className="mt-1 text-sm text-ink/50">{t('admin.reworkRefusals.subtitle')}</p>

      <div className="mt-6 flex items-center gap-4">
        <div className="card flex items-center gap-4 p-5">
          <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-clay-500 text-white">
            <ShieldAlert size={22} />
          </span>
          <div>
            <p className="text-xs text-ink/45">{t('admin.reworkRefusals.total')}</p>
            <p className="font-display text-2xl font-bold text-forest-900">{data.total}</p>
          </div>
        </div>
      </div>

      <div className="mt-6 card divide-y divide-ink/5">
        {data.refusals.length === 0 && (
          <p className="px-5 py-6 text-sm text-ink/45">{t('admin.reworkRefusals.empty')}</p>
        )}
        {data.refusals.map((r) => (
          <div key={r.id} className="flex items-start gap-4 px-5 py-4">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-ink">
                {t('admin.reworkRefusals.table.instruction')} :
                <span className="font-normal text-ink/70"> « {r.instruction} »</span>
              </p>
              <p className="mt-1 text-sm text-clay-600">
                {t('admin.reworkRefusals.table.reason')} : {r.reason}
              </p>
              <p className="mt-1.5 text-xs text-ink/45">
                {r.user_name ?? t('admin.reworkRefusals.noUser')}
                {r.user_email && <> ({r.user_email})</>}
                {' · '}
                {r.type_name ? trDb(r.type_name) : '—'}
                {r.document_id !== null && <> · {t('admin.reworkRefusals.table.doc')} #{r.document_id}</>}
                {r.model && <> · {r.model}</>}
                {' · '}
                {new Date(r.created_at + 'Z').toLocaleString('fr-FR')}
              </p>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
