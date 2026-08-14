import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus, Loader2, Coins, Search } from 'lucide-react';
import { api } from '../../lib/api';
import { useToast } from '../../components/ui/Toast';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import type { User } from '../../lib/types';

interface AdminUser extends User {
  documents_count: number;
  credits_spent: number;
}

export default function AdminUsers() {
  const { t } = useTranslation();
  const [users, setUsers] = useState<AdminUser[] | null>(null);
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<AdminUser | null>(null);
  const [creating, setCreating] = useState(false);
  const [saving, setSaving] = useState(false);
  const { push } = useToast();

  const load = useCallback(() => {
    api.get<{ users: AdminUser[] }>('/api/admin/users').then((d) => setUsers(d.users)).catch(() => setUsers([]));
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const toggleActive = async (u: AdminUser) => {
    await api.patch(`/api/admin/users/${u.id}`, { is_active: !u.is_active });
    push('success', u.is_active ? t('admin.users.deactivated') : t('admin.users.activated'));
    load();
  };

  const toggleRole = async (u: AdminUser) => {
    await api.patch(`/api/admin/users/${u.id}`, { role: u.role === 'admin' ? 'user' : 'admin' });
    push('success', t('admin.users.roleUpdated'));
    load();
  };

  const filtered = (users ?? []).filter((u) => (u.name + u.email).toLowerCase().includes(query.toLowerCase()));

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-semibold text-forest-900">{t('admin.users.title')}</h1>
          <p className="mt-1 text-sm text-ink/50">{t('admin.users.subtitle')}</p>
        </div>
        <Button variant="accent" onClick={() => setCreating(true)}>
          <Plus size={16} /> {t('admin.users.add')}
        </Button>
      </div>

      <div className="mt-6 max-w-sm">
        <div className="relative">
          <Search size={17} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-ink/30" />
          <input className="input pl-10" placeholder={t('admin.users.search')} value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
      </div>

      <div className="card mt-5 overflow-hidden">
        <table className="table-app w-full">
          <thead>
            <tr className="bg-sand-50/70">
              <th>{t('admin.users.thUser')}</th>
              <th>{t('admin.users.thRole')}</th>
              <th className="hidden md:table-cell">{t('admin.users.thCredits')}</th>
              <th className="hidden lg:table-cell">{t('admin.users.thDocs')}</th>
              <th className="hidden lg:table-cell">{t('admin.users.thStatus')}</th>
              <th className="text-right">{t('admin.users.thActions')}</th>
            </tr>
          </thead>
          <tbody>
            {users === null && (
              <tr><td colSpan={6} className="py-12 text-center"><Loader2 className="mx-auto animate-spin text-forest-700" /></td></tr>
            )}
            {users !== null && filtered.length === 0 && (
              <tr><td colSpan={6} className="py-12 text-center text-sm text-ink/45">{t('admin.users.noUsers')}</td></tr>
            )}
            {filtered.map((u) => (
              <tr key={u.id}>
                <td>
                  <div className="flex items-center gap-3">
                    <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-forest-800 text-xs font-bold text-sand-50">{u.name.slice(0, 1).toUpperCase()}</span>
                    <div>
                      <p className="font-medium text-ink">{u.name}</p>
                      <p className="text-xs text-ink/45">{u.email}</p>
                    </div>
                  </div>
                </td>
                <td>
                  <button onClick={() => toggleRole(u)} className={`badge cursor-pointer transition hover:opacity-80 ${u.role === 'admin' ? 'bg-clay-500/10 text-clay-600' : 'bg-forest-100 text-forest-700'}`}>
                    {u.role === 'admin' ? t('admin.users.roleAdmin') : t('admin.users.roleUser')}
                  </button>
                </td>
                <td className="hidden md:table-cell">
                  <span className="inline-flex items-center gap-1 font-semibold text-forest-900"><Coins size={14} className="text-gold-600" />{Math.floor(u.credits)}</span>
                </td>
                <td className="hidden lg:table-cell">{u.documents_count}</td>
                <td className="hidden lg:table-cell">
                  <button onClick={() => toggleActive(u)} className={`badge cursor-pointer transition hover:opacity-80 ${u.is_active ? 'bg-forest-100 text-forest-700' : 'bg-red-100 text-red-700'}`}>
                    {u.is_active ? t('admin.users.statusActive') : t('admin.users.statusDisabled')}
                  </button>
                </td>
                <td>
                  <div className="flex justify-end">
                    <Button variant="ghost" size="sm" onClick={() => setEditing(u)}>{t('admin.users.manage')}</Button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {(editing || creating) && (
        <UserModal
          user={editing}
          onClose={() => { setEditing(null); setCreating(false); }}
          onSaved={() => { load(); setEditing(null); setCreating(false); }}
          saving={saving}
          setSaving={setSaving}
        />
      )}
    </div>
  );
}

function UserModal({
  user,
  onClose,
  onSaved,
  saving,
  setSaving,
}: {
  user: AdminUser | null;
  onClose: () => void;
  onSaved: () => void;
  saving: boolean;
  setSaving: React.Dispatch<React.SetStateAction<boolean>>;
}) {
  const { t } = useTranslation();
  const { push } = useToast();
  const [form, setForm] = useState({
    name: user?.name ?? '',
    email: user?.email ?? '',
    password: '',
    role: user?.role ?? 'user',
    credits: user ? String(Math.floor(user.credits)) : '0',
    credits_op: 'set' as 'set' | 'add',
  });

  const save = async () => {
    setSaving(true);
    try {
      if (user) {
        const body: Record<string, unknown> = { name: form.name };
        if (form.password) body.password = form.password;
        if (form.role !== user.role) body.role = form.role;
        if (form.credits_op === 'add') {
          body.credits = Number(form.credits) || 0;
          body.credits_op = 'add';
        } else {
          body.credits = Number(form.credits) || 0;
        }
        await api.patch(`/api/admin/users/${user.id}`, body);
        push('success', t('admin.users.updated'));
      } else {
        await api.post('/api/admin/users', {
          name: form.name,
          email: form.email,
          password: form.password,
          role: form.role,
          credits: Number(form.credits) || 0,
        });
        push('success', t('admin.users.created'));
      }
      onSaved();
    } catch (err) {
      push('error', (err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open onClose={onClose} title={user ? `${t('admin.users.modalTitleEdit')} — ${user.name}` : t('admin.users.modalTitleNew')}>
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label">{t('admin.users.fullName')}</label>
            <input className="input" value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} />
          </div>
          <div>
            <label className="label">{t('admin.users.email')}</label>
            <input className="input" type="email" value={form.email} onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))} disabled={!!user} />
          </div>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label">{t('admin.users.role')}</label>
            <select className="input" value={form.role} onChange={(e) => setForm((f) => ({ ...f, role: e.target.value as 'admin' | 'user' }))}>
              <option value="user">{t('admin.users.roleOptionUser')}</option>
              <option value="admin">{t('admin.users.roleOptionAdmin')}</option>
            </select>
          </div>
          <div>
            <label className="label">{user ? t('admin.users.newPassword') : t('admin.users.password')}</label>
            <input className="input" type="password" placeholder={user ? t('admin.users.passwordKeep') : t('admin.users.passwordMin')} value={form.password} onChange={(e) => setForm((f) => ({ ...f, password: e.target.value }))} />
          </div>
        </div>
        <div>
          <label className="label">{t('admin.users.credits')}</label>
          <div className="flex gap-3">
            <input className="input" type="number" value={form.credits} onChange={(e) => setForm((f) => ({ ...f, credits: e.target.value }))} />
            <select className="input w-32" value={form.credits_op} onChange={(e) => setForm((f) => ({ ...f, credits_op: e.target.value as 'set' | 'add' }))}>
              <option value="set">{t('admin.users.opSet')}</option>
              <option value="add">{t('admin.users.opAdd')}</option>
            </select>
          </div>
          <p className="mt-1 text-xs text-ink/45">{t('admin.users.opHint')}</p>
        </div>
        <div className="flex justify-end gap-3 pt-2">
          <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
          <Button onClick={save} loading={saving}>{t('common.save')}</Button>
        </div>
      </div>
    </Modal>
  );
}
