import { useAuthStore } from '../store/auth';
import { refreshAccessToken } from './api';

/**
 * Handles the realtime stream's `unauthorized` event. Returns the access token the stream
 * should reconnect with, or null to stay closed. Reconnection itself happens because
 * useRealtimeEvents re-subscribes whenever the store's accessToken changes.
 *
 * - `token_expired`: refresh once (shared with any concurrent refresh), unless the store
 *   already holds a newer token.
 * - anything else (revoked session, lost membership, ended impersonation): stay closed.
 * - impersonation tokens are never refreshed: the stored refresh token is the admin's own,
 *   and swapping it in would silently leave the support session.
 */
export async function recoverRealtimeStream(reason: string | undefined, streamToken: string): Promise<string | null> {
  if (reason !== 'token_expired') return null;
  const { accessToken, impersonation } = useAuthStore.getState();
  if (impersonation) return null;
  if (accessToken && accessToken !== streamToken) return accessToken;
  return refreshAccessToken();
}

export function buildRealtimeStreamUrl(
  apiBase: string,
  accessToken: string,
  organizationId: string,
  workspaceId?: string | null
): string {
  const params = new URLSearchParams({
    token: accessToken,
    organizationId,
    ...(workspaceId ? { workspaceId } : {}),
  });
  return `${apiBase}/events/stream?${params.toString()}`;
}
