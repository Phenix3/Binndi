import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { apiTenant } from '../../lib/apiTenant';
import { useToast } from '../../components/ui/Toast';
import { Plus, ShieldCheck, Loader2, Search, Edit2, Trash2 } from 'lucide-react';
import { Card, CardContent } from '../../components/ui/Card';
import { Button } from '../../components/ui/Button';
import { Field } from '../../components/ui/Field';
import type { TenantFormatVariant, CreateTenantFormatVariantInput } from '../../lib/types';

export default function TenantFormats() {
  const { t } = useTranslation();
  const [variants, setVariants] = useState<TenantFormatVariant[] | null>(null);
  const [query, setQuery] = useState('');
  const [creating, setCreating] = useState(false);
  const [createForm, setCreateForm] = useState<CreateTenantFormatVariantInput>({
    document_type_id: 1,
    country: '',
    region: '',
    institution_kind: 'generic',
    spec: { required_mentions: [], attachments: [], subject_prefix: '', content_overrides: {} },
    verified: false,
    source_url: '',
    notes: '',
    is_active: true,
  });
  const { push } = useToast();

  const institutionLabels: Record<string, string> = {
    generic: t('tenant.formats.generic'),
    mairie: t('tenant.formats.mairie'),
    prefecture: t('tenant.formats.prefecture'),
    universite: t('tenant.formats.universite'),
    employeur: t('tenant.formats.employeur'),
    banque: t('tenant.formats.bank'),
  };

  const load = () =>
    apiTenant
      .get<{ data: TenantFormatVariant[] }>('/formats')
      .then((d) => setVariants(d.data))
      .catch(() => setVariants([]));

  useEffect(() => {
    load();
  }, []);

  const onCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    try {
      await apiTenant.post<TenantFormatVariant>('/formats', createForm);
      push('success', t('tenant.formats.created'));
      setCreating(false);
      load();
    } catch (err: any) {
      push('error', err?.message || t('tenant.formats.createError'));
      setCreating(false);
    }
  };

  const onDelete = async (id: number, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!window.confirm(t('tenant.formats.confirmDelete'))) return;
    try {
      await apiTenant.del(`/formats/${id}`);
      push('success', t('tenant.formats.deleted'));
      load();
    } catch (err) {
      push('error', t('tenant.formats.deleteError'));
    }
  };

  const filtered = (variants ?? []).filter(
    (v) => ((v.notes ?? '') + ' ' + (v.country ?? '') + ' ' + v.institution_kind).toLowerCase().includes(query.toLowerCase()),
  );

  return (
    <div className="container-app py-10">
      <div className="flex flex-wrap items-center justify-between gap-4 mb-6">
        <div>
          <p className="text-sm text-ink/50">{t('tenant.formats.eyebrow')}</p>
          <h1 className="mt-1 font-display text-3xl font-semibold text-forest-900">{t('tenant.formats.title')}</h1>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="ghost" onClick={() => setCreating(!creating)}>
            <Plus size={16} /> {creating ? t('common.cancel') : t('tenant.formats.newFormat')}
          </Button>
        </div>
      </div>

      {creating && (
        <Card className="mb-6">
          <CardContent className="p-6">
            <form onSubmit={onCreate} className="grid gap-4 lg:grid-cols-3">
              <Field
                field={{
                  name: 'document_type_id',
                  label: t('tenant.formats.docType'),
                  type: 'number',
                  required: true,
                }}
                value={String(createForm.document_type_id)}
                onChange={(v) => setCreateForm({ ...createForm, document_type_id: Number(v) || 1 })}
              />
              <Field
                field={{ name: 'country', label: t('common.country'), type: 'text', required: false }}
                value={createForm.country ?? ''}
                onChange={(v) => setCreateForm({ ...createForm, country: v })}
              />
              <Field
                field={{
                  name: 'institution_kind',
                  label: t('tenant.formats.institutionKind'),
                  type: 'select',
                  required: true,
                  options: Object.entries(institutionLabels).map(([k, v]) => ({ label: v, value: k })),
                }}
                value={createForm.institution_kind ?? 'generic'}
                onChange={(v) => setCreateForm({ ...createForm, institution_kind: v as any })}
              />
              <Button type="submit" variant="accent" loading={creating} className="col-span-2 lg:col-span-1">
                {t('tenant.formats.create')}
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
            placeholder={t('tenant.formats.search')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
      </div>

      <div className="mt-6">
        {!variants ? (
          <div className="grid place-items-center py-20">
            <Loader2 className="animate-spin text-forest-700" />
          </div>
        ) : filtered.length === 0 ? (
          <div className="card flex flex-col items-center gap-3 px-6 py-16 text-center">
            <span className="grid h-14 w-14 place-items-center rounded-2xl bg-sand-100 text-ink/40">
              <ShieldCheck size={26} />
            </span>
            <p className="font-display text-lg font-semibold text-forest-900">
              {variants.length === 0 ? t('tenant.formats.noFormats') : t('tenant.formats.noResults')}
            </p>
            <Button variant="accent" onClick={() => setCreating(true)} className="mt-1">
              {t('tenant.formats.newFormat')}
            </Button>
          </div>
        ) : (
          <div className="card overflow-hidden">
            <table className="table-app w-full">
              <thead>
                <tr className="bg-sand-50/70">
                  <th>{t('tenant.formats.thType')}</th>
                  <th className="hidden md:table-cell">{t('tenant.formats.thCountry')}</th>
                  <th className="hidden md:table-cell">{t('tenant.formats.thInstitution')}</th>
                  <th>{t('tenant.formats.thVerified')}</th>
                  <th className="text-right">{t('tenant.formats.thActions')}</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((v) => (
                  <tr key={v.id} className="cursor-pointer">
                    <td>
                      <p className="font-medium text-ink">{v.notes || v.institution_kind}</p>
                      <p className="text-xs text-ink/45">Type #{v.document_type_id}</p>
                    </td>
                    <td className="hidden md:table-cell">{v.country ?? '—'}</td>
                    <td className="hidden md:table-cell">{institutionLabels[String(v.institution_kind ?? 'generic')]}</td>
                    <td>
                      <span className={`badge ${v.verified ? 'bg-forest-100 text-forest-700' : 'bg-sand-200 text-ink/60'}`}>
                        {v.verified ? '✅' : '⏳'} {v.verified ? t('common.verified') : t('common.pending')}
                      </span>
                    </td>
                    <td className="text-right">
                      <div className="flex justify-end gap-1">
                        <button
                          title={t('common.edit')}
                          className="rounded-lg p-2 text-ink/40 transition hover:bg-forest-100 hover:text-forest-700"
                          onClick={(e) => {
                            e.stopPropagation();
                          }}
                        >
                          <Edit2 size={16} />
                        </button>
                        <button
                          title={t('common.delete')}
                          className="rounded-lg p-2 text-ink/40 transition hover:bg-red-50 hover:text-red-600"
                          onClick={(e) => onDelete(v.id, e)}
                        >
                          <Trash2 size={16} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
