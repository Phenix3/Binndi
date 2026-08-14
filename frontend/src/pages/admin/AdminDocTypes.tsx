import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus, Loader2, Trash2, GripVertical, Pencil, FileType2, Printer, RotateCcw, ChevronUp, ChevronDown } from 'lucide-react';
import { api } from '../../lib/api';
import { useToast } from '../../components/ui/Toast';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { trDb, trDbCat, trDbDesc } from '../../lib/trDb';
import { REGIONS } from './constants';
import { normalizeTemplateConfig, PRESET_ORDERS } from '../../lib/templateConfig';
import type { BlockKind } from '../../lib/sections';
import type { Agent, DocumentType, FieldConfig, TemplateConfig } from '../../lib/types';

interface AdminDocType extends DocumentType {
  system_prompt: string;
  output_format: 'markdown' | 'plain';
  writer_agent_id: number | null;
  reviewer_agent_id: number | null;
  localizer_agent_id: number | null;
}

export default function AdminDocTypes() {
  const { t } = useTranslation();
  const [types, setTypes] = useState<AdminDocType[] | null>(null);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [editing, setEditing] = useState<AdminDocType | null>(null);
  const [creating, setCreating] = useState(false);
  const { push } = useToast();

  const load = useCallback(() => {
    api.get<{ document_types: AdminDocType[] }>('/api/admin/document-types').then((d) => setTypes(d.document_types)).catch(() => setTypes([]));
    api.get<{ agents: Agent[] }>('/api/admin/agents').then((d) => setAgents(d.agents)).catch(() => setAgents([]));
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const toggleActive = async (dt: AdminDocType) => {
    await api.patch(`/api/admin/document-types/${dt.id}`, { is_active: !dt.is_active });
    push('success', dt.is_active ? t('admin.docTypes.deactivated') : t('admin.docTypes.activated'));
    load();
  };

  const onSaved = () => {
    setEditing(null);
    setCreating(false);
    load();
  };

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-semibold text-forest-900">{t('admin.docTypes.title')}</h1>
          <p className="mt-1 text-sm text-ink/50">{t('admin.docTypes.subtitle')}</p>
        </div>
        <Button variant="accent" onClick={() => setCreating(true)}>
          <Plus size={16} /> {t('admin.docTypes.newType')}
        </Button>
      </div>

      <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {types === null && <div className="col-span-full flex justify-center py-14"><Loader2 className="animate-spin text-forest-700" /></div>}
        {types !== null && types.length === 0 && (
          <div className="col-span-full card p-10 text-center text-sm text-ink/45">{t('admin.docTypes.noTypes')}</div>
        )}
        {types?.map((dt) => (
          <div key={dt.id} className={`card p-5 ${!dt.is_active ? 'opacity-60' : ''}`}>
            <div className="flex items-start justify-between">
              <span className="grid h-11 w-11 place-items-center rounded-xl bg-forest-100 text-xl">{dt.icon}</span>
              <button onClick={() => setEditing(dt)} className="rounded-lg p-2 text-ink/40 transition hover:bg-forest-100 hover:text-forest-700">
                <Pencil size={16} />
              </button>
            </div>
            <h3 className="mt-3 font-semibold text-forest-900">{trDb(dt.name)}</h3>
            <p className="mt-1 line-clamp-2 text-sm text-ink/50">{trDbDesc(dt.name)}</p>
            <div className="mt-3 flex flex-wrap gap-1.5">
              <span className="badge bg-gold-400/15 text-gold-600">{dt.credits_cost} {t('common.credits_short')}</span>
              <span className="badge bg-forest-100 text-forest-700">{dt.fields.length} {t('admin.docTypes.fieldsCount')}</span>
              <span className="badge bg-sand-200 text-ink/60">{trDbCat(dt.category)}</span>
            </div>
            <div className="mt-4 flex items-center justify-between border-t border-ink/5 pt-3">
              <button onClick={() => toggleActive(dt)} className={`badge cursor-pointer transition hover:opacity-80 ${dt.is_active ? 'bg-forest-100 text-forest-700' : 'bg-red-100 text-red-700'}`}>
                {dt.is_active ? t('admin.docTypes.activeLabel') : t('common.inactive')}
              </button>
              <span className="text-xs text-ink/35">slug: {dt.slug}</span>
            </div>
          </div>
        ))}
      </div>

      {(editing || creating) && (
        <DocTypeModal
          docType={editing}
          agents={agents}
          onClose={() => { setEditing(null); setCreating(false); }}
          onSaved={onSaved}
        />
      )}
    </div>
  );
}

function DocTypeModal({
  docType,
  agents,
  onClose,
  onSaved,
}: {
  docType: AdminDocType | null;
  agents: Agent[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useTranslation();
  const { push } = useToast();
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    name: docType?.name ?? '',
    slug: docType?.slug ?? '',
    description: docType?.description ?? '',
    category: docType?.category ?? 'Administratif',
    icon: docType?.icon ?? '📄',
    credits_cost: String(docType?.credits_cost ?? 3),
    output_format: (docType?.output_format ?? 'markdown') as 'markdown' | 'plain',
    template: (docType?.template ?? 'letter') as 'letter' | 'generic',
    language: docType?.language ?? 'fr',
    system_prompt: docType?.system_prompt ?? '',
    regions: docType?.regions ?? REGIONS.map((r) => r.code),
    writer_agent_id: docType?.writer_agent_id ?? null,
    reviewer_agent_id: docType?.reviewer_agent_id ?? null,
    localizer_agent_id: docType?.localizer_agent_id ?? null,
  });
  const [fields, setFields] = useState<FieldConfig[]>(docType?.fields ?? []);
  const [fieldDraft, setFieldDraft] = useState<FieldConfig & { optionsText?: string }>({ name: '', label: '', type: 'text', required: false, optionsText: '' });
  const [is_active, setIsActive] = useState(docType?.is_active ?? true);
  const [config, setConfig] = useState<TemplateConfig>(() =>
    normalizeTemplateConfig(docType?.template_config, docType?.template ?? 'letter')
  );

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  // Changement de gabarit : ré-applique les défauts de mise en page du gabarit choisi.
  const onTemplateChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const next = e.target.value as 'letter' | 'generic';
    setForm((f) => ({ ...f, template: next }));
    setConfig((c) => normalizeTemplateConfig(c, next));
  };

  const moveBlock = (kind: BlockKind, dir: -1 | 1) => {
    setConfig((c) => {
      const idx = c.block_order.indexOf(kind);
      const target = idx + dir;
      if (idx < 0 || target < 0 || target >= c.block_order.length) return c;
      const order = [...c.block_order];
      [order[idx], order[target]] = [order[target], order[idx]];
      return { ...c, block_order: order };
    });
  };

  const currentPreset: 'date_top' | 'date_bottom' | 'custom' =
    PRESET_ORDERS.date_top.every((k, i) => config.block_order[i] === k)
      ? 'date_top'
      : PRESET_ORDERS.date_bottom.every((k, i) => config.block_order[i] === k)
        ? 'date_bottom'
        : 'custom';

  const toggleRegion = (code: string) => {
    setForm((f) => ({
      ...f,
      regions: f.regions.includes(code) ? f.regions.filter((r) => r !== code) : [...f.regions, code],
    }));
  };

  const addField = () => {
    const name = fieldDraft.name.trim().toLowerCase().replace(/[^a-z0-9_]/g, '_');
    if (!name || !fieldDraft.label.trim()) {
      push('error', t('admin.docTypes.needNameLabel'));
      return;
    }
    if (fields.some((f) => f.name === name)) {
      push('error', t('admin.docTypes.duplicateName'));
      return;
    }
    const options = (fieldDraft.optionsText ?? '')
      .split(',')
      .map((o) => o.trim())
      .filter(Boolean)
      .map((o) => ({ label: o, value: o.toLowerCase().replace(/[^a-z0-9_]/g, '_') }));
    const field: FieldConfig = { name, label: fieldDraft.label, type: fieldDraft.type, required: fieldDraft.required };
    if (options.length > 0) field.options = options;
    setFields((prev) => [...prev, field]);
    setFieldDraft({ name: '', label: '', type: 'text', required: false, optionsText: '' });
  };

  const removeField = (name: string) => setFields((prev) => prev.filter((f) => f.name !== name));

  const save = async () => {
    setSaving(true);
    try {
      const payload = {
        ...form,
        credits_cost: Number(form.credits_cost) || 0,
        fields,
        is_active,
        template_config: {
          ...config,
          block_order: form.template === 'generic' ? ['body'] : config.block_order,
        },
        writer_agent_id: form.writer_agent_id || null,
        reviewer_agent_id: form.reviewer_agent_id || null,
        localizer_agent_id: form.localizer_agent_id || null,
      };
      if (docType) {
        await api.patch(`/api/admin/document-types/${docType.id}`, payload);
        push('success', t('admin.docTypes.updated'));
      } else {
        await api.post('/api/admin/document-types', payload);
        push('success', t('admin.docTypes.created'));
      }
      onSaved();
    } catch (err) {
      push('error', (err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open onClose={onClose} title={docType ? `${t('admin.docTypes.modalTitleEdit')} — ${docType.name}` : t('admin.docTypes.modalTitleNew')} wide>
      <div className="space-y-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label">{t('admin.docTypes.fieldName')} *</label>
            <input className="input" value={form.name} onChange={set('name')} />
          </div>
          <div>
            <label className="label">{t('admin.docTypes.fieldSlug')} *</label>
            <input className="input" value={form.slug} onChange={set('slug')} placeholder={t('admin.docTypes.slugPlaceholder')} />
          </div>
          <div>
            <label className="label">{t('admin.docTypes.fieldCategory')}</label>
            <input className="input" value={form.category} onChange={set('category')} placeholder={t('admin.docTypes.categoryPlaceholder')} />
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div>
              <label className="label">{t('admin.docTypes.fieldIcon')}</label>
              <input className="input" value={form.icon} onChange={set('icon')} />
            </div>
            <div>
              <label className="label">{t('admin.docTypes.fieldCost')}</label>
              <input className="input" type="number" value={form.credits_cost} onChange={set('credits_cost')} />
            </div>
            <div>
              <label className="label">{t('admin.docTypes.fieldFormat')}</label>
              <select className="input" value={form.output_format} onChange={set('output_format')}>
                <option value="markdown">{t('admin.docTypes.formatMarkdown')}</option>
                <option value="plain">{t('admin.docTypes.formatPlain')}</option>
              </select>
            </div>
            <div>
              <label className="label">{t('admin.docTypes.fieldTemplate')}</label>
              <select className="input" value={form.template} onChange={onTemplateChange}>
                <option value="letter">{t('admin.docTypes.templateLetter')}</option>
                <option value="generic">{t('admin.docTypes.templateGeneric')}</option>
              </select>
            </div>
          </div>
        </div>

        <div className="rounded-2xl border border-ink/10 p-4">
          <p className="mb-1 flex items-center gap-2 text-sm font-bold text-forest-900">
            <Printer size={16} /> {t('admin.docTypes.layoutTitle')}
          </p>
          <p className="mb-4 text-xs text-ink/45">{t('admin.docTypes.layoutHint')}</p>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <label className="label">{t('admin.docTypes.fontFamily')}</label>
              <select
                className="input"
                value={config.font.family}
                onChange={(e) =>
                  setConfig((c) => ({ ...c, font: { ...c.font, family: e.target.value as TemplateConfig['font']['family'] } }))
                }
              >
                <option value="serif">{t('admin.docTypes.fontSerif')}</option>
                <option value="sans">{t('admin.docTypes.fontSans')}</option>
              </select>
            </div>
            <div>
              <label className="label">{t('admin.docTypes.fontSize')}</label>
              <input
                className="input"
                type="number"
                min={8}
                max={24}
                value={config.font.size}
                onChange={(e) =>
                  setConfig((c) => ({ ...c, font: { ...c.font, size: Number(e.target.value) || c.font.size } }))
                }
              />
            </div>
            <div>
              <label className="label">{t('admin.docTypes.lineHeight')}</label>
              <input
                className="input"
                type="number"
                min={1}
                max={2.5}
                step={0.1}
                value={config.font.line_height}
                onChange={(e) =>
                  setConfig((c) => ({
                    ...c,
                    font: { ...c.font, line_height: Number(e.target.value) || c.font.line_height },
                  }))
                }
              />
            </div>
            <div className="flex items-end">
              <Button variant="soft" size="sm" onClick={() => setConfig(normalizeTemplateConfig({}, form.template))}>
                <RotateCcw size={14} /> {t('admin.docTypes.resetLayout')}
              </Button>
            </div>
          </div>

          {form.template === 'letter' && (
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <div>
                <label className="label">{t('admin.docTypes.blockOrder')}</label>
                <select
                  className="input"
                  value={currentPreset}
                  onChange={(e) => {
                    const preset = e.target.value;
                    if (preset !== 'custom') setConfig((c) => ({ ...c, block_order: [...PRESET_ORDERS[preset]] }));
                  }}
                >
                  <option value="date_top">{t('admin.docTypes.presetDateTop')}</option>
                  <option value="date_bottom">{t('admin.docTypes.presetDateBottom')}</option>
                  <option value="custom">{t('admin.docTypes.presetCustom')}</option>
                </select>
                <div className="mt-2 space-y-1.5">
                  {config.block_order.map((kind, i) => (
                    <div key={kind} className="flex items-center gap-2 rounded-lg bg-sand-100/70 px-3 py-1.5 text-sm">
                      <span className="flex-1 text-ink/70">{t(`admin.docTypes.block${kind.charAt(0).toUpperCase()}${kind.slice(1)}`)}</span>
                      <button
                        type="button"
                        disabled={i === 0}
                        onClick={() => moveBlock(kind, -1)}
                        className="rounded-md p-1 text-ink/35 transition hover:bg-forest-100 hover:text-forest-700 disabled:opacity-30 disabled:hover:bg-transparent"
                        title={t('admin.docTypes.moveUp')}
                      >
                        <ChevronUp size={14} />
                      </button>
                      <button
                        type="button"
                        disabled={i === config.block_order.length - 1}
                        onClick={() => moveBlock(kind, 1)}
                        className="rounded-md p-1 text-ink/35 transition hover:bg-forest-100 hover:text-forest-700 disabled:opacity-30 disabled:hover:bg-transparent"
                        title={t('admin.docTypes.moveDown')}
                      >
                        <ChevronDown size={14} />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
              <div>
                <label className="label">{t('admin.docTypes.margins')}</label>
                <div className="grid grid-cols-2 gap-3">
                  {(['top', 'bottom', 'left', 'right'] as const).map((k) => (
                    <div key={k}>
                      <label className="label">{t(`admin.docTypes.margin${k.charAt(0).toUpperCase()}${k.slice(1)}`)}</label>
                      <input
                        className="input"
                        type="number"
                        min={5}
                        max={60}
                        value={config.margins_mm[k]}
                        onChange={(e) =>
                          setConfig((c) => ({
                            ...c,
                            margins_mm: { ...c.margins_mm, [k]: Number(e.target.value) || c.margins_mm[k] },
                          }))
                        }
                      />
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>

        <div>
          <label className="label">{t('admin.docTypes.fieldDescription')}</label>
          <input className="input" value={form.description} onChange={set('description')} placeholder={t('admin.docTypes.descriptionPlaceholder')} />
        </div>

        <div>
          <label className="label">{t('admin.docTypes.fieldRegions')}</label>
          <div className="flex flex-wrap gap-2">
            {REGIONS.map((r) => (
              <button
                key={r.code}
                type="button"
                onClick={() => toggleRegion(r.code)}
                className={`rounded-full border px-3.5 py-1.5 text-xs font-semibold transition ${form.regions.includes(r.code) ? 'border-forest-700 bg-forest-800 text-sand-50' : 'border-ink/10 bg-white text-ink/55 hover:border-forest-600/40'}`}
              >
                {trDb(r.name)}
              </button>
            ))}
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-3">
          <div>
            <label className="label">{t('admin.docTypes.fieldWriterAgent')}</label>
            <select className="input" value={form.writer_agent_id ?? ''} onChange={(e) => setForm((f) => ({ ...f, writer_agent_id: e.target.value ? Number(e.target.value) : null }))}>
              <option value="">{t('admin.docTypes.defaultOption')}</option>
              {agents.filter((a) => a.role === 'writer').map((a) => (
                <option key={a.id} value={a.id}>{a.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="label">{t('admin.docTypes.fieldLocalizerAgent')}</label>
            <select className="input" value={form.localizer_agent_id ?? ''} onChange={(e) => setForm((f) => ({ ...f, localizer_agent_id: e.target.value ? Number(e.target.value) : null }))}>
              <option value="">{t('admin.docTypes.noneOption')}</option>
              {agents.filter((a) => a.role === 'localizer').map((a) => (
                <option key={a.id} value={a.id}>{a.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="label">{t('admin.docTypes.fieldReviewerAgent')}</label>
            <select className="input" value={form.reviewer_agent_id ?? ''} onChange={(e) => setForm((f) => ({ ...f, reviewer_agent_id: e.target.value ? Number(e.target.value) : null }))}>
              <option value="">{t('admin.docTypes.noneOption')}</option>
              {agents.filter((a) => a.role === 'reviewer').map((a) => (
                <option key={a.id} value={a.id}>{a.name}</option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label className="label">{t('admin.docTypes.fieldSystemPrompt')}</label>
          <textarea className="input min-h-[110px]" value={form.system_prompt} onChange={set('system_prompt')} placeholder={t('admin.docTypes.systemPromptPlaceholder')} />
        </div>

        <div className="rounded-2xl border border-ink/10 p-4">
          <p className="mb-3 flex items-center gap-2 text-sm font-bold text-forest-900">
            <FileType2 size={16} /> {t('admin.docTypes.formFields')}
          </p>
          {fields.length > 0 && (
            <div className="mb-3 space-y-2">
              {fields.map((f) => (
                <div key={f.name} className="flex items-center gap-3 rounded-xl bg-sand-100/70 px-3 py-2.5">
                  <GripVertical size={16} className="text-ink/25" />
                  <div className="flex-1">
                    <p className="text-sm font-semibold text-ink">{f.label} {f.required && <span className="text-clay-500">*</span>}</p>
                    <p className="text-xs text-ink/45">{f.name} · {f.type}{f.options?.length ? ` · ${t('admin.docTypes.optionsCount', { count: f.options.length })}` : ''}</p>
                  </div>
                  <button onClick={() => removeField(f.name)} className="rounded-lg p-1.5 text-ink/35 hover:bg-red-50 hover:text-red-600">
                    <Trash2 size={15} />
                  </button>
                </div>
              ))}
            </div>
          )}
          <div className="grid gap-3 sm:grid-cols-[1fr_1fr_130px_100px_auto]">
            <input className="input" placeholder={t('admin.docTypes.fieldNamePlaceholder')} value={fieldDraft.name} onChange={(e) => setFieldDraft((f) => ({ ...f, name: e.target.value }))} />
            <input className="input" placeholder={t('admin.docTypes.fieldLabelPlaceholder')} value={fieldDraft.label} onChange={(e) => setFieldDraft((f) => ({ ...f, label: e.target.value }))} />
            <select className="input" value={fieldDraft.type} onChange={(e) => setFieldDraft((f) => ({ ...f, type: e.target.value as FieldConfig['type'] }))}>
              <option value="text">{t('admin.docTypes.typeText')}</option>
              <option value="textarea">{t('admin.docTypes.typeTextarea')}</option>
              <option value="select">{t('admin.docTypes.typeSelect')}</option>
              <option value="date">{t('admin.docTypes.typeDate')}</option>
              <option value="number">{t('admin.docTypes.typeNumber')}</option>
            </select>
            <label className="flex cursor-pointer items-center gap-2 text-sm text-ink/60">
              <input type="checkbox" checked={fieldDraft.required} onChange={(e) => setFieldDraft((f) => ({ ...f, required: e.target.checked }))} className="h-4 w-4 accent-forest-700" />
              {t('admin.docTypes.fieldRequired')}
            </label>
            <Button variant="soft" size="sm" onClick={addField}><Plus size={15} /> {t('common.add')}</Button>
          </div>
          {fieldDraft.type === 'select' && (
            <input
              className="input mt-3"
              placeholder={t('admin.docTypes.optionsPlaceholder')}
              value={fieldDraft.optionsText ?? ''}
              onChange={(e) => setFieldDraft((f) => ({ ...f, optionsText: e.target.value }))}
            />
          )}
        </div>

        <label className="flex cursor-pointer items-center gap-2.5 text-sm font-medium text-ink">
          <input type="checkbox" checked={is_active} onChange={(e) => setIsActive(e.target.checked)} className="h-4 w-4 accent-forest-700" />
          {t('admin.docTypes.activeLabel')}
        </label>

        <div className="flex justify-end gap-3 border-t border-ink/5 pt-4">
          <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
          <Button onClick={save} loading={saving}>{t('common.save')}</Button>
        </div>
      </div>
    </Modal>
  );
}
