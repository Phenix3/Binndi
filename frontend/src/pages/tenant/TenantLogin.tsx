import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ShieldCheck, Lock } from 'lucide-react';
import { useToast } from '../../components/ui/Toast';
import { Button } from '../../components/ui/Button';
import { Field } from '../../components/ui/Field';
import { useTenantAuth } from '../../lib/tenantStore';

export default function TenantLogin() {
  const { t } = useTranslation();
  const { login } = useTenantAuth();
  const { push } = useToast();
  const navigate = useNavigate();
  const [loading, setLoading] = useState(false);
  const [form, setForm] = useState({ email: '', password: '', tenantSlug: '' });

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      await login(form.email, form.password, form.tenantSlug);
      push('success', t('tenant.login.welcome'));
      navigate('/tenant');
    } catch (err: any) {
      push('error', err?.message || t('tenant.login.error'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="container-app max-w-lg mx-auto py-10">
      <div className="card p-8">
        <div className="flex items-center gap-2 mb-6">
          <ShieldCheck size={24} className="text-forest-700" />
          <h1 className="font-display text-2xl font-semibold text-forest-900">{t('tenant.login.title')}</h1>
        </div>
        <p className="text-sm text-ink/50 mb-8">{t('tenant.login.subtitle')}</p>
        <form onSubmit={onSubmit} className="space-y-5">
          <Field
            field={{ name: 'email', label: t('common.email'), type: 'text', required: true }}
            value={form.email}
            onChange={(v) => setForm({ ...form, email: v })}
          />
          <Field
            field={{ name: 'password', label: t('common.password'), type: 'text', required: true }}
            value={form.password}
            onChange={(v) => setForm({ ...form, password: v })}
          />
          <Field
            field={{
              name: 'tenantSlug',
              label: t('tenant.login.tenantSlug'),
              type: 'text',
              required: true,
              placeholder: 'ex: acme-school',
            }}
            value={form.tenantSlug}
            onChange={(v) => setForm({ ...form, tenantSlug: v })}
          />
          <Button type="submit" variant="accent" loading={loading} className="w-full">
            <Lock size={16} /> {t('tenant.login.signIn')}
          </Button>
        </form>
        <p className="mt-6 text-xs text-ink/40 text-center">
          {t('tenant.login.noAccount')} <a href="/register" className="text-forest-700 hover:underline font-medium">{t('tenant.login.createAccount')}</a>
        </p>
      </div>
    </div>
  );
}
