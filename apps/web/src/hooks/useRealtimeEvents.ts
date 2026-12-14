import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useAuthStore } from '../store/auth';
import { buildRealtimeStreamUrl, recoverRealtimeStream } from '../lib/realtime-auth';

const API_BASE = import.meta.env.VITE_API_URL ?? '/api/v1';

/**
 * Subscribes to the authenticated, tenant-isolated Server-Sent Events stream
 * and automatically refreshes TanStack Query views on live updates.
 */
export function useRealtimeEvents() {
  const queryClient = useQueryClient();
  const { accessToken, activeOrgId, activeWorkspaceId } = useAuthStore();

  useEffect(() => {
    if (!accessToken || !activeOrgId) return;

    const source = new EventSource(buildRealtimeStreamUrl(API_BASE, accessToken, activeOrgId, activeWorkspaceId));

    const invalidate = (keys: string[]) => {
      for (const key of keys) {
        queryClient.invalidateQueries({ queryKey: [key] });
      }
    };

    const handlers: Array<[string, () => void]> = [
      ['conversation.created', () => invalidate(['conversations', 'dashboard'])],
      ['conversation.updated', () => invalidate(['conversations', 'conversation', 'dashboard'])],
      ['conversation.assigned', () => invalidate(['conversations', 'conversation', 'team'])],
      ['message.created', () => invalidate(['conversations', 'conversation', 'dashboard'])],
      ['note.created', () => invalidate(['conversation', 'lead'])],
      ['lead.created', () => invalidate(['leads', 'pipelines', 'dashboard'])],
      ['lead.updated', () => invalidate(['leads', 'lead', 'pipelines', 'dashboard'])],
      ['lead.stage_changed', () => invalidate(['leads', 'lead', 'pipelines', 'dashboard'])],
      ['contact.updated', () => invalidate(['contacts', 'leads', 'conversation'])],
      ['team.updated', () => invalidate(['team'])],
    ];

    for (const [eventName, fn] of handlers) {
      source.addEventListener(eventName, fn);
    }

    // Server closes the stream at token expiry or on lost authorization. On expiry the token is
    // refreshed and the new token re-runs this effect (reconnect); revoked access stays closed,
    // and a failed refresh clears the session (no token => no stream).
    source.addEventListener('unauthorized', (e) => {
      source.close();
      let reason: string | undefined;
      try {
        reason = (JSON.parse((e as MessageEvent).data || '{}') as { reason?: string }).reason;
      } catch {
        reason = undefined;
      }
      void recoverRealtimeStream(reason, accessToken);
    });

    return () => {
      source.close();
    };
  }, [accessToken, activeOrgId, activeWorkspaceId, queryClient]);
}
