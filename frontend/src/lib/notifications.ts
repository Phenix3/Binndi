import { useCallback, useEffect, useState } from 'react';
import { api } from './api';

export interface AdminNotification {
  id: number;
  user_id: number;
  type: 'user_warned' | 'grace_expiring';
  data: {
    user_id: number;
    name: string;
    email: string;
    refusals?: number;
    remaining_refusals?: number;
    grace_expires_at?: string | null;
    days_left?: number;
  };
  read_at: string | null;
  created_at: string;
}

interface NotificationsResponse {
  notifications: AdminNotification[];
  unread: number;
}

/**
 * Polling de la cloche de notifications admin (30 s).
 * Ne poll que si `enabled` est vrai (utilisateur admin) : un appel sur le
 * endpoint admin par un non-admin renverrait 401 et purgerait le token.
 */
export function useAdminNotifications(enabled: boolean) {
  const [notifications, setNotifications] = useState<AdminNotification[]>([]);
  const [unread, setUnread] = useState(0);

  const refresh = useCallback(async () => {
    if (!enabled) return;
    try {
      const data = await api.get<NotificationsResponse>('/api/admin/notifications');
      setNotifications(data.notifications);
      setUnread(data.unread);
    } catch {
      setNotifications([]);
      setUnread(0);
    }
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return;
    refresh();
    const id = window.setInterval(refresh, 30_000);
    return () => window.clearInterval(id);
  }, [enabled, refresh]);

  const markRead = useCallback(
    async (id: number) => {
      try {
        await api.post(`/api/admin/notifications/${id}/read`);
        setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, read_at: n.read_at ?? new Date().toISOString() } : n)));
        setUnread((u) => Math.max(0, u - 1));
      } catch {
        /* ignore */
      }
    },
    []
  );

  const markAllRead = useCallback(async () => {
    try {
      await api.post('/api/admin/notifications/read-all');
      setNotifications((prev) => prev.map((n) => (n.read_at ? n : { ...n, read_at: new Date().toISOString() })));
      setUnread(0);
    } catch {
      /* ignore */
    }
  }, []);

  return { notifications, unread, refresh, markRead, markAllRead };
}
