import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { api } from '../lib/api';
import { useAuthStore } from '../store/auth';

export interface AppNotification {
  id: string;
  type: string;
  title: string;
  body: string;
  linkUrl: string | null;
  workspaceId: string | null;
  readAt: string | null;
  createdAt: string;
}

export function useNotifications() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const activeOrgId = useAuthStore((s) => s.activeOrgId);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['notifications'] });

  const query = useQuery({
    queryKey: ['notifications', activeOrgId],
    queryFn: () => api.get<AppNotification[]>('/notifications'),
    enabled: Boolean(activeOrgId),
    // New ones arrive live; this is for when that connection is down
    refetchInterval: 60_000,
  });
  const read = useMutation({
    mutationFn: (id: string) => api.post(`/notifications/${id}/read`),
    onSuccess: refresh,
    meta: { quiet: true },
  });
  const readAll = useMutation({
    mutationFn: () => api.post('/notifications/read-all'),
    onSuccess: refresh,
  });

  const items = query.data ?? [];
  return {
    query,
    items,
    unread: items.filter((n) => !n.readAt),
    readAll,
    /** Marks it read and goes to what it is about. */
    open: (n: AppNotification) => {
      if (!n.readAt) read.mutate(n.id);
      if (!n.linkUrl?.startsWith('/app')) return;
      navigate(
        `/app/open?${new URLSearchParams({ workspace: n.workspaceId ?? '', to: n.linkUrl })}`
      );
    },
  };
}
