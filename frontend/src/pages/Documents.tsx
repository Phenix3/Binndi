import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Plus, FileText, Loader2, Search, CheckCircle2, Clock3, AlertTriangle, Download, Trash2, PackageCheck, RefreshCw, Archive, CalendarClock } from 'lucide-react';
import { api, downloadFile } from '../lib/api';
import { useToast } from '../components/ui/Toast';
import { trDb } from '../lib/trDb';
import type { DocumentListItem } from '../lib/types';

export default function Documents() {
  const { t } = useTranslation();
  const [docs, setDocs] = useState<DocumentListItem[] | null>(null);
  const [query, setQuery] = useState('');
  const { push } = useToast();

  const statusMeta: Record<string, { label: string; cls: string; icon: React.ReactNode }> = {
    generated: { label: t('documents.statusGenerated'), cls: 'bg-forest-100 text-forest-700', icon: <CheckCircle2 size={13} /> },
    draft: { label: t('documents.statusDraft'), cls: 'bg-sand-200 text-ink/60', icon: <Clock3 size={13} /> },
    generating: { label: t('documents.statusGenerating'), cls: 'bg-gold-400/20 text-gold-600', icon: <Loader2 size={13} className="animate-spin" /> },
    delivered: { label: t('documents.statusDelivered'), cls: 'bg-sky-100 text-sky-700', icon: <PackageCheck size={13} /> },
    renewed: { label: t('documents.statusRenewed'), cls: 'bg-violet-100 text-violet-700', icon: <RefreshCw size={13} /> },
    archived: { label: t('documents.statusArchived'), cls: 'bg-ink/10 text-ink/55', icon: <Archive size={13} /> },
    error: { label: t('documents.statusError'), cls: 'bg-red-100 text-red-700', icon: <AlertTriangle size={13} /> },
  };

  const expiryFor = (d: DocumentListItem): { label: string; cls: string } | null => {
    if ((d.status !== 'delivered' && d.status !== 'renewed') || !d.expires_at) return null;
    const ms = new Date(d.expires_at).getTime() - Date.now();
    const days = Math.ceil(ms / (24 * 60 * 60 * 1000));
    if (days <= 0) return { label: t('documents.expired'), cls: 'bg-red-100 text-red-700' };
    if (days <= 30) return { label: t('documents.expiresSoon', { days }), cls: 'bg-gold-400/20 text-gold-600' };
    return { label: t('documents.validUntil', { days }), cls: 'bg-sand-200 text-ink/55' };
  };

  const load = () => api.get<{ documents: DocumentListItem[] }>('/api/documents').then((d) => setDocs(d.documents)).catch(() => setDocs([]));
  useEffect(() => {
    load();
  }, []);

  const onDelete = async (id: number, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!window.confirm(t('documents.confirmDelete'))) return;
    try {
      await api.del(`/api/documents/${id}`);
      push('success', t('documents.deleted'));
      load();
    } catch (err) {
      push('error', t('documents.deleteError'));
    }
  };

  const filtered = (docs ?? []).filter((d) =>
    ((d.name || d.title) + ' ' + d.type_name + ' ' + (d.country ?? '')).toLowerCase().includes(query.toLowerCase())
  );

  return (
    <div className="container-app py-10">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-sm text-ink/50">{t('documents.eyebrow')}</p>
          <h1 className="mt-1 font-display text-3xl font-semibold text-forest-900">{t('documents.title')}</h1>
        </div>
        <Link to="/documents/new" className="btn-accent">
          <Plus size={16} />
          {t('documents.newDoc')}
        </Link>
      </div>

      <div className="mt-7 max-w-md">
        <div className="relative">
          <Search size={17} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-ink/30" />
          <input className="input pl-10" placeholder={t('documents.search')} value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
      </div>

      <div className="mt-6">
        {!docs ? (
          <div className="grid place-items-center py-20"><Loader2 className="animate-spin text-forest-700" /></div>
        ) : filtered.length === 0 ? (
          <div className="card flex flex-col items-center gap-3 px-6 py-16 text-center">
            <span className="grid h-14 w-14 place-items-center rounded-2xl bg-sand-100 text-ink/40"><FileText size={26} /></span>
            <p className="font-display text-lg font-semibold text-forest-900">
              {docs.length === 0 ? t('documents.noDocs') : t('documents.noResults')}
            </p>
            <Link to="/documents/new" className="btn-accent mt-1">{t('documents.newDoc')}</Link>
          </div>
        ) : (
          <div className="card overflow-hidden">
            <table className="table-app w-full">
              <thead>
                <tr className="bg-sand-50/70">
                  <th>{t('documents.thDocument')}</th>
                  <th className="hidden md:table-cell">{t('documents.thCountry')}</th>
                  <th className="hidden sm:table-cell">{t('documents.thCredits')}</th>
                  <th className="hidden md:table-cell">{t('documents.thDate')}</th>
                  <th>{t('documents.thStatus')}</th>
                  <th className="text-right">{t('documents.thActions')}</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((d) => {
                  const meta = statusMeta[d.status] ?? statusMeta.draft;
                  const expiry = expiryFor(d);
                  return (
                    <tr key={d.id} className="cursor-pointer" onClick={() => (window.location.href = `/documents/${d.id}`)}>
                      <td>
                        <div className="flex items-center gap-3">
                          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-forest-100 text-base">{d.type_icon}</span>
                          <div>
                            <p className="max-w-[260px] truncate font-medium text-ink">{d.name || d.title}</p>
                            <p className="text-xs text-ink/45">{trDb(d.type_name)}</p>
                          </div>
                        </div>
                      </td>
                      <td className="hidden md:table-cell">{trDb(d.country ?? '—')}</td>
                      <td className="hidden sm:table-cell">
                        <span className="badge bg-sand-100 text-ink/60">{d.credits_charged} {t('common.credits_short')}</span>
                      </td>
                      <td className="hidden text-xs text-ink/50 md:table-cell">{new Date(d.created_at + 'Z').toLocaleDateString('fr-FR')}</td>
                      <td>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className={`badge ${meta.cls}`}>{meta.icon}{meta.label}</span>
                          {expiry && (
                            <span className={`badge ${expiry.cls}`}>
                              <CalendarClock size={12} />
                              {expiry.label}
                            </span>
                          )}
                        </div>
                      </td>
                      <td>
                        <div className="flex justify-end gap-1">
                          {d.status === 'generated' && (
                            <button
                              title={t('documents.dlPdf')}
                              className="rounded-lg p-2 text-ink/40 transition hover:bg-forest-100 hover:text-forest-700"
                              onClick={(e) => {
                                e.stopPropagation();
                                downloadFile(`/api/documents/${d.id}/export?format=pdf`, `${d.name || d.title}.pdf`);
                              }}
                            >
                              <FileText size={16} />
                            </button>
                          )}
                          {d.status === 'generated' && (
                            <button
                              title={t('documents.dlDocx')}
                              className="rounded-lg p-2 text-ink/40 transition hover:bg-forest-100 hover:text-forest-700"
                              onClick={(e) => {
                                e.stopPropagation();
                                downloadFile(`/api/documents/${d.id}/export?format=docx`, `${d.name || d.title}.docx`);
                              }}
                            >
                              <Download size={16} />
                            </button>
                          )}
                          <button
                            title={t('documents.dlDelete')}
                            className="rounded-lg p-2 text-ink/40 transition hover:bg-red-50 hover:text-red-600"
                            onClick={(e) => onDelete(d.id, e)}
                          >
                            <Trash2 size={16} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
