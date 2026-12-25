import { afterEach, describe, expect, it, vi } from 'vitest';
import { OrganizationRole, type AuthUserDTO } from '@neqtra/types';
import { api, ApiClientError } from './lib/api';
import { cn } from './lib/cn';
import { useAuthStore } from './store/auth';
import { useToastStore } from './store/toast';

const sampleUser: AuthUserDTO = {
  id: 'usr_1',
  email: 'founder@acme.io',
  fullName: 'Founder User',
  avatarUrl: null,
  jobTitle: null,
  phone: null,
  isPlatformAdmin: false,
  organizations: [
    {
      id: 'org_1',
      name: 'Acme Org',
      slug: 'acme-org',
      role: OrganizationRole.ORG_OWNER,
      status: 'ACTIVE',
      workspaces: [
        { id: 'ws_1', name: 'US Sales', slug: 'us-sales', timezone: 'America/New_York' },
        { id: 'ws_2', name: 'EU Sales', slug: 'eu-sales', timezone: 'Europe/London' },
      ],
    },
    {
      id: 'org_2',
      name: 'Beta Org',
      slug: 'beta-org',
      role: OrganizationRole.AGENCY_ADMIN,
      status: 'TRIAL',
      workspaces: [{ id: 'ws_3', name: 'APAC', slug: 'apac', timezone: 'Asia/Kolkata' }],
    },
  ],
};

describe('@neqtra/web client state & API client suite', () => {
  afterEach(() => {
    useAuthStore.getState().clearSession();
    vi.restoreAllMocks();
  });

  it('manages auth session, tenant/workspace switching, and clean logout reset', () => {
    const store = useAuthStore.getState();
    store.setSession({
      user: sampleUser,
      accessToken: 'acc_1',
      refreshToken: 'ref_1',
    });

    expect(useAuthStore.getState().activeOrgId).toBe('org_1');
    expect(useAuthStore.getState().activeWorkspaceId).toBe('ws_1');

    useAuthStore.getState().setActiveWorkspace('ws_2');
    expect(useAuthStore.getState().activeWorkspaceId).toBe('ws_2');

    // Switching organization resets workspace to first workspace in target org
    useAuthStore.getState().setActiveOrg('org_2');
    expect(useAuthStore.getState().activeOrgId).toBe('org_2');
    expect(useAuthStore.getState().activeWorkspaceId).toBe('ws_3');

    useAuthStore.getState().clearSession();
    expect(useAuthStore.getState().accessToken).toBeNull();
    expect(useAuthStore.getState().activeOrgId).toBeNull();
    expect(useAuthStore.getState().activeWorkspaceId).toBeNull();
  });

  it('sends tenant headers and transparently refreshes expired JWT on 401', async () => {
    useAuthStore.getState().setSession({
      user: sampleUser,
      accessToken: 'expired_access',
      refreshToken: 'valid_refresh',
    });

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ success: false, error: { code: 'UNAUTHORIZED', message: 'Expired' } }),
          { status: 401, headers: { 'Content-Type': 'application/json' } }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            success: true,
            data: { accessToken: 'new_access', refreshToken: 'new_refresh' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ success: true, data: { ok: true, count: 42 } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      );

    const out = await api.get<{ ok: boolean; count: number }>('/analytics/overview');
    expect(out).toEqual({ ok: true, count: 42 });
    expect(fetchSpy).toHaveBeenCalledTimes(3);
    expect(useAuthStore.getState().accessToken).toBe('new_access');

    // Inspect tenant headers on first attempt
    const firstHeaders = fetchSpy.mock.calls[0][1]?.headers as Headers;
    expect(firstHeaders.get('X-Organization-Id')).toBe('org_1');
    expect(firstHeaders.get('X-Workspace-Id')).toBe('ws_1');
    expect(firstHeaders.get('Authorization')).toBe('Bearer expired_access');
  });

  it('clears session on failed refresh and surfaces structured ApiClientError', async () => {
    useAuthStore.getState().setSession({
      user: sampleUser,
      accessToken: 'bad_access',
      refreshToken: 'revoked_refresh',
    });

    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ success: false, error: { code: 'UNAUTHORIZED', message: 'Denied' } }),
          { status: 401, headers: { 'Content-Type': 'application/json' } }
        )
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ success: false }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        })
      );

    await expect(api.get('/leads')).rejects.toBeInstanceOf(ApiClientError);
    expect(useAuthStore.getState().accessToken).toBeNull();
  });

  it('pushes/dismisses toast notifications and merges Tailwind classes cleanly', () => {
    expect(cn('px-2 py-1', 'px-4')).toBe('py-1 px-4');
    useToastStore.getState().push({ title: 'Saved', variant: 'success' });
    const items = useToastStore.getState().toasts;
    expect(items).toHaveLength(1);
    useToastStore.getState().dismiss(items[0].id);
    expect(useToastStore.getState().toasts).toHaveLength(0);
  });

  it('stores admin snapshot cleanly during audited customer impersonation and restores on exit', () => {
    useAuthStore.getState().setSession({
      user: { ...sampleUser, isPlatformAdmin: true, adminPermissions: ['*'] },
      accessToken: 'adm_acc',
      refreshToken: 'adm_ref',
    });

    useAuthStore.getState().startImpersonation({
      accessToken: 'imp_scoped_token',
      workspaceId: 'ws_1',
      impersonation: {
        sessionId: 'sess_1',
        adminUserId: 'usr_1',
        targetUserId: 'cust_1',
        targetEmail: 'cust@acme.io',
        organizationId: 'org_1',
        organizationName: 'Acme Org',
        reason: 'Support ticket triage',
        expiresAt: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
      },
    });

    expect(useAuthStore.getState().accessToken).toBe('imp_scoped_token');
    expect(useAuthStore.getState().impersonation?.sessionId).toBe('sess_1');
    expect(useAuthStore.getState().adminReturnSnapshot?.accessToken).toBe('adm_acc');

    useAuthStore.getState().exitImpersonation();
    expect(useAuthStore.getState().accessToken).toBe('adm_acc');
    expect(useAuthStore.getState().impersonation).toBeNull();
    expect(useAuthStore.getState().adminReturnSnapshot).toBeNull();
  });

  it('preserves Master View (activeWorkspaceId === null) across /auth/runtime setUser hydration', () => {
    useAuthStore.getState().setSession({
      user: sampleUser,
      accessToken: 'acc_1',
      refreshToken: 'ref_1',
    });
    expect(useAuthStore.getState().activeWorkspaceId).toBe('ws_1');
    expect(useAuthStore.getState().masterView).toBe(false);

    // Switch to Master View ("All Workspaces")
    useAuthStore.getState().setActiveWorkspace(null);
    expect(useAuthStore.getState().activeWorkspaceId).toBeNull();
    expect(useAuthStore.getState().masterView).toBe(true);

    // Simulated reload /auth/runtime hydration keeps Master View
    useAuthStore.getState().setUser({ ...sampleUser });
    expect(useAuthStore.getState().activeWorkspaceId).toBeNull();
    expect(useAuthStore.getState().masterView).toBe(true);

    // Switching org resets Master View to target org's default workspace
    useAuthStore.getState().setActiveOrg('org_2');
    expect(useAuthStore.getState().activeWorkspaceId).toBe('ws_3');
    expect(useAuthStore.getState().masterView).toBe(false);
  });
});
