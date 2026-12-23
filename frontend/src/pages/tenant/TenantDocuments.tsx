import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { apiTenant, downloadFile } from '../../lib/apiTenant';
import { useToast } from '../../components/ui/Toast';
import { Plus, FileText, Loader2, Search, Trash2 } from 'lucide-react';
import { Card, CardContent } from '../../components/ui/Card';
import { Button } from '../../components/ui/Button';
import { Field } from '../../components/ui/Field';
import type { TenantDocument } from '../../lib/types';

export default function TenantDocuments() {
  const { t } = useTranslation();
  const [docs, setDocs] = useState<TenantDocument[] | null>(null);
  const [query, setQuery] = useState('');
  const [creating, setCreating] = useState(false);
  const [createForm, setCreateForm] = useState({ document_type_id: 1, title: '', country: '', region: '', language: 'fr', data: {} });
  const { push } = useToast();

  const statusMeta: Record<string, { label: string; cls: string; icon: React.ReactNode }> = {
    generated: { label: t('documents.statusGenerated'), cls: 'bg-forest-100 text-forest-700', icon: <FileText size={13} /> },
    draft: { label: t('documents.statusDraft'), cls: 'bg-sand-200 text-ink/60', icon: <FileText size={13} /> },
    generating: { label: t('documents.statusGenerating'), cls: 'bg-gold-400/20 text-gold-600', icon: <Loader2 size={13} className="animate-spin" /> },
    delivered: { label: t('documents.statusDelivered'), cls: 'bg-sky-100 text-sky-700', icon: <FileText size={13} /> },
    renewed: { label: t('documents.statusRenewed'), cls: 'bg-violet-100 text-violet-700', icon: <FileText size={13} /> },
    archived: { label: t('documents.statusArchived'), cls: 'bg-ink/10 text-ink/55', icon: <FileText size={13} /> },
    error: { label: t('documents.statusError'), cls: 'bg-red-100 text-red-700', icon: <FileText size={13} /> },
  };

  const load = () =>
    apiTenant
      .get<{ documents: TenantDocument[] }>('/documents')
      .then((d) => setDocs(d.documents))
      .catch(() => setDocs([]));

  useEffect(() => {
    load();
  }, []);

  const onCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    try {
      await apiTenant.post<TenantDocument>('/documents', createForm);
      push('success', t('tenant.documents.created'));
      setCreating(false);
      setCreateForm({ document_type_id: 1, title: '', country: '', region: '', language: 'fr', data: {} });
      load();
    } catch (err: any) {
      push('error', err?.message || t('tenant.documents.createError'));
      setCreating(false);
    }
  };

  const onDelete = async (id: number, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!window.confirm(t('documents.confirmDelete'))) return;
    try {
      await apiTenant.del(`/documents/${id}`);
      push('success', t('documents.deleted'));
      load();
    } catch (err) {
      push('error', t('documents.deleteError'));
    }
  };

  const filtered = (docs ?? []).filter(
    (d) => ((d.name || d.title) + ' ' + (d.document_type_name ?? '') + ' ' + (d.country ?? '')).toLowerCase().includes(query.toLowerCase()),
  );

  return (
    <div className="container-app py-10">
      <div className="flex flex-wrap items-center justify-between gap-4 mb-6">
        <div>
          <p className="text-sm text-ink/50">{t('tenant.documents.eyebrow')}</p>
          <h1 className="mt-1 font-display text-3xl font-semibold text-forest-900">{t('tenant.documents.title')}</h1>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="ghost" onClick={() => setCreating(!creating)}>
            <Plus size={16} /> {creating ? t('common.cancel') : t('tenant.documents.newDoc')}
          </Button>
        </div>
      </div>

      {creating && (
        <Card className="mb-6">
          <CardContent className="p-6">
            <form onSubmit={onCreate} className="grid gap-4 lg:grid-cols-2">
              <Field
                field={{
                  name: 'document_type_id',
                  label: t('tenant.documents.docType'),
                  type: 'number',
                  required: true,
                }}
                value={String(createForm.document_type_id)}
                onChange={(v) => setCreateForm({ ...createForm, document_type_id: Number(v) || 1 })}
              />
              <Field
                field={{ name: 'title', label: t('common.title'), type: 'text', required: true }}
                value={createForm.title}
                onChange={(v) => setCreateForm({ ...createForm, title: v })}
              />
              <Field
                field={{ name: 'country', label: t('common.country'), type: 'text', required: false }}
                value={createForm.country}
                onChange={(v) => setCreateForm({ ...createForm, country: v })}
              />
              <Field
                field={{ name: 'region', label: t('common.region'), type: 'text', required: false }}
                value={createForm.region}
                onChange={(v) => setCreateForm({ ...createForm, region: v })}
              />
              <Field
                field={{ name: 'language', label: t('common.language'), type: 'text', required: true }}
                value={createForm.language}
                onChange={(v) => setCreateForm({ ...createForm, language: v })}
              />
              <Button type="submit" variant="accent" loading={creating} className="col-span-2 lg:col-span-1">
                {t('tenant.documents.create')}
              </Button>
            </form>
          </CardContent>
        </Card>
      )}

      <div className="mt-6 max-w-md">
        <div className="relative">
          <Search size={17} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-ink/30" />
          <input
            className="input pl-10"
            placeholder={t('tenant.documents.search')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
      </div>

      <div className="mt-6">
        {!docs ? (
          <div className="grid place-items-center py-20">
            <Loader2 className="animate-spin text-forest-700" />
          </div>
        ) : filtered.length === 0 ? (
          <div className="card flex flex-col items-center gap-3 px-6 py-16 text-center">
            <span className="grid h-14 w-14 place-items-center rounded-2xl bg-sand-100 text-ink/40">
              <FileText size={26} />
            </span>
            <p className="font-display text-lg font-semibold text-forest-900">
              {docs.length === 0 ? t('tenant.documents.noDocs') : t('tenant.documents.noResults')}
            </p>
            <Button variant="accent" onClick={() => setCreating(true)} className="mt-1">
              {t('tenant.documents.newDoc')}
            </Button>
          </div>
        ) : (
          <div className="card overflow-hidden">
            <table className="table-app w-full">
              <thead>
                <tr className="bg-sand-50/70">
                  <th>{t('tenant.documents.thDocument')}</th>
                  <th className="hidden md:table-cell">{t('tenant.documents.thType')}</th>
                  <th className="hidden md:table-cell">{t('tenant.documents.thCountry')}</th>
                  <th className="hidden sm:table-cell">{t('tenant.documents.thCredits')}</th>
                  <th className="hidden md:table-cell">{t('tenant.documents.thDate')}</th>
                  <th>{t('tenant.documents.thStatus')}</th>
                  <th className="text-right">{t('tenant.documents.thActions')}</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((d) => {
                  const meta = statusMeta[d.status] ?? statusMeta.draft;
                  return (
                    <tr key={d.id} className="cursor-pointer">
                      <td>
                        <div className="flex items-center gap-3">
                          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-forest-100 text-base">
                            📄
                          </span>
                          <div>
                            <p className="max-w-[260px] truncate font-medium text-ink">{d.name || d.title}</p>
                            <p className="text-xs text-ink/45">{d.document_type_name ?? '-'}</p>
                          </div>
                        </div>
                      </td>
                      <td className="hidden md:table-cell">{d.document_type_name ?? '-'}</td>
                      <td className="hidden md:table-cell">{d.country ?? '—'}</td>
                      <td className="hidden sm:table-cell">
                        <span className="badge bg-sand-100 text-ink/60">{d.credits_charged} {t('common.credits_short')}</span>
                      </td>
                      <td className="hidden text-xs text-ink/50 md:table-cell">{new Date(d.created_at + 'Z').toLocaleDateString('fr-FR')}</td>
                      <td>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className={`badge ${meta.cls}`}>{meta.icon}{meta.label}</span>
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
                                downloadFile(`/documents/${d.id}/export?format=pdf`, `${d.name || d.title}.pdf`);
                              }}
                            >
                              <FileText size={16} />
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
