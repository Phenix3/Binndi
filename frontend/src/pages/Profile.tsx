import { useEffect, useState } from 'react';
import { Coins, Loader2, Save, ShieldCheck, UserCircle2, UserCog } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { api } from '../lib/api';
import { useAuth } from '../lib/store';
import { useToast } from '../components/ui/Toast';
import { Button } from '../components/ui/Button';
import { trDbField } from '../lib/trDb';
import type { Transaction } from '../lib/types';

export default function Profile() {
  const { t } = useTranslation();
  const { user, refreshUser } = useAuth();
  const { push } = useToast();
  const [transactions, setTransactions] = useState<Transaction[] | null>(null);
  const [profileFields, setProfileFields] = useState<{ name: string; label: string }[]>([]);
  const [profile, setProfile] = useState<Record<string, string>>({});
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  const typeMeta: Record<string, { label: string; cls: string }> = {
    purchase: { label: t('profile.txPurchase'), cls: 'bg-forest-100 text-forest-700' },
    bonus: { label: t('profile.txBonus'), cls: 'bg-gold-400/15 text-gold-600' },
    charge: { label: t('profile.txCharge'), cls: 'bg-sand-200 text-ink/60' },
    refund: { label: t('profile.txRefund'), cls: 'bg-forest-100 text-forest-700' },
  };

  useEffect(() => {
    api.get<{ transactions: Transaction[] }>('/api/credits/transactions').then((d) => setTransactions(d.transactions)).catch(() => setTransactions([]));
    api.get<{ profile: Record<string, string>; fields: { name: string; label: string }[] }>('/api/auth/profile')
      .then((d) => {
        setProfileFields(d.fields);
        setProfile(d.profile);
        setDraft(d.profile);
      })
      .catch(() => undefined);
  }, []);

  const saveProfile = async () => {
    setSaving(true);
    try {
      const d = await api.put<{ profile: Record<string, string> }>('/api/auth/profile', { data: draft });
      setProfile(d.profile);
      setDraft(d.profile);
      await refreshUser();
      push('success', t('profile.savedInfo'));
    } catch (err) {
      push('error', (err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const joined = user ? new Date(user.created_at + 'Z').toLocaleDateString('fr-FR') : '';

  return (
    <div className="container-app max-w-4xl py-10">
      <h1 className="font-display text-3xl font-semibold text-forest-900">{t('profile.title')}</h1>

      <div className="mt-8 grid gap-6 md:grid-cols-[320px_1fr]">
        <div className="space-y-5">
          <div className="card p-6 text-center">
            <span className="mx-auto grid h-20 w-20 place-items-center rounded-full bg-forest-800 font-display text-3xl font-bold text-sand-50">
              {user?.name.slice(0, 1).toUpperCase()}
            </span>
            <h2 className="mt-4 font-display text-xl font-semibold text-forest-900">{user?.name}</h2>
            <p className="mt-0.5 text-sm text-ink/50">{user?.email}</p>
            <span className={`badge mt-3 ${user?.role === 'admin' ? 'bg-clay-500/10 text-clay-600' : 'bg-forest-100 text-forest-700'}`}>
              {user?.role === 'admin' ? t('profile.roleAdmin') : t('profile.roleUser')}
            </span>
            <div className="mt-5 border-t border-ink/5 pt-4">
              <div className="flex items-center justify-center gap-2 text-forest-900">
                <Coins size={20} className="text-gold-600" />
                <span className="font-display text-2xl font-bold">{Math.floor(user?.credits ?? 0)}</span>
                <span className="text-sm text-ink/45">{t('common.credits')}</span>
              </div>
              <p className="mt-1 text-xs text-ink/40">{t('profile.memberSince', { date: joined })}</p>
            </div>
          </div>
          <div className="card flex items-start gap-3 p-5">
            <ShieldCheck size={20} className="mt-0.5 shrink-0 text-forest-600" />
            <p className="text-sm leading-relaxed text-ink/60">
              {t('profile.security')}
            </p>
          </div>
        </div>

        <div className="space-y-6">
          <div className="card p-6">
            <div className="flex items-center gap-2">
              <UserCog size={20} className="text-forest-600" />
              <div>
                <h2 className="font-display text-xl font-semibold text-forest-900">{t('profile.myInfo')}</h2>
                <p className="mt-0.5 text-sm text-ink/50">
                  {t('profile.myInfoDesc')}
                </p>
              </div>
            </div>
            <div className="mt-5 grid gap-4 sm:grid-cols-2">
              {profileFields.map((f) => (
                <div key={f.name}>
                  <label className="label" htmlFor={`pf-${f.name}`}>{trDbField(f.label)}</label>
                  <input
                    id={`pf-${f.name}`}
                    className="input"
                    value={draft[f.name] ?? ''}
                    placeholder={t('common.none_placeholder')}
                    onChange={(e) => setDraft((prev) => ({ ...prev, [f.name]: e.target.value }))}
                  />
                </div>
              ))}
            </div>
            <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-ink/5 pt-5">
              <p className="text-xs text-ink/45">
                {t('profile.infoCount', { count: Object.keys(profile).length })}
              </p>
              <Button onClick={saveProfile} loading={saving}>
                <Save size={16} />
                {t('profile.saveInfo')}
              </Button>
            </div>
          </div>

          <div>
            <h2 className="mb-4 flex items-center gap-2 font-display text-xl font-semibold text-forest-900">
              <UserCircle2 size={20} className="text-forest-600" />
              {t('profile.history')}
            </h2>
            {transactions === null ? (
              <div className="grid place-items-center py-16"><Loader2 className="animate-spin text-forest-700" /></div>
            ) : transactions.length === 0 ? (
              <div className="card p-8 text-center text-sm text-ink/45">{t('profile.noTransactions')}</div>
            ) : (
              <div className="card divide-y divide-ink/5">
                {transactions.map((tx) => {
                  const meta = typeMeta[tx.type] ?? typeMeta.bonus;
                  return (
                    <div key={tx.id} className="flex items-center gap-4 px-5 py-4">
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium text-ink">{tx.description}</p>
                        <p className="mt-0.5 text-xs text-ink/40">
                          {new Date(tx.created_at + 'Z').toLocaleString('fr-FR')}
                          {tx.reference ? ` · ${tx.reference}` : ''}
                        </p>
                      </div>
                      <span className={`badge ${meta.cls}`}>{meta.label}</span>
                      <span className={`w-20 text-right font-bold ${tx.amount >= 0 ? 'text-forest-700' : 'text-clay-600'}`}>
                        {tx.amount >= 0 ? '+' : ''}{tx.amount}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
