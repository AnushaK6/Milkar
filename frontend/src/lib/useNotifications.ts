import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from './api';
import type { Notification } from './types';

/** My notifications (optionally only this event's), with mark-read helpers. */
export function useNotifications(eventId?: string) {
  const qc = useQueryClient();
  const { data: notifications = [], refetch } = useQuery({
    queryKey: ['notifications'],
    queryFn: () => api.get<Notification[]>('/notifications'),
    refetchInterval: 20000,
  });
  const relevant = eventId ? notifications.filter((n) => !n.eventId || n.eventId === eventId) : notifications;
  const unread = relevant.filter((n) => !n.read);
  const markRead = useMutation({
    mutationFn: (updateId: string) => api.post(`/notifications/${updateId}/read`),
    onSuccess: () => refetch(),
  });
  const markAll = useMutation({
    mutationFn: async () => { await Promise.all(unread.slice(0, 40).map((n) => api.post(`/notifications/${n.updateId}/read`))); },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['notifications'] }),
  });
  return { relevant, unread, markRead, markAll };
}

