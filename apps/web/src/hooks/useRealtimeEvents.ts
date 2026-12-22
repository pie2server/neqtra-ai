import { useEffect, useState } from 'react';
import { create } from 'zustand';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api';
import { useAuthStore } from '../store/auth';
import { buildRealtimeStreamUrl, recoverRealtimeStream } from '../lib/realtime-auth';

const API_BASE = import.meta.env.VITE_API_URL ?? '/api/v1';

/** Whether this browser is currently receiving live updates. */
export const useLiveConnection = create<{ online: boolean }>(() => ({ online: false }));

/**
 * Subscribes to the authenticated, tenant-isolated Server-Sent Events stream
 * and automatically refreshes TanStack Query views on live updates.
 */
export function useRealtimeEvents() {
  const queryClient = useQueryClient();
  const { accessToken, activeOrgId, activeWorkspaceId } = useAuthStore();
  const [attempt, setAttempt] = useState(0);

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
      [
        'conversation.updated',
        () =>
          invalidate(['conversations', 'conversation', 'dashboard', 'ai-approvals', 'notifications']),
      ],
      ['conversation.assigned', () => invalidate(['conversations', 'conversation', 'team'])],
      ['message.created', () => invalidate(['conversations', 'conversation', 'dashboard'])],
      ['note.created', () => invalidate(['conversation', 'lead'])],
      ['lead.created', () => invalidate(['leads', 'pipelines', 'dashboard'])],
      ['lead.updated', () => invalidate(['leads', 'lead', 'pipelines', 'dashboard'])],
      ['lead.stage_changed', () => invalidate(['leads', 'lead', 'pipelines', 'dashboard'])],
      ['contact.updated', () => invalidate(['contacts', 'leads', 'conversation'])],
      ['team.updated', () => invalidate(['team'])],
      ['notification.updated', () => invalidate(['notifications'])],
      ['meeting.updated', () => invalidate(['meetings', 'lead', 'dashboard', 'notifications'])],
    ];

    for (const [eventName, fn] of handlers) {
      source.addEventListener(eventName, fn);
    }

    // Server closes the stream at token expiry or on lost authorization. On expiry the token is
    // refreshed and the new token re-runs this effect (reconnect); revoked access stays closed,
    // and a failed refresh clears the session (no token => no stream).
    source.addEventListener('unauthorized', (e) => {
      source.close();
      useLiveConnection.setState({ online: false });
      let reason: string | undefined;
      try {
        reason = (JSON.parse((e as MessageEvent).data || '{}') as { reason?: string }).reason;
      } catch {
        reason = undefined;
      }
      void recoverRealtimeStream(reason, accessToken);
    });

    let wasOffline = attempt > 0;
    let retry: ReturnType<typeof setTimeout> | undefined;
    source.addEventListener('connected', () => {
      useLiveConnection.setState({ online: true });
      // Catch up on whatever happened while disconnected
      if (wasOffline) {
        invalidate([
          'conversations',
          'conversation',
          'dashboard',
          'leads',
          'meetings',
          'ai-approvals',
          'notifications',
        ]);
      }
      wasOffline = false;
    });
    source.onerror = () => {
      useLiveConnection.setState({ online: false });
      wasOffline = true;
      if (source.readyState !== EventSource.CLOSED) return; // the browser reconnects by itself
      // Refused, usually because the sign-in token expired: any API call renews it
      retry = setTimeout(() => {
        void api
          .get('/conversations/mailboxes')
          .catch(() => null)
          .then(() => setAttempt((n) => n + 1));
      }, 3000);
    };

    return () => {
      clearTimeout(retry);
      source.close();
      useLiveConnection.setState({ online: false });
    };
  }, [attempt, accessToken, activeOrgId, activeWorkspaceId, queryClient]);
}
