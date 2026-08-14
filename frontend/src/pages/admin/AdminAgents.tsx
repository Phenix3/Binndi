import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus, Loader2, Pencil, Bot } from 'lucide-react';
import { api } from '../../lib/api';
import { useToast } from '../../components/ui/Toast';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { trDb, trDbDesc } from '../../lib/trDb';
import { AGENT_ROLES } from './constants';
import type { Agent, Provider } from '../../lib/types';

export default function AdminAgents() {
  const { t } = useTranslation();
  const [agents, setAgents] = useState<Agent[] | null>(null);
  const [providers, setProviders] = useState<Provider[]>([]);
  const [editing, setEditing] = useState<Agent | null>(null);
  const [creating, setCreating] = useState(false);
  const { push } = useToast();

  const load = useCallback(() => {
    api.get<{ agents: Agent[] }>('/api/admin/agents').then((d) => setAgents(d.agents)).catch(() => setAgents([]));
    api.get<{ providers: Provider[] }>('/api/admin/providers').then((d) => setProviders(d.providers)).catch(() => setProviders([]));
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const toggleActive = async (a: Agent) => {
    await api.patch(`/api/admin/agents/${a.id}`, { is_active: !a.is_active });
    push('success', a.is_active ? t('admin.agents.deactivated') : t('admin.agents.activated'));
    load();
  };

  const roleLabel = (r: string) => trDb(AGENT_ROLES.find((x) => x.value === r)?.label ?? r);

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-semibold text-forest-900">{t('admin.agents.title')}</h1>
          <p className="mt-1 text-sm text-ink/50">{t('admin.agents.subtitle')}</p>
        </div>
        <Button variant="accent" onClick={() => setCreating(true)}>
          <Plus size={16} /> {t('admin.agents.newAgent')}
        </Button>
      </div>

      <div className="mt-6 grid gap-4 lg:grid-cols-2">
        {agents === null && <div className="col-span-full flex justify-center py-14"><Loader2 className="animate-spin text-forest-700" /></div>}
        {agents?.map((a) => (
          <div key={a.id} className={`card p-5 ${!a.is_active ? 'opacity-60' : ''}`}>
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <span className="grid h-11 w-11 place-items-center rounded-xl bg-forest-800 text-white"><Bot size={20} /></span>
                <div>
                  <h3 className="font-semibold text-forest-900">{a.name}</h3>
                  <p className="text-xs text-ink/45">{roleLabel(a.role)} · {a.model || a.provider_name || t('admin.agents.defaultModel')}</p>
                </div>
              </div>
              <button onClick={() => setEditing(a)} className="rounded-lg p-2 text-ink/40 hover:bg-forest-100 hover:text-forest-700">
                <Pencil size={16} />
              </button>
            </div>
            <p className="mt-3 line-clamp-2 text-sm text-ink/55">{trDbDesc(a.name)}</p>
            <div className="mt-3 flex flex-wrap gap-1.5 text-xs">
              <span className="badge bg-forest-100 text-forest-700">T° {a.temperature}</span>
              <span className="badge bg-sand-200 text-ink/60">{a.max_tokens} tokens</span>
              {a.provider_name && <span className="badge bg-gold-400/15 text-gold-600">{a.provider_name}</span>}
            </div>
            <div className="mt-3 flex justify-end">
              <button onClick={() => toggleActive(a)} className={`badge cursor-pointer ${a.is_active ? 'bg-forest-100 text-forest-700' : 'bg-red-100 text-red-700'}`}>
                {a.is_active ? t('admin.agents.activeLabel') : t('common.inactive')}
              </button>
            </div>
          </div>
        ))}
      </div>

      {(editing || creating) && (
        <AgentModal
          agent={editing}
          providers={providers}
          onClose={() => { setEditing(null); setCreating(false); }}
          onSaved={() => { setEditing(null); setCreating(false); load(); }}
        />
      )}
    </div>
  );
}

function AgentModal({
  agent,
  providers,
  onClose,
  onSaved,
}: {
  agent: Agent | null;
  providers: Provider[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useTranslation();
  const { push } = useToast();
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    name: agent?.name ?? '',
    slug: agent?.slug ?? '',
    description: agent?.description ?? '',
    role: agent?.role ?? 'writer',
    system_prompt: agent?.system_prompt ?? '',
    provider_id: agent?.provider_id ? String(agent.provider_id) : '',
    model: agent?.model ?? '',
    temperature: String(agent?.temperature ?? 0.7),
    max_tokens: String(agent?.max_tokens ?? 2048),
    is_active: agent?.is_active ?? true,
  });

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  const save = async () => {
    setSaving(true);
    try {
      const payload = {
        name: form.name,
        slug: form.slug,
        description: form.description,
        role: form.role,
        system_prompt: form.system_prompt,
        provider_id: form.provider_id ? Number(form.provider_id) : null,
        model: form.model || null,
        temperature: Number(form.temperature) || 0.7,
        max_tokens: Number(form.max_tokens) || 2048,
        is_active: form.is_active,
      };
      if (agent) {
        await api.patch(`/api/admin/agents/${agent.id}`, payload);
        push('success', t('admin.agents.updated'));
      } else {
        await api.post('/api/admin/agents', payload);
        push('success', t('admin.agents.created'));
      }
      onSaved();
    } catch (err) {
      push('error', (err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open onClose={onClose} title={agent ? `${t('admin.agents.modalTitleEdit')} — ${agent.name}` : t('admin.agents.modalTitleNew')} wide>
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label">{t('admin.agents.fieldName')} *</label>
            <input className="input" value={form.name} onChange={set('name')} placeholder={t('admin.agents.namePlaceholder')} />
          </div>
          <div>
            <label className="label">{t('admin.agents.fieldSlug')} *</label>
            <input className="input" value={form.slug} onChange={set('slug')} placeholder={t('admin.agents.slugPlaceholder')} />
          </div>
          <div>
            <label className="label">{t('admin.agents.fieldRole')}</label>
            <select className="input" value={form.role} onChange={set('role')}>
              {AGENT_ROLES.map((r) => <option key={r.value} value={r.value}>{trDb(r.label)}</option>)}
            </select>
          </div>
          <div>
            <label className="label">{t('admin.agents.fieldDescription')}</label>
            <input className="input" value={form.description} onChange={set('description')} />
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-3">
          <div>
            <label className="label">{t('admin.agents.fieldProvider')}</label>
            <select className="input" value={form.provider_id} onChange={set('provider_id')}>
              <option value="">{t('admin.agents.defaultModel')}</option>
              {providers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
          <div>
            <label className="label">{t('admin.agents.fieldModel')}</label>
            <input className="input" value={form.model} onChange={set('model')} placeholder={t('admin.agents.modelPlaceholder')} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label">{t('admin.agents.fieldTemperature')}</label>
              <input className="input" type="number" step="0.1" min="0" max="2" value={form.temperature} onChange={set('temperature')} />
            </div>
            <div>
              <label className="label">{t('admin.agents.fieldMaxTokens')}</label>
              <input className="input" type="number" value={form.max_tokens} onChange={set('max_tokens')} />
            </div>
          </div>
        </div>

        <div>
          <label className="label">{t('admin.agents.fieldSystemPrompt')}</label>
          <textarea className="input min-h-[160px]" value={form.system_prompt} onChange={set('system_prompt')} placeholder={t('admin.agents.systemPromptPlaceholder')} />
        </div>

        <label className="flex cursor-pointer items-center gap-2.5 text-sm font-medium text-ink">
          <input type="checkbox" checked={form.is_active} onChange={(e) => setForm((f) => ({ ...f, is_active: e.target.checked }))} className="h-4 w-4 accent-forest-700" />
          {t('admin.agents.activeLabel')}
        </label>

        <div className="flex justify-end gap-3 border-t border-ink/5 pt-4">
          <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
          <Button onClick={save} loading={saving}>{t('common.save')}</Button>
        </div>
      </div>
    </Modal>
  );
}
