import { useEffect, useState, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { ShieldCheck, Loader2, Search, ChevronLeft, ChevronRight } from 'lucide-react';
import { api } from '../../lib/api';
import type { AuditLog } from '../../lib/types';

const ACTION_LABELS: Record<string, string> = {
  'user.block': '🚫 Bloquer',
  'user.unblock': '✅ Débloquer',
  'user.role_change': '🔑 Rôle',
  'user.password_change': '🔒 Mot de passe',
  'user.credits_adjust': '💰 Crédits',
  'settings.update': '⚙️ Settings',
  'document.generate': '📄 Génération',
  'document.delete': '🗑️ Suppression',
  'document.rework': '✏️ Modification',
  'document.deliver': '📦 Délivrance',
  'document.archive': '🗄️ Archivage',
  'document.feedback': '📋 Feedback',
  'payment.initiate': '💳 Paiement',
  'payment.webhook': '🔗 Webhook',
};

const PAGE_SIZE = 50;

export default function AdminAuditLogs() {
  const { t } = useTranslation();
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [total, setTotal] = useState(0);
  const [actions, setActions] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [actionFilter, setActionFilter] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [page, setPage] = useState(0);
  const [expanded, setExpanded] = useState<number | null>(null);

  const fetchLogs = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      params.set('limit', String(PAGE_SIZE));
      params.set('offset', String(page * PAGE_SIZE));
      if (search) params.set('q', search);
      if (actionFilter) params.set('action', actionFilter);
      if (dateFrom) params.set('from', dateFrom);
      if (dateTo) params.set('to', dateTo);

      const data = await api.get<{ logs: AuditLog[]; total: number; actions: string[] }>(
        `/api/admin/audit-logs?${params}`
      );
      setLogs(data.logs);
      setTotal(data.total);
      if (data.actions.length > 0) setActions(data.actions);
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }, [page, search, actionFilter, dateFrom, dateTo]);

  useEffect(() => { fetchLogs(); }, [fetchLogs]);

  const totalPages = Math.ceil(total / PAGE_SIZE);

  const formatDate = (d: string) =>
    new Date(d).toLocaleDateString('fr-FR', {
      day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
    });

  const formatDetails = (json: string) => {
    try {
      const obj = JSON.parse(json);
      return Object.entries(obj).map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : String(v)}`).join(', ');
    } catch {
      return json || '—';
    }
  };

  const actionLabel = (action: string) => ACTION_LABELS[action] || action;

  return (
    <div>
      <h1 className="font-display text-3xl font-semibold text-forest-900">
        {t('admin.auditLogs.title')}
      </h1>
      <p className="mt-1 text-sm text-ink/50">{t('admin.auditLogs.subtitle')}</p>

      {/* Filters */}
      <div className="mt-7 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[200px] max-w-sm">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink/30" />
          <input
            type="text"
            value={search}
            onChange={(e) => { setSearch(e.target.value); setPage(0); }}
            placeholder={t('admin.auditLogs.searchPlaceholder')}
            className="w-full rounded-xl border border-ink/10 bg-white py-2 pl-9 pr-3 text-sm placeholder:text-ink/30 focus:border-forest-500 focus:outline-none focus:ring-1 focus:ring-forest-500"
          />
        </div>

        <select
          value={actionFilter}
          onChange={(e) => { setActionFilter(e.target.value); setPage(0); }}
          className="rounded-xl border border-ink/10 bg-white px-3 py-2 text-sm focus:border-forest-500 focus:outline-none focus:ring-1 focus:ring-forest-500"
        >
          <option value="">{t('admin.auditLogs.allActions')}</option>
          {actions.map((a) => (
            <option key={a} value={a}>{actionLabel(a)}</option>
          ))}
        </select>

        <input
          type="date"
          value={dateFrom}
          onChange={(e) => { setDateFrom(e.target.value); setPage(0); }}
          className="rounded-xl border border-ink/10 bg-white px-3 py-2 text-sm focus:border-forest-500 focus:outline-none focus:ring-1 focus:ring-forest-500"
          title={t('admin.auditLogs.from')}
        />
        <input
          type="date"
          value={dateTo}
          onChange={(e) => { setDateTo(e.target.value); setPage(0); }}
          className="rounded-xl border border-ink/10 bg-white px-3 py-2 text-sm focus:border-forest-500 focus:outline-none focus:ring-1 focus:ring-forest-500"
          title={t('admin.auditLogs.to')}
        />
      </div>

      {/* Table */}
      <div className="mt-4 card overflow-hidden">
        {loading ? (
          <div className="grid place-items-center py-24">
            <Loader2 className="animate-spin text-forest-700" />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-ink/5 text-xs font-semibold uppercase tracking-wide text-ink/45">
                  <th className="px-5 py-3">ID</th>
                  <th className="px-5 py-3">{t('admin.auditLogs.thAction')}</th>
                  <th className="px-5 py-3">{t('admin.auditLogs.thUser')}</th>
                  <th className="px-5 py-3">{t('admin.auditLogs.thTarget')}</th>
                  <th className="px-5 py-3">{t('admin.auditLogs.thDetails')}</th>
                  <th className="px-5 py-3">IP</th>
                  <th className="px-5 py-3">{t('admin.auditLogs.thDate')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ink/5">
                {logs.length === 0 && (
                  <tr>
                    <td colSpan={7} className="px-5 py-8 text-center text-sm text-ink/45">
                      {t('admin.auditLogs.empty')}
                    </td>
                  </tr>
                )}
                {logs.map((log) => (
                  <tr key={log.id} className="hover:bg-sand-50">
                    <td className="px-5 py-3 font-mono text-xs text-ink/60">#{log.id}</td>
                    <td className="px-5 py-3">
                      <span className="inline-flex items-center gap-1.5 rounded-lg bg-forest-50 px-2.5 py-1 text-xs font-semibold text-forest-800">
                        <ShieldCheck size={14} />
                        {actionLabel(log.action)}
                      </span>
                    </td>
                    <td className="px-5 py-3">
                      {log.user_id ? (
                        <div>
                          <p className="font-medium text-ink">{log.user_name || '—'}</p>
                          {log.user_email && <p className="text-xs text-ink/45">{log.user_email}</p>}
                        </div>
                      ) : (
                        <span className="text-xs text-ink/35">Système</span>
                      )}
                    </td>
                    <td className="px-5 py-3 text-xs text-ink/60">
                      {log.target_type ? `${log.target_type}${log.target_id ? ` #${log.target_id}` : ''}` : '—'}
                    </td>
                    <td className="px-5 py-3 max-w-[300px]">
                      <button
                        onClick={() => setExpanded(expanded === log.id ? null : log.id)}
                        className="truncate text-xs text-ink/50 hover:text-forest-700 text-left"
                        title={formatDetails(log.details)}
                      >
                        {expanded === log.id ? formatDetails(log.details) : formatDetails(log.details).slice(0, 60)}
                        {formatDetails(log.details).length > 60 && '…'}
                      </button>
                    </td>
                    <td className="px-5 py-3 font-mono text-xs text-ink/40">{log.ip_address || '—'}</td>
                    <td className="px-5 py-3 text-xs text-ink/50">{formatDate(log.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="mt-4 flex items-center justify-between">
          <p className="text-xs text-ink/45">
            {t('admin.auditLogs.showing', { count: logs.length, total })}
          </p>
          <div className="flex items-center gap-2">
            <button
              onClick={() => setPage((p) => Math.max(0, p - 1))}
              disabled={page === 0}
              className="rounded-lg p-1.5 text-ink/40 hover:bg-sand-100 disabled:opacity-30"
            >
              <ChevronLeft size={18} />
            </button>
            <span className="text-xs text-ink/50">{page + 1} / {totalPages}</span>
            <button
              onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
              disabled={page >= totalPages - 1}
              className="rounded-lg p-1.5 text-ink/40 hover:bg-sand-100 disabled:opacity-30"
            >
              <ChevronRight size={18} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
