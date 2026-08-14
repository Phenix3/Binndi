import React, { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Logo } from '../components/Layout';
import { Button } from '../components/ui/Button';
import { FormInput } from '../components/ui/Field';
import { useToast } from '../components/ui/Toast';
import { useAuth } from '../lib/store';
import { ApiError } from '../lib/api';
import { Globe2, Sparkles } from 'lucide-react';

export default function Login() {
  const { t } = useTranslation();
  const { login } = useAuth();
  const { push } = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const from = (location.state as { from?: string } | null)?.from || '/dashboard';

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const user = await login(email, password);
      push('success', t('login.welcomeBack', { name: user.name.split(' ')[0] }));
      navigate(user.role === 'admin' ? '/dashboard' : from, { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('login.error'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="grid min-h-[calc(100vh-4rem)] lg:grid-cols-2">
      <div className="relative hidden overflow-hidden bg-forest-950 p-12 lg:flex lg:flex-col lg:justify-between">
        <div className="absolute inset-0 bg-hero-pattern [background-size:22px_22px]" />
        <div className="relative">
          <Logo light />
        </div>
        <div className="relative">
          <blockquote className="max-w-md">
            <p className="font-display text-2xl font-medium leading-snug text-sand-50">
              {t('login.quote')}
            </p>
            <footer className="mt-5 flex items-center gap-3">
              <span className="grid h-10 w-10 place-items-center rounded-full bg-clay-500 text-sm font-bold text-white">BM</span>
              <div>
                <p className="text-sm font-semibold text-sand-50">{t('login.quoteName')}</p>
                <p className="text-xs text-sand-200/60">{t('login.quoteRole')}</p>
              </div>
            </footer>
          </blockquote>
          <div className="mt-10 flex gap-6 text-xs text-sand-200/50">
            <span className="flex items-center gap-1.5"><Globe2 size={14} /> {t('login.countries')}</span>
            <span className="flex items-center gap-1.5"><Sparkles size={14} /> {t('login.aiAgents')}</span>
          </div>
        </div>
      </div>

      <div className="flex items-center justify-center bg-sand-50 px-6 py-14">
        <div className="w-full max-w-sm animate-fade-up">
          <h1 className="font-display text-3xl font-semibold text-forest-900">{t('login.title')}</h1>
          <p className="mt-2 text-sm text-ink/55">{t('login.subtitle')}</p>

          <form onSubmit={onSubmit} className="mt-8 space-y-4">
            <FormInput id="email" label={t('login.email')} type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder={t('login.emailPlaceholder')} autoComplete="email" />
            <div>
              <div className="flex items-center justify-between">
                <label className="label" htmlFor="password">{t('login.password')}</label>
              </div>
              <input id="password" className="input" type="password" required value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" autoComplete="current-password" />
            </div>

            {error && <p className="rounded-xl bg-red-50 px-4 py-3 text-sm font-medium text-red-700">{error}</p>}

            <Button type="submit" className="w-full" loading={loading}>
              {t('login.submit')}
            </Button>
          </form>

          <p className="mt-7 text-center text-sm text-ink/55">
            {t('login.noAccount')}{' '}
            <Link to="/register" className="font-semibold text-clay-600 hover:underline">
              {t('login.createAccount')}
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}
