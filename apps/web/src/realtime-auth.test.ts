import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from './lib/api';
import { buildRealtimeStreamUrl, recoverRealtimeStream } from './lib/realtime-auth';
import { useAuthStore } from './store/auth';

const OLD = 'access-old';
const NEW = 'access-new';

function seedSession(extra: Partial<ReturnType<typeof useAuthStore.getState>> = {}) {
  useAuthStore.setState({
    accessToken: OLD,
    refreshToken: 'refresh-1',
    activeOrgId: 'org_1',
    activeWorkspaceId: 'ws_1',
    impersonation: null,
    ...extra,
  });
}

const refreshOk = () =>
  new Response(JSON.stringify({ success: true, data: { accessToken: NEW, refreshToken: 'refresh-2' } }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
const refreshRejected = (message: string) =>
  new Response(JSON.stringify({ success: false, error: { code: 'UNAUTHORIZED', message } }), { status: 401 });

describe('realtime stream recovery after unauthorized events (N2)', () => {
  beforeEach(() => seedSession());
  afterEach(() => {
    vi.unstubAllGlobals();
    useAuthStore.getState().clearSession();
  });

  it('normal access-token expiry refreshes once and stores the new tokens', async () => {
    const fetchMock = vi.fn().mockResolvedValue(refreshOk());
    vi.stubGlobal('fetch', fetchMock);

    await expect(recoverRealtimeStream('token_expired', OLD)).resolves.toBe(NEW);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]![0])).toContain('/auth/refresh'); // not /auth/me (which never refreshes)
    expect(useAuthStore.getState().accessToken).toBe(NEW);
    expect(useAuthStore.getState().refreshToken).toBe('refresh-2');
  });

  it('reconnection uses the newly refreshed token, never the stale one', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(refreshOk()));
    await recoverRealtimeStream('token_expired', OLD);
    const { accessToken, activeOrgId, activeWorkspaceId } = useAuthStore.getState();
    const url = buildRealtimeStreamUrl('/api/v1', accessToken!, activeOrgId!, activeWorkspaceId);
    expect(url).toContain(`token=${NEW}`);
    expect(url).not.toContain(OLD);
  });

  it('revoked refresh token: no reconnect and the session is cleared', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(refreshRejected('Refresh token is invalid or expired')));
    await expect(recoverRealtimeStream('token_expired', OLD)).resolves.toBeNull();
    expect(useAuthStore.getState().accessToken).toBeNull();
    expect(useAuthStore.getState().refreshToken).toBeNull();
  });

  it('expired refresh token: no reconnect and the session is cleared', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(refreshRejected('Invalid refresh token')));
    await expect(recoverRealtimeStream('token_expired', OLD)).resolves.toBeNull();
    expect(useAuthStore.getState().accessToken).toBeNull();
  });

  it('revoked access (sessions revoked, lost membership) never triggers a refresh', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await expect(recoverRealtimeStream('access_revoked', OLD)).resolves.toBeNull();
    await expect(recoverRealtimeStream(undefined, OLD)).resolves.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(useAuthStore.getState().accessToken).toBe(OLD); // the rest of the app decides about logout
  });

  it('impersonation revoked or expired: no refresh, so the admin token is never swapped in', async () => {
    seedSession({
      impersonation: {
        sessionId: 's1',
        adminUserId: 'admin_1',
        targetUserId: 'usr_1',
        targetEmail: 'customer@example.com',
        organizationId: 'org_1',
        organizationName: 'Acme',
        reason: 'support',
        expiresAt: new Date().toISOString(),
      },
    });
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await expect(recoverRealtimeStream('access_revoked', OLD)).resolves.toBeNull();
    await expect(recoverRealtimeStream('token_expired', OLD)).resolves.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(useAuthStore.getState().accessToken).toBe(OLD);
  });

  it('multiple simultaneous unauthorized events share a single refresh', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const fetchMock = vi.fn().mockImplementation(async () => {
      await gate;
      return refreshOk();
    });
    vi.stubGlobal('fetch', fetchMock);

    const results = Promise.all([
      recoverRealtimeStream('token_expired', OLD),
      recoverRealtimeStream('token_expired', OLD),
      recoverRealtimeStream('token_expired', OLD),
    ]);
    release();
    expect(await results).toEqual([NEW, NEW, NEW]);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // A late event for the old stream sees the newer token and does not refresh again.
    await expect(recoverRealtimeStream('token_expired', OLD)).resolves.toBe(NEW);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('API calls that hit 401 concurrently also share the one refresh', async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
        calls.push(String(url));
        if (String(url).endsWith('/auth/refresh')) return refreshOk();
        const auth = new Headers(init?.headers).get('Authorization');
        return auth === `Bearer ${NEW}`
          ? new Response(JSON.stringify({ success: true, data: { ok: true } }), { status: 200 })
          : new Response(JSON.stringify({ success: false, error: { code: 'UNAUTHORIZED', message: 'expired' } }), { status: 401 });
      })
    );
    await expect(Promise.all([api.get('/leads'), api.get('/contacts')])).resolves.toEqual([{ ok: true }, { ok: true }]);
    expect(calls.filter((u) => u.endsWith('/auth/refresh'))).toHaveLength(1);
  });
});
