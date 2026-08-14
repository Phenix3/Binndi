import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus, Loader2, Pencil, Coins } from 'lucide-react';
import { api } from '../../lib/api';
import { useToast } from '../../components/ui/Toast';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { formatMoney } from '../../lib/money';
import type { Currency } from '../../lib/types';

export default function AdminCurrencies() {
  const { t } = useTranslation();
  const [currencies, setCurrencies] = useState<Currency[] | null>(null);
  const [editing, setEditing] = useState<Currency | null>(null);
  const [creating, setCreating] = useState(false);
  const { push } = useToast();

  const load = useCallback(() => {
    api.get<{ currencies: Currency[] }>('/api/admin/currencies').then((d) => setCurrencies(d.currencies)).catch(() => setCurrencies([]));
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const toggleActive = async (c: Currency) => {
    await api.patch(`/api/admin/currencies/${c.code}`, { is_active: !c.is_active });
    push('success', c.is_active ? t('admin.currencies.deactivated') : t('admin.currencies.activated'));
    load();
  };

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-semibold text-forest-900">{t('admin.currencies.title')}</h1>
          <p className="mt-1 text-sm text-ink/50">{t('admin.currencies.subtitle')}</p>
        </div>
        <Button variant="accent" onClick={() => setCreating(true)}>
          <Plus size={16} /> {t('admin.currencies.newCurrency')}
        </Button>
      </div>

      <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {currencies === null && <div className="col-span-full flex justify-center py-14"><Loader2 className="animate-spin text-forest-700" /></div>}
        {currencies?.map((c) => (
          <div key={c.code} className="card flex flex-col p-5">
            <div className="flex items-center gap-3">
              <span className="grid h-11 w-11 place-items-center rounded-xl bg-gold-400/15 text-forest-700"><Coins size={20} /></span>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h3 className="font-semibold text-forest-900">{c.name}</h3>
                  <span className="badge bg-forest-100 text-forest-700">{c.code}</span>
                </div>
                <p className="text-xs text-ink/45">{formatMoney(1234, c)}</p>
              </div>
            </div>
            <div className="mt-3 flex flex-wrap gap-1.5 text-[11px]">
              <span className="badge bg-sand-200 text-ink/60">{c.position === 'before' ? t('admin.currencies.symbolBefore') : t('admin.currencies.symbolAfter')}</span>
              <span className="badge bg-sand-200 text-ink/60">{t('admin.currencies.decimals', { count: c.decimal_digits })}</span>
            </div>
            <div className="mt-4 flex items-center justify-between border-t border-ink/5 pt-3">
              <button onClick={() => toggleActive(c)} className={`badge cursor-pointer ${c.is_active ? 'bg-forest-100 text-forest-700' : 'bg-red-100 text-red-700'}`}>
                {c.is_active ? t('admin.currencies.activeLabel') : t('common.inactive')}
              </button>
              <button onClick={() => setEditing(c)} className="rounded-lg p-2 text-ink/40 hover:bg-forest-100 hover:text-forest-700">
                <Pencil size={16} />
              </button>
            </div>
          </div>
        ))}
      </div>

      {(editing || creating) && (
        <CurrencyModal
          currency={editing}
          onClose={() => { setEditing(null); setCreating(false); }}
          onSaved={() => { setEditing(null); setCreating(false); load(); }}
        />
      )}
    </div>
  );
}

function CurrencyModal({
  currency,
  onClose,
  onSaved,
}: {
  currency: Currency | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useTranslation();
  const { push } = useToast();
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    code: currency?.code ?? '',
    name: currency?.name ?? '',
    symbol: currency?.symbol ?? '',
    position: currency?.position ?? 'before',
    decimal_digits: String(currency?.decimal_digits ?? 2),
    is_active: currency?.is_active ?? true,
  });

  const save = async () => {
    if (!/^[A-Za-z]{3,8}$/.test(form.code)) {
      push('error', t('admin.currencies.codeInvalid'));
      return;
    }
    setSaving(true);
    try {
      const payload = {
        name: form.name,
        symbol: form.symbol,
        position: form.position as 'before' | 'after',
        decimal_digits: Number(form.decimal_digits) || 0,
        is_active: form.is_active,
      };
      if (currency) {
        await api.patch(`/api/admin/currencies/${currency.code}`, payload);
        push('success', t('admin.currencies.updated'));
      } else {
        await api.post('/api/admin/currencies', { ...payload, code: form.code });
        push('success', t('admin.currencies.created'));
      }
      onSaved();
    } catch (err) {
      push('error', (err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  const preview = {
    code: form.code.toUpperCase() || '???',
    name: form.name,
    symbol: form.symbol || '?',
    position: form.position as 'before' | 'after',
    decimal_digits: Number(form.decimal_digits) || 0,
    is_active: true,
  };

  return (
    <Modal open onClose={onClose} title={currency ? `${t('admin.currencies.modalTitleEdit')} — ${currency.name}` : t('admin.currencies.modalTitleNew')}>
      <div className="space-y-4">
        <div>
          <label className="label">{t('admin.currencies.fieldCode')} *</label>
          <input className="input uppercase" value={form.code} onChange={set('code')} disabled={!!currency} placeholder={t('admin.currencies.codePlaceholder')} maxLength={8} />
          <p className="mt-1 text-xs text-ink/45">{t('admin.currencies.codeHint')}</p>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="label">{t('admin.currencies.fieldName')} *</label>
            <input className="input" value={form.name} onChange={set('name')} placeholder={t('admin.currencies.namePlaceholder')} />
          </div>
          <div>
            <label className="label">{t('admin.currencies.fieldSymbol')} *</label>
            <input className="input" value={form.symbol} onChange={set('symbol')} placeholder={t('admin.currencies.symbolPlaceholder')} maxLength={12} />
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="label">{t('admin.currencies.fieldPosition')}</label>
            <select className="input" value={form.position} onChange={set('position')}>
              <option value="before">{t('admin.currencies.positionBefore')}</option>
              <option value="after">{t('admin.currencies.positionAfter')}</option>
            </select>
          </div>
          <div>
            <label className="label">{t('admin.currencies.fieldDecimals')}</label>
            <input className="input" type="number" min={0} max={4} value={form.decimal_digits} onChange={set('decimal_digits')} />
          </div>
        </div>
        <div className="rounded-xl bg-forest-50 px-4 py-3 text-sm text-forest-900">
          {t('admin.currencies.preview')} <strong>{formatMoney(1234, preview)}</strong>
        </div>
        <label className="flex cursor-pointer items-center gap-2.5 text-sm font-medium text-ink">
          <input type="checkbox" checked={form.is_active} onChange={(e) => setForm((f) => ({ ...f, is_active: e.target.checked }))} className="h-4 w-4 accent-forest-700" />
          {t('admin.currencies.activeLabel')}
        </label>
        <div className="flex justify-end gap-3 border-t border-ink/5 pt-4">
          <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
          <Button onClick={save} loading={saving}>{t('common.save')}</Button>
        </div>
      </div>
    </Modal>
  );
}
