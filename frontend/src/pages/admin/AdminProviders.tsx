import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus, Loader2, Pencil, Cable, KeyRound, CheckCircle2 } from 'lucide-react';
import { api } from '../../lib/api';
import { useToast } from '../../components/ui/Toast';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { trDb } from '../../lib/trDb';
import { PROVIDER_TYPES } from './constants';
import type { Provider } from '../../lib/types';

export default function AdminProviders() {
  const { t } = useTranslation();
  const [providers, setProviders] = useState<Provider[] | null>(null);
  const [suggestions, setSuggestions] = useState<{ openai: string[]; anthropic: string[] }>({ openai: [], anthropic: [] });
  const [editing, setEditing] = useState<Provider | null>(null);
  const [creating, setCreating] = useState(false);
  const { push } = useToast();

  const load = useCallback(() => {
    api.get<{ providers: Provider[]; model_suggestions: { openai: string[]; anthropic: string[] } }>('/api/admin/providers')
      .then((d) => {
        setProviders(d.providers);
        setSuggestions(d.model_suggestions);
      })
      .catch(() => setProviders([]));
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const toggleActive = async (p: Provider) => {
    await api.patch(`/api/admin/providers/${p.id}`, { is_active: !p.is_active });
    push('success', p.is_active ? t('admin.providers.deactivated') : t('admin.providers.activated'));
    load();
  };

  const typeLabel = (type: string) => trDb(PROVIDER_TYPES.find((x) => x.value === type)?.label ?? type);

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-semibold text-forest-900">{t('admin.providers.title')}</h1>
          <p className="mt-1 text-sm text-ink/50">{t('admin.providers.subtitle')}</p>
        </div>
        <Button variant="accent" onClick={() => setCreating(true)}>
          <Plus size={16} /> {t('admin.providers.add')}
        </Button>
      </div>

      <div className="mt-6 grid gap-4 lg:grid-cols-2">
        {providers === null && <div className="col-span-full flex justify-center py-14"><Loader2 className="animate-spin text-forest-700" /></div>}
        {providers?.map((p) => (
          <div key={p.id} className={`card p-5 ${!p.is_active ? 'opacity-60' : ''}`}>
            <div className="flex items-start justify-between">
              <div className="flex items-center gap-3">
                <span className="grid h-11 w-11 place-items-center rounded-xl bg-forest-800 text-white"><Cable size={20} /></span>
                <div>
                  <h3 className="font-semibold text-forest-900">{p.name}</h3>
                  <p className="text-xs text-ink/45">{typeLabel(p.type)} · {p.default_model}</p>
                </div>
              </div>
              <button onClick={() => setEditing(p)} className="rounded-lg p-2 text-ink/40 hover:bg-forest-100 hover:text-forest-700">
                <Pencil size={16} />
              </button>
            </div>
            <div className="mt-4 flex flex-wrap items-center gap-2 text-xs">
              {p.base_url && <span className="badge bg-sand-100 text-ink/60">{p.base_url}</span>}
              <span className={`badge ${p.has_key ? 'bg-forest-100 text-forest-700' : 'bg-red-50 text-red-600'}`}>
                {p.has_key ? <><CheckCircle2 size={12} /> {t('admin.providers.keyConfigured')}</> : <><KeyRound size={12} /> {t('admin.providers.keyMissing')}</>}
              </span>
              <button onClick={() => toggleActive(p)} className={`badge cursor-pointer ${p.is_active ? 'bg-forest-100 text-forest-700' : 'bg-red-100 text-red-700'}`}>
                {p.is_active ? t('admin.providers.activeLabel') : t('common.inactive')}
              </button>
            </div>
          </div>
        ))}
      </div>

      {(editing || creating) && (
        <ProviderModal
          provider={editing}
          suggestions={suggestions}
          onClose={() => { setEditing(null); setCreating(false); }}
          onSaved={() => { setEditing(null); setCreating(false); load(); }}
        />
      )}
    </div>
  );
}

function ProviderModal({
  provider,
  suggestions,
  onClose,
  onSaved,
}: {
  provider: Provider | null;
  suggestions: { openai: string[]; anthropic: string[] };
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useTranslation();
  const { push } = useToast();
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    name: provider?.name ?? '',
    type: provider?.type ?? 'openai' as 'openai' | 'anthropic',
    base_url: provider?.base_url ?? '',
    api_key: '',
    default_model: provider?.default_model ?? 'gpt-4o-mini',
    is_active: provider?.is_active ?? false,
  });

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  const models = suggestions[form.type] ?? [];

  const save = async () => {
    setSaving(true);
    try {
      const payload: Record<string, unknown> = {
        name: form.name,
        type: form.type,
        default_model: form.default_model,
        is_active: form.is_active,
      };
      if (form.type === 'openai') payload.base_url = form.base_url || 'https://api.openai.com/v1';
      if (form.api_key) payload.api_key = form.api_key;
      if (provider) {
        await api.patch(`/api/admin/providers/${provider.id}`, payload);
        push('success', t('admin.providers.updated'));
      } else {
        payload.api_key = form.api_key;
        await api.post('/api/admin/providers', payload);
        push('success', t('admin.providers.created'));
      }
      onSaved();
    } catch (err) {
      push('error', (err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open onClose={onClose} title={provider ? `${t('admin.providers.modalTitleEdit')} — ${provider.name}` : t('admin.providers.modalTitleNew')} wide>
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label">{t('admin.providers.fieldName')} *</label>
            <input className="input" value={form.name} onChange={set('name')} placeholder={t('admin.providers.namePlaceholder')} />
          </div>
          <div>
            <label className="label">{t('admin.providers.fieldType')}</label>
            <select className="input" value={form.type} onChange={(e) => setForm((f) => ({ ...f, type: e.target.value as 'openai' | 'anthropic' }))}>
              {PROVIDER_TYPES.map((pt) => <option key={pt.value} value={pt.value}>{trDb(pt.label)}</option>)}
            </select>
          </div>
        </div>

        {form.type === 'openai' && (
          <div>
            <label className="label">{t('admin.providers.fieldBaseUrl')}</label>
            <input className="input" value={form.base_url} onChange={set('base_url')} placeholder="https://api.openai.com/v1" />
            <p className="mt-1 text-xs text-ink/45">{t('admin.providers.baseUrlHint')}</p>
          </div>
        )}

        <div>
          <label className="label">{provider ? t('admin.providers.apiKeyNew') : t('admin.providers.fieldApiKey')}</label>
          <input className="input" type="password" value={form.api_key} onChange={set('api_key')} placeholder="sk-…" autoComplete="off" />
          <p className="mt-1 text-xs text-ink/45">{t('admin.providers.apiKeyHint')}</p>
        </div>

        <div>
          <label className="label">{t('admin.providers.fieldDefaultModel')}</label>
          <input className="input" list="model-suggestions" value={form.default_model} onChange={set('default_model')} />
          <datalist id="model-suggestions">
            {models.map((m) => <option key={m} value={m} />)}
          </datalist>
        </div>

        <label className="flex cursor-pointer items-center gap-2.5 text-sm font-medium text-ink">
          <input type="checkbox" checked={form.is_active} onChange={(e) => setForm((f) => ({ ...f, is_active: e.target.checked }))} className="h-4 w-4 accent-forest-700" />
          {t('admin.providers.activeLabel')}
        </label>

        <div className="flex justify-end gap-3 border-t border-ink/5 pt-4">
          <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
          <Button onClick={save} loading={saving}>{t('common.save')}</Button>
        </div>
      </div>
    </Modal>
  );
}
