import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Logo } from '../components/Layout';
import { Button } from '../components/ui/Button';
import { FormInput } from '../components/ui/Field';
import { useToast } from '../components/ui/Toast';
import { useAuth } from '../lib/store';
import { ApiError } from '../lib/api';
import { Coins } from 'lucide-react';

export default function Register() {
  const { t } = useTranslation();
  const { register, publicConfig } = useAuth();
  const { push } = useToast();
  const navigate = useNavigate();
  const [form, setForm] = useState({ name: '', email: '', password: '', confirm: '' });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (form.password !== form.confirm) {
      setError(t('register.mismatch'));
      return;
    }
    setLoading(true);
    try {
      await register(form.email, form.name, form.password);
      push('success', t('register.success'));
      navigate('/documents/new', { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('register.error'));
    } finally {
      setLoading(false);
    }
  };

  const bonus = publicConfig?.registration_bonus_credits ?? 0;

  return (
    <div className="grid min-h-[calc(100vh-4rem)] lg:grid-cols-2">
      <div className="flex items-center justify-center bg-sand-50 px-6 py-14 order-2 lg:order-1">
        <div className="w-full max-w-sm animate-fade-up">
          <h1 className="font-display text-3xl font-semibold text-forest-900">{t('register.title')}</h1>
          <p className="mt-2 text-sm text-ink/55">{t('register.subtitle')}</p>
          {bonus > 0 && (
            <div className="mt-4 flex items-center gap-2 rounded-xl border border-gold-500/40 bg-gold-400/10 px-4 py-3 text-sm font-semibold text-forest-900">
              <Coins size={16} className="text-gold-600" />
              {t('register.bonus', { count: bonus })}
            </div>
          )}

          <form onSubmit={onSubmit} className="mt-6 space-y-4">
            <FormInput id="name" label={t('register.fullName')} required value={form.name} onChange={set('name')} placeholder={t('register.namePlaceholder')} />
            <FormInput id="email" label={t('register.email')} type="email" required value={form.email} onChange={set('email')} placeholder={t('register.emailPlaceholder')} />
            <FormInput id="password" label={t('register.password')} type="password" required value={form.password} onChange={set('password')} placeholder={t('register.passwordPlaceholder')} />
            <FormInput id="confirm" label={t('register.confirm')} type="password" required value={form.confirm} onChange={set('confirm')} placeholder="••••••••" />

            {error && <p className="rounded-xl bg-red-50 px-4 py-3 text-sm font-medium text-red-700">{error}</p>}

            <Button type="submit" className="w-full" loading={loading}>
              {t('register.submit')}
            </Button>
          </form>

          <p className="mt-7 text-center text-sm text-ink/55">
            {t('register.alreadyRegistered')}{' '}
            <Link to="/login" className="font-semibold text-clay-600 hover:underline">
              {t('register.login')}
            </Link>
          </p>
        </div>
      </div>

      <div className="relative hidden overflow-hidden bg-forest-950 p-12 lg:flex lg:flex-col lg:justify-between order-1 lg:order-2">
        <div className="absolute inset-0 bg-hero-pattern [background-size:22px_22px]" />
        <div className="relative flex justify-end">
          <Logo light />
        </div>
        <div className="relative self-end">
          <h2 className="max-w-md font-display text-2xl font-medium leading-snug text-sand-50">
            {t('register.asideTitle')}
          </h2>
          <ul className="mt-6 space-y-3 text-sm text-sand-200/70">
            <li>• {t('register.point1')}</li>
            <li>• {t('register.point2')}</li>
            <li>• {t('register.point3')}</li>
            <li>• {t('register.point4')}</li>
          </ul>
        </div>
      </div>
    </div>
  );
}
