import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ShieldAlert, ShieldBan, ShieldCheck, Loader2, Coins } from 'lucide-react';
import { api } from '../../lib/api';
import { useToast } from '../../components/ui/Toast';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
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

interface UserRefusals {
  user_id: number;
  name: string;
  email: string;
  is_active: number;
  blocked_at: string | null;
  block_reason: string | null;
  rework_warned_at: string | null;
  rework_grace_count: number;
  refusals: number;
  last_refusal_at: string | null;
  grace_expires_at: string | null;
  sanction_status: 'blocked' | 'warned' | 'active';
  grace_expired: boolean;
}

type StatusFilter = 'all' | 'active' | 'warned' | 'blocked';

export default function AdminReworkRefusals() {
  const { t } = useTranslation();
  const { push } = useToast();
  const [data, setData] = useState<{
    refusals: Refusal[];
    total: number;
    by_user: UserRefusals[];
    block_threshold: number;
    grace_refusals: number;
    grace_days: number;
  } | null>(null);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [toggling, setToggling] = useState<number | null>(null);
  const [blockTarget, setBlockTarget] = useState<UserRefusals | null>(null);
  const [blockReason, setBlockReason] = useState('');
  const [blocking, setBlocking] = useState(false);

  const load = () => {
    api
      .get<{
        refusals: Refusal[];
        total: number;
        by_user: UserRefusals[];
        block_threshold: number;
        grace_refusals: number;
        grace_days: number;
      }>('/api/admin/rework-refusals')
      .then(setData)
      .catch(() => setData(null));
  };

  useEffect(() => {
    load();
  }, []);

  const reactivate = async (u: UserRefusals) => {
    setToggling(u.user_id);
    try {
      await api.patch(`/api/admin/users/${u.user_id}`, { is_active: true });
      push('success', t('admin.reworkRefusals.reactivated'));
      load();
    } catch (err) {
      push('error', (err as Error).message);
    } finally {
      setToggling(null);
    }
  };

  const confirmBlock = async () => {
    if (!blockTarget) return;
    setBlocking(true);
    try {
      await api.patch(`/api/admin/users/${blockTarget.user_id}`, {
        is_active: false,
        block_reason: blockReason.trim() || undefined,
      });
      push('success', t('admin.reworkRefusals.blocked'));
      setBlockTarget(null);
      setBlockReason('');
      load();
    } catch (err) {
      push('error', (err as Error).message);
    } finally {
      setBlocking(false);
    }
  };

  const statusCounts = useMemo(() => {
    const c = { all: 0, active: 0, warned: 0, blocked: 0 };
    for (const u of data?.by_user ?? []) {
      c.all += 1;
      if (u.sanction_status === 'blocked') c.blocked += 1;
      else if (u.sanction_status === 'warned') c.warned += 1;
      else c.active += 1;
    }
    return c;
  }, [data]);

  const filteredUsers = useMemo(() => {
    if (!data) return [];
    if (statusFilter === 'all') return data.by_user;
    return data.by_user.filter((u) => u.sanction_status === statusFilter);
  }, [data, statusFilter]);

  if (!data) {
    return <div className="grid place-items-center py-24"><Loader2 className="animate-spin text-forest-700" /></div>;
  }

  const threshold = data.block_threshold;

  return (
    <div>
      <h1 className="font-display text-3xl font-semibold text-forest-900">{t('admin.reworkRefusals.title')}</h1>
      <p className="mt-1 text-sm text-ink/50">{t('admin.reworkRefusals.subtitle')}</p>

      <div className="mt-6 flex flex-wrap items-center gap-4">
        <div className="card flex items-center gap-4 p-5">
          <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-clay-500 text-white">
            <ShieldAlert size={22} />
          </span>
          <div>
            <p className="text-xs text-ink/45">{t('admin.reworkRefusals.total')}</p>
            <p className="font-display text-2xl font-bold text-forest-900">{data.total}</p>
          </div>
        </div>
        <div className="card flex items-center gap-4 p-5">
          <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-forest-700 text-white">
            <ShieldBan size={22} />
          </span>
          <div>
            <p className="text-xs text-ink/45">{t('admin.reworkRefusals.autoBlock')}</p>
            <p className="font-display text-2xl font-bold text-forest-900">
              {threshold > 0 ? t('admin.reworkRefusals.afterCount', { count: threshold }) : t('admin.reworkRefusals.disabled')}
            </p>
            {threshold > 0 && data.grace_days > 0 && (
              <p className="mt-1 text-xs text-ink/45">{t('admin.reworkRefusals.graceInfo', { count: data.grace_refusals, days: data.grace_days })}</p>
            )}
          </div>
        </div>
      </div>

      {/* Comptabilisation par utilisateur */}
      <div className="mt-8">
        <h2 className="font-display text-lg font-semibold text-forest-900">{t('admin.reworkRefusals.byUserTitle')}</h2>
        <p className="mt-1 text-sm text-ink/50">{t('admin.reworkRefusals.byUserSubtitle')}</p>

        {/* Filtres par statut de sanction */}
        <div className="mt-4 flex flex-wrap gap-2">
          {([
            { key: 'all' as const, label: t('admin.reworkRefusals.filterAll') },
            { key: 'active' as const, label: t('admin.reworkRefusals.filterActive') },
            { key: 'warned' as const, label: t('admin.reworkRefusals.filterWarned') },
            { key: 'blocked' as const, label: t('admin.reworkRefusals.filterBlocked') },
          ]).map((o) => (
            <button
              key={o.key}
              type="button"
              onClick={() => setStatusFilter(o.key)}
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition ${
                statusFilter === o.key ? 'bg-forest-800 text-sand-50' : 'bg-sand-100 text-ink/60 hover:bg-sand-200'
              }`}
            >
              {o.label}
              <span className={`rounded-full px-1.5 text-[10px] leading-4 ${statusFilter === o.key ? 'bg-sand-50/20 text-sand-50' : 'bg-ink/10 text-ink/60'}`}>
                {statusCounts[o.key]}
              </span>
            </button>
          ))}
        </div>

        <div className="card mt-4 overflow-hidden">
          <table className="table-app w-full">
            <thead>
              <tr className="bg-sand-50/70">
                <th>{t('admin.reworkRefusals.thUser')}</th>
                <th>{t('admin.reworkRefusals.thRefusals')}</th>
                <th className="hidden md:table-cell">{t('admin.reworkRefusals.thLastRefusal')}</th>
                <th className="hidden lg:table-cell">{t('admin.reworkRefusals.thStatus')}</th>
                <th className="text-right">{t('admin.reworkRefusals.thActions')}</th>
              </tr>
            </thead>
            <tbody>
              {filteredUsers.length === 0 && (
                <tr>
                  <td colSpan={5} className="py-12 text-center text-sm text-ink/45">
                    {data.by_user.length === 0 ? t('admin.reworkRefusals.byUserEmpty') : t('admin.reworkRefusals.filterEmpty')}
                  </td>
                </tr>
              )}
              {filteredUsers.map((u) => {
                const blocked = u.sanction_status === 'blocked';
                const warned = u.sanction_status === 'warned';
                const reached = threshold > 0 && !blocked && u.refusals >= threshold;
                return (
                  <tr key={u.user_id} className={reached ? 'bg-red-50/60' : ''}>
                    <td>
                      <div className="flex items-center gap-3">
                        <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-full text-xs font-bold text-sand-50 ${blocked ? 'bg-red-600' : warned ? 'bg-amber-500' : 'bg-forest-800'}`}>
                          {u.name.slice(0, 1).toUpperCase()}
                        </span>
                        <div>
                          <p className="font-medium text-ink">{u.name}</p>
                          <p className="text-xs text-ink/45">{u.email}</p>
                        </div>
                      </div>
                    </td>
                    <td>
                      <span className={`inline-flex items-center gap-1.5 font-bold ${reached ? 'text-red-700' : 'text-forest-900'}`}>
                        <ShieldAlert size={14} className={reached ? 'text-red-600' : 'text-clay-500'} />
                        {u.refusals}
                        {reached && <span className="badge bg-red-100 text-red-700">{t('admin.reworkRefusals.thresholdReached')}</span>}
                        {warned && <span className="badge bg-amber-100 text-amber-700">{t('admin.reworkRefusals.warned')}</span>}
                      </span>
                    </td>
                    <td className="hidden md:table-cell">
                      {u.last_refusal_at ? new Date(u.last_refusal_at + 'Z').toLocaleString('fr-FR') : '—'}
                    </td>
                    <td className="hidden lg:table-cell">
                      {blocked ? (
                        <span className="badge bg-red-100 text-red-700">
                          {t('admin.reworkRefusals.statusBlocked')}
                          {u.block_reason && <span className="ml-1 opacity-70">· {u.block_reason}</span>}
                        </span>
                      ) : warned ? (
                        <span className="badge bg-amber-100 text-amber-700">
                          {t('admin.reworkRefusals.statusWarned')}
                          {u.grace_expires_at && (
                            <span className="ml-1 opacity-70">
                              · {t('admin.reworkRefusals.warnedUntil', { date: new Date(u.grace_expires_at).toLocaleDateString('fr-FR') })}
                              <span className="ml-1">
                                · {t('admin.reworkRefusals.warnedDaysLeft', { count: Math.max(1, Math.ceil((new Date(u.grace_expires_at).getTime() - Date.now()) / 86400000)) })}
                              </span>
                            </span>
                          )}
                        </span>
                      ) : u.grace_expired ? (
                        <span className="badge bg-sand-200 text-ink/60">{t('admin.reworkRefusals.statusWarningExpired')}</span>
                      ) : (
                        <span className="badge bg-forest-100 text-forest-700">{t('admin.reworkRefusals.statusActive')}</span>
                      )}
                    </td>
                    <td>
                      <div className="flex justify-end">
                        <Button
                          variant={blocked ? 'soft' : 'danger'}
                          size="sm"
                          loading={toggling === u.user_id}
                          onClick={() => (blocked ? reactivate(u) : setBlockTarget(u))}
                        >
                          {blocked ? <ShieldCheck size={14} /> : <ShieldBan size={14} />}
                          {blocked ? t('admin.reworkRefusals.reactivate') : t('admin.reworkRefusals.block')}
                        </Button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Journal détaillé */}
      <div className="mt-8">
        <h2 className="font-display text-lg font-semibold text-forest-900">{t('admin.reworkRefusals.logTitle')}</h2>
        <div className="card mt-4 divide-y divide-ink/5">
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

      <div className="mt-6 flex items-center gap-1.5 text-xs text-ink/40">
        <Coins size={13} className="text-gold-600" />
        {t('admin.reworkRefusals.manageHint')}
      </div>

      {/* Modale de blocage avec motif personnalisable (envoyé par e-mail à l'utilisateur) */}
      <Modal
        open={blockTarget !== null}
        onClose={() => {
          setBlockTarget(null);
          setBlockReason('');
        }}
        title={t('admin.reworkRefusals.blockModalTitle', { name: blockTarget?.name ?? '' })}
      >
        <p className="text-sm text-ink/60">{t('admin.reworkRefusals.blockModalHint')}</p>
        <div className="mt-4">
          <label className="label" htmlFor="block-reason">
            {t('admin.reworkRefusals.blockModalMotif')}
          </label>
          <textarea
            id="block-reason"
            rows={3}
            value={blockReason}
            onChange={(e) => setBlockReason(e.target.value)}
            placeholder={t('admin.reworkRefusals.blockModalPlaceholder')}
            className="input"
          />
        </div>
        <div className="mt-6 flex justify-end gap-3">
          <Button
            variant="ghost"
            onClick={() => {
              setBlockTarget(null);
              setBlockReason('');
            }}
          >
            {t('admin.reworkRefusals.blockModalCancel')}
          </Button>
          <Button variant="danger" loading={blocking} onClick={confirmBlock}>
            <ShieldBan size={14} /> {t('admin.reworkRefusals.blockModalConfirm')}
          </Button>
        </div>
      </Modal>
    </div>
  );
}
