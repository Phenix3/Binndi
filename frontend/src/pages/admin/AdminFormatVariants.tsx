import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus, Loader2, Pencil, ShieldCheck, Globe2, Trash2 } from 'lucide-react';
import { api } from '../../lib/api';
import { useToast } from '../../components/ui/Toast';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { trDb } from '../../lib/trDb';
import { REGIONS } from './constants';
import type { DocumentType, FormatVariant, InstitutionKind } from '../../lib/types';

const INSTITUTION_KINDS: InstitutionKind[] = ['generic', 'mairie', 'prefecture', 'universite', 'employeur', 'banque'];

export default function AdminFormatVariants() {
  const { t } = useTranslation();
  const [variants, setVariants] = useState<FormatVariant[] | null>(null);
  const [types, setTypes] = useState<DocumentType[]>([]);
  const [countries, setCountries] = useState<{ name: string }[]>([]);
  const [editing, setEditing] = useState<FormatVariant | null>(null);
  const [creating, setCreating] = useState(false);
  const { push } = useToast();

  const load = useCallback(() => {
    api
      .get<{ format_variants: FormatVariant[] }>('/api/admin/format-variants')
      .then((d) => setVariants(d.format_variants))
      .catch(() => setVariants([]));
    api.get<{ document_types: DocumentType[] }>('/api/admin/document-types').then((d) => setTypes(d.document_types)).catch(() => setTypes([]));
    api
      .get<{ grouped: { code: string; name: string; countries: { name: string }[] }[] }>('/api/countries')
      .then((d) => setCountries(d.grouped.flatMap((g) => g.countries)))
      .catch(() => setCountries([]));
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const onSaved = () => {
    setEditing(null);
    setCreating(false);
    load();
  };

  const remove = async (v: FormatVariant) => {
    await api.del(`/api/admin/format-variants/${v.id}`);
    push('success', t('admin.formatVariants.deleted'));
    load();
  };

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-semibold text-forest-900">{t('admin.formatVariants.title')}</h1>
          <p className="mt-1 text-sm text-ink/50">{t('admin.formatVariants.subtitle')}</p>
        </div>
        <Button variant="accent" onClick={() => setCreating(true)} disabled={types.length === 0}>
          <Plus size={16} /> {t('admin.formatVariants.newVariant')}
        </Button>
      </div>

      <div className="mt-6 card overflow-hidden">
        {variants === null && (
          <div className="flex justify-center py-14">
            <Loader2 className="animate-spin text-forest-700" />
          </div>
        )}
        {variants !== null && variants.length === 0 && (
          <p className="p-10 text-center text-sm text-ink/45">{t('admin.formatVariants.noVariants')}</p>
        )}
        {variants !== null && variants.length > 0 && (
          <div className="divide-y divide-ink/5">
            {variants.map((v) => (
              <div key={v.id} className={`flex flex-wrap items-center gap-3 px-5 py-3.5 ${!v.is_active ? 'opacity-55' : ''}`}>
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-forest-100 text-forest-700">
                  <ShieldCheck size={18} />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-ink">
                    {trDb(types.find((dt) => dt.id === v.document_type_id)?.name ?? `#${v.document_type_id}`)}
                    <span className="text-ink/40"> · </span>
                    {v.country ?? t('admin.formatVariants.allCountries')}
                    {v.region ? ` · ${trDb(REGIONS.find((r) => r.code === v.region)?.name ?? v.region)}` : ''}
                    <span className="text-ink/40"> · </span>
                    {trDb(`conf:${v.institution_kind}`)}
                  </p>
                  <p className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-ink/45">
                    <span className="inline-flex items-center gap-1">
                      <Globe2 size={12} /> {v.spec.recipient ?? '—'}
                    </span>
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {v.verified ? (
                    <span className="badge bg-forest-100 text-forest-700">{t('admin.formatVariants.verified')}</span>
                  ) : (
                    <span className="badge bg-gold-400/15 text-gold-600">{t('admin.formatVariants.unverified')}</span>
                  )}
                  <button onClick={() => setEditing(v)} className="rounded-lg p-2 text-ink/40 transition hover:bg-forest-100 hover:text-forest-700">
                    <Pencil size={15} />
                  </button>
                  <button onClick={() => remove(v)} className="rounded-lg p-2 text-ink/40 transition hover:bg-red-50 hover:text-red-600">
                    <Trash2 size={15} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {(editing || creating) && (
        <VariantModal
          variant={editing}
          types={types}
          countries={countries}
          onClose={() => {
            setEditing(null);
            setCreating(false);
          }}
          onSaved={onSaved}
        />
      )}
    </div>
  );
}

function VariantModal({
  variant,
  types,
  countries,
  onClose,
  onSaved,
}: {
  variant: FormatVariant | null;
  types: DocumentType[];
  countries: { name: string }[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useTranslation();
  const { push } = useToast();
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    document_type_id: variant?.document_type_id ?? (types[0]?.id ?? 0),
    country: variant?.country ?? '',
    institution_kind: (variant?.institution_kind ?? 'generic') as InstitutionKind,
    recipient: variant?.spec.recipient ?? '',
    closing: variant?.spec.closing ?? '',
    required_mentions: variant?.spec.required_mentions.join('\n') ?? '',
    attachments: variant?.spec.attachments.join('\n') ?? '',
    verified: variant?.verified ?? false,
    source_url: variant?.source_url ?? '',
    notes: variant?.notes ?? '',
    is_active: variant?.is_active ?? true,
  });

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  const save = async () => {
    if (!form.document_type_id) {
      push('error', t('admin.formatVariants.needType'));
      return;
    }
    setSaving(true);
    try {
      const payload = {
        document_type_id: Number(form.document_type_id),
        country: form.country || null,
        institution_kind: form.institution_kind,
        spec: {
          recipient: form.recipient || undefined,
          closing: form.closing || undefined,
          required_mentions: form.required_mentions.split('\n').map((s) => s.trim()).filter(Boolean),
          attachments: form.attachments.split('\n').map((s) => s.trim()).filter(Boolean),
        },
        verified: form.verified,
        source_url: form.source_url || null,
        notes: form.notes,
        is_active: form.is_active,
      };
      if (variant) {
        await api.patch(`/api/admin/format-variants/${variant.id}`, payload);
        push('success', t('admin.formatVariants.updated'));
      } else {
        await api.post('/api/admin/format-variants', payload);
        push('success', t('admin.formatVariants.created'));
      }
      onSaved();
    } catch (err) {
      push('error', (err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open onClose={onClose} title={variant ? t('admin.formatVariants.modalEdit') : t('admin.formatVariants.modalNew')} wide>
      <div className="space-y-5">
        <div className="grid gap-4 sm:grid-cols-3">
          <div>
            <label className="label">{t('admin.formatVariants.fieldType')} *</label>
            <select className="input" value={form.document_type_id} onChange={set('document_type_id')}>
              {types.map((dt) => (
                <option key={dt.id} value={dt.id}>{trDb(dt.name)}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="label">{t('admin.formatVariants.fieldCountry')}</label>
            <select className="input" value={form.country} onChange={set('country')}>
              <option value="">{t('admin.formatVariants.allCountries')}</option>
              {countries.map((c) => (
                <option key={c.name} value={c.name}>{c.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="label">{t('admin.formatVariants.fieldInstitution')}</label>
            <select className="input" value={form.institution_kind} onChange={set('institution_kind')}>
              {INSTITUTION_KINDS.map((k) => (
                <option key={k} value={k}>{trDb(`conf:${k}`)}</option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label className="label">{t('admin.formatVariants.fieldRecipient')}</label>
          <input className="input" value={form.recipient} onChange={set('recipient')} placeholder={t('admin.formatVariants.recipientPlaceholder')} />
        </div>
        <div>
          <label className="label">{t('admin.formatVariants.fieldClosing')}</label>
          <input className="input" value={form.closing} onChange={set('closing')} placeholder={t('admin.formatVariants.closingPlaceholder')} />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label">{t('admin.formatVariants.fieldMentions')}</label>
            <textarea className="input min-h-[90px]" value={form.required_mentions} onChange={set('required_mentions')} placeholder={t('admin.formatVariants.mentionsPlaceholder')} />
          </div>
          <div>
            <label className="label">{t('admin.formatVariants.fieldAttachments')}</label>
            <textarea className="input min-h-[90px]" value={form.attachments} onChange={set('attachments')} placeholder={t('admin.formatVariants.attachmentsPlaceholder')} />
          </div>
        </div>
        <div>
          <label className="label">{t('admin.formatVariants.fieldSource')}</label>
          <input className="input" value={form.source_url} onChange={set('source_url')} placeholder="https://…" />
        </div>
        <div>
          <label className="label">{t('admin.formatVariants.fieldNotes')}</label>
          <input className="input" value={form.notes} onChange={set('notes')} />
        </div>

        <div className="flex flex-wrap gap-6">
          <label className="flex cursor-pointer items-center gap-2.5 text-sm font-medium text-ink">
            <input type="checkbox" checked={form.verified} onChange={(e) => setForm((f) => ({ ...f, verified: e.target.checked }))} className="h-4 w-4 accent-forest-700" />
            {t('admin.formatVariants.verified')}
          </label>
          <label className="flex cursor-pointer items-center gap-2.5 text-sm font-medium text-ink">
            <input type="checkbox" checked={form.is_active} onChange={(e) => setForm((f) => ({ ...f, is_active: e.target.checked }))} className="h-4 w-4 accent-forest-700" />
            {t('admin.formatVariants.active')}
          </label>
        </div>
        <p className="rounded-xl bg-sand-100/80 px-4 py-3 text-xs leading-relaxed text-ink/55">{t('admin.formatVariants.verifiedHint')}</p>

        <div className="flex justify-end gap-3 border-t border-ink/5 pt-4">
          <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
          <Button onClick={save} loading={saving}>{t('common.save')}</Button>
        </div>
      </div>
    </Modal>
  );
}
