import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { apiTenant, getApiKey, getTenant, clearSession } from '../../lib/apiTenant';
import { useToast } from '../../components/ui/Toast';
import { Plus, Key, Loader2, Search, Copy, Trash2 } from 'lucide-react';
import { Card, CardContent } from '../../components/ui/Card';
import { Button } from '../../components/ui/Button';
import { Field } from '../../components/ui/Field';
import type { TenantApiKey } from '../../lib/types';

export default function TenantApiKeys() {
  const { t } = useTranslation();
  const [keys, setKeys] = useState<TenantApiKey[] | null>(null);
  const [query, setQuery] = useState('');
  const [creating, setCreating] = useState(false);
  const [createName, setCreateName] = useState('');
  const { push } = useToast();

  const load = () =>
    apiTenant
      .get<{ data: TenantApiKey[] }>('/keys')
      .then((d) => setKeys(d.data))
      .catch(() => setKeys([]));

  useEffect(() => {
    load();
  }, []);

  const onCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    try {
      const res = await apiTenant.post<{ key: string; apiKey: TenantApiKey }>('/keys', {
        name: createName || 'Nouvelle clé',
      });
      push('success', t('tenant.apiKeys.created'));
      setCreating(false);
      setCreateName('');
      // Stocker la clé brute pour affichage unique
      if (res.key) {
        (window as any).__afrodocs_new_api_key = res.key;
      }
      load();
    } catch (err: any) {
      push('error', err?.message || t('tenant.apiKeys.createError'));
      setCreating(false);
    }
  };

  const onDelete = async (id: number, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!window.confirm(t('tenant.apiKeys.confirmDelete'))) return;
    try {
      await apiTenant.del(`/keys/${id}`);
      push('success', t('tenant.apiKeys.deleted'));
      load();
    } catch (err) {
      push('error', t('tenant.apiKeys.deleteError'));
    }
  };

  const onCopy = (key: string) => {
    navigator.clipboard.writeText(key);
    push('success', t('tenant.apiKeys.copied'));
  };

  const onLogout = () => {
    clearSession();
    window.location.href = '/tenant/login';
  };

  const filtered = (keys ?? []).filter((k) => k.name.toLowerCase().includes(query.toLowerCase()));
  const rawApiKey = getApiKey();
  const tenant = getTenant();

  return (
    <div className="container-app py-10">
      <div className="flex flex-wrap items-center justify-between gap-4 mb-6">
        <div>
          <p className="text-sm text-ink/50">{t('tenant.apiKeys.eyebrow')}</p>
          <h1 className="mt-1 font-display text-3xl font-semibold text-forest-900">{t('tenant.apiKeys.title')}</h1>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="ghost" onClick={() => setCreating(!creating)}>
            <Plus size={16} /> {creating ? t('common.cancel') : t('tenant.apiKeys.newKey')}
          </Button>
        </div>
      </div>

      {/* Active key banner */}
      {rawApiKey && tenant && (
        <Card className="mb-6 border-forest-200 bg-forest-50/30">
          <CardContent className="p-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div className="flex items-center gap-3">
              <Key size={20} className="text-forest-700" />
              <div>
                <p className="text-sm font-medium text-forest-900">{t('tenant.apiKeys.activeKey')}</p>
                <p className="text-xs text-forest-600">{tenant.name} • {tenant.role}</p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <code className="font-mono text-xs bg-forest-200 px-3 py-1.5 rounded-lg text-forest-900 break-all">
                {rawApiKey}
              </code>
              <button
                onClick={() => onCopy(rawApiKey)}
                className="rounded-lg p-2 text-forest-600 transition hover:bg-forest-100"
                title={t('common.copy')}
              >
                <Copy size={16} />
              </button>
            </div>
          </CardContent>
        </Card>
      )}

      {creating && (
        <Card className="mb-6">
          <CardContent className="p-6">
            <form onSubmit={onCreate} className="grid gap-4 lg:grid-cols-2">
              <Field
                field={{ name: 'name', label: t('tenant.apiKeys.keyName'), type: 'text', required: true, placeholder: t('tenant.apiKeys.keyNamePlaceholder') }}
                value={createName}
                onChange={(v) => setCreateName(v)}
              />
              <Button type="submit" variant="accent" loading={creating} className="col-span-2 lg:col-span-1">
                {t('tenant.apiKeys.create')}
              </Button>
            </form>
          </CardContent>
        </Card>
      )}

      {/* New key display */}
      {(window as any).__afrodocs_new_api_key && (
        <Card className="mb-6 border-accent bg-accent/10">
          <CardContent className="p-6">
            <div className="flex items-center gap-3">
              <Key size={20} className="text-accent" />
              <div>
                <p className="text-sm font-medium text-accent">{t('tenant.apiKeys.newKeyTitle')}</p>
                <p className="text-xs text-accent/60">{t('tenant.apiKeys.newKeyNote')}</p>
              </div>
            </div>
            <div className="mt-4 flex items-center gap-2">
              <code className="font-mono text-xs bg-accent/20 px-3 py-1.5 rounded-lg text-accent break-all">
                {(window as any).__afrodocs_new_api_key}
              </code>
              <button
                onClick={() => {
                  onCopy((window as any).__afrodocs_new_api_key);
                  delete (window as any).__afrodocs_new_api_key;
                }}
                className="rounded-lg p-2 text-accent hover:bg-accent/20"
                title={t('common.copy')}
              >
                <Copy size={16} />
              </button>
              <button
                onClick={() => delete (window as any).__afrodocs_new_api_key}
                className="rounded-lg p-2 text-accent/60 hover:bg-accent/20"
              >
                <Trash2 size={16} />
              </button>
            </div>
          </CardContent>
        </Card>
      )}

      <div className="mt-6 max-w-md">
        <div className="relative">
          <Search size={17} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-ink/30" />
          <input
            className="input pl-10"
            placeholder={t('tenant.apiKeys.search')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
      </div>

      <div className="mt-6">
        {!keys ? (
          <div className="grid place-items-center py-20">
            <Loader2 className="animate-spin text-forest-700" />
          </div>
        ) : filtered.length === 0 ? (
          <div className="card flex flex-col items-center gap-3 px-6 py-16 text-center">
            <span className="grid h-14 w-14 place-items-center rounded-2xl bg-sand-100 text-ink/40">
              <Key size={26} />
            </span>
            <p className="font-display text-lg font-semibold text-forest-900">{t('tenant.apiKeys.noKeys')}</p>
            <Button variant="accent" onClick={() => setCreating(true)} className="mt-1">
              {t('tenant.apiKeys.newKey')}
            </Button>
          </div>
        ) : (
          <div className="card overflow-hidden">
            <table className="table-app w-full">
              <thead>
                <tr className="bg-sand-50/70">
                  <th>{t('tenant.apiKeys.thName')}</th>
                  <th className="hidden md:table-cell">{t('tenant.apiKeys.thPrefix')}</th>
                  <th className="hidden md:table-cell">{t('tenant.apiKeys.thLastUsed')}</th>
                  <th>{t('tenant.apiKeys.thStatus')}</th>
                  <th className="text-right">{t('tenant.apiKeys.thActions')}</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((k) => (
                  <tr key={k.id} className="cursor-pointer">
                    <td>
                      <p className="font-medium text-ink">{k.name}</p>
                    </td>
                    <td className="hidden md:table-cell">
                      <code className="font-mono text-xs text-ink/45">{k.key_prefix}</code>
                    </td>
                    <td className="hidden md:table-cell">
                      <span className="text-xs text-ink/45">{k.last_used_at ?? t('tenant.apiKeys.never')}</span>
                    </td>
                    <td>
                      <span className={`badge ${k.revoked_at ? 'bg-red-100 text-red-700' : 'bg-forest-100 text-forest-700'}`}>
                        {k.revoked_at ? t('tenant.apiKeys.revoked') : t('tenant.apiKeys.active')}
                      </span>
                    </td>
                    <td className="text-right">
                      <div className="flex justify-end gap-1">
                        {!k.revoked_at && (
                          <button
                            title={t('common.revoke')}
                            className="rounded-lg p-2 text-ink/40 transition hover:bg-red-50 hover:text-red-600"
                            onClick={(e) => onDelete(k.id, e)}
                          >
                            <Trash2 size={16} />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="mt-8 pt-8 border-t border-ink/5 text-center">
        <Button variant="ghost" onClick={onLogout} className="text-sm">
          <Key size={16} className="mr-2" /> {t('tenant.apiKeys.logout')}
        </Button>
      </div>
    </div>
  );
}
