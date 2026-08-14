import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus, Loader2, Pencil, Package } from 'lucide-react';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/store';
import { useToast } from '../../components/ui/Toast';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { formatMoney } from '../../lib/money';
import { trDb, trDbBadge, trDbDesc } from '../../lib/trDb';
import type { CreditPackage, Currency } from '../../lib/types';

export default function AdminPackages() {
  const { t } = useTranslation();
  const [packages, setPackages] = useState<CreditPackage[] | null>(null);
  const [editing, setEditing] = useState<CreditPackage | null>(null);
  const [creating, setCreating] = useState(false);
  const [currencyInfo, setCurrencyInfo] = useState<Currency | null>(null);
  const { push } = useToast();
  const { refreshUser } = useAuth();

  const load = useCallback(() => {
    api.get<{ packages: CreditPackage[] }>('/api/admin/packages').then((d) => setPackages(d.packages)).catch(() => setPackages([]));
    api.get<{ settings: { currency_info: Currency | null } }>('/api/admin/settings').then((d) => setCurrencyInfo(d.settings.currency_info)).catch(() => undefined);
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const toggleActive = async (p: CreditPackage) => {
    await api.patch(`/api/admin/packages/${p.id}`, { is_active: !p.is_active });
    push('success', p.is_active ? t('admin.packages.deactivated') : t('admin.packages.activated'));
    load();
    refreshUser();
  };

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-semibold text-forest-900">{t('admin.packages.title')}</h1>
          <p className="mt-1 text-sm text-ink/50">{t('admin.packages.subtitle')}</p>
        </div>
        <Button variant="accent" onClick={() => setCreating(true)}>
          <Plus size={16} /> {t('admin.packages.newPack')}
        </Button>
      </div>

      <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {packages === null && <div className="col-span-full flex justify-center py-14"><Loader2 className="animate-spin text-forest-700" /></div>}
        {packages?.map((p) => (
          <div key={p.id} className={`card relative flex flex-col p-5 ${p.badge ? 'border-clay-500/40' : ''}`}>
            {p.badge && <span className="absolute -top-2.5 right-4 rounded-full bg-clay-500 px-2.5 py-0.5 text-[10px] font-bold uppercase text-white">{trDbBadge(p.badge)}</span>}
            <div className="flex items-center gap-3">
              <span className="grid h-11 w-11 place-items-center rounded-xl bg-forest-100 text-forest-700"><Package size={20} /></span>
              <div>
                <h3 className="font-semibold text-forest-900">{trDb(p.name)}</h3>
                <p className="text-xs text-ink/45">{p.credits} {t('common.credits')} · {formatMoney(p.price, currencyInfo)}</p>
              </div>
            </div>
            <p className="mt-3 flex-1 text-sm text-ink/55">{trDbDesc(p.name)}</p>
            <div className="mt-4 flex items-center justify-between border-t border-ink/5 pt-3">
              <button onClick={() => toggleActive(p)} className={`badge cursor-pointer ${p.is_active ? 'bg-forest-100 text-forest-700' : 'bg-red-100 text-red-700'}`}>
                {p.is_active ? t('admin.packages.activeLabel') : t('common.inactive')}
              </button>
              <button onClick={() => setEditing(p)} className="rounded-lg p-2 text-ink/40 hover:bg-forest-100 hover:text-forest-700">
                <Pencil size={16} />
              </button>
            </div>
          </div>
        ))}
      </div>

      {(editing || creating) && (
        <PackageModal
          pkg={editing}
          onClose={() => { setEditing(null); setCreating(false); }}
          onSaved={() => { setEditing(null); setCreating(false); load(); refreshUser(); }}
        />
      )}
    </div>
  );
}

function PackageModal({
  pkg,
  onClose,
  onSaved,
}: {
  pkg: CreditPackage | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useTranslation();
  const { push } = useToast();
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    name: pkg?.name ?? '',
    description: pkg?.description ?? '',
    credits: String(pkg?.credits ?? 100),
    price: String(pkg?.price ?? 10),
    badge: pkg?.badge ?? '',
    is_active: pkg?.is_active ?? true,
  });

  const save = async () => {
    setSaving(true);
    try {
      const payload = {
        name: form.name,
        description: form.description,
        credits: Number(form.credits) || 0,
        price: Number(form.price) || 0,
        badge: form.badge || null,
        is_active: form.is_active,
      };
      if (pkg) {
        await api.patch(`/api/admin/packages/${pkg.id}`, payload);
        push('success', t('admin.packages.updated'));
      } else {
        await api.post('/api/admin/packages', payload);
        push('success', t('admin.packages.created'));
      }
      onSaved();
    } catch (err) {
      push('error', (err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  return (
    <Modal open onClose={onClose} title={pkg ? `${t('admin.packages.modalTitleEdit')} — ${pkg.name}` : t('admin.packages.modalTitleNew')}>
      <div className="space-y-4">
        <div>
          <label className="label">{t('admin.packages.fieldName')} *</label>
          <input className="input" value={form.name} onChange={set('name')} placeholder={t('admin.packages.namePlaceholder')} />
        </div>
        <div>
          <label className="label">{t('admin.packages.fieldDescription')}</label>
          <textarea className="input" rows={2} value={form.description} onChange={set('description')} />
        </div>
        <div className="grid grid-cols-3 gap-3">
          <div>
            <label className="label">{t('admin.packages.fieldCredits')} *</label>
            <input className="input" type="number" value={form.credits} onChange={set('credits')} />
          </div>
          <div>
            <label className="label">{t('admin.packages.fieldPrice')} *</label>
            <input className="input" type="number" step="0.01" value={form.price} onChange={set('price')} />
          </div>
          <div>
            <label className="label">{t('admin.packages.fieldBadge')}</label>
            <input className="input" value={form.badge} onChange={set('badge')} placeholder={t('admin.packages.badgePlaceholder')} />
          </div>
        </div>
        <label className="flex cursor-pointer items-center gap-2.5 text-sm font-medium text-ink">
          <input type="checkbox" checked={form.is_active} onChange={(e) => setForm((f) => ({ ...f, is_active: e.target.checked }))} className="h-4 w-4 accent-forest-700" />
          {t('admin.packages.activeLabel')}
        </label>
        <div className="flex justify-end gap-3 border-t border-ink/5 pt-4">
          <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
          <Button onClick={save} loading={saving}>{t('common.save')}</Button>
        </div>
      </div>
    </Modal>
  );
}
