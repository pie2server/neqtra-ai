import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { AuthImpersonationDTO, AuthUserDTO } from '@neqtra/types';

interface AdminSessionSnapshot {
  user: AuthUserDTO;
  accessToken: string;
  refreshToken: string;
  activeOrgId: string | null;
  activeWorkspaceId: string | null;
}

interface AuthState {
  user: AuthUserDTO | null;
  accessToken: string | null;
  refreshToken: string | null;
  activeOrgId: string | null;
  activeWorkspaceId: string | null;
  masterView: boolean;
  overrideOrg: AuthUserDTO['organizations'][number] | null;
  impersonation: AuthImpersonationDTO | null;
  adminReturnSnapshot: AdminSessionSnapshot | null;
  setSession: (payload: {
    user: AuthUserDTO;
    accessToken: string;
    refreshToken: string;
  }) => void;
  setUser: (user: AuthUserDTO) => void;
  setTokens: (accessToken: string, refreshToken: string) => void;
  setActiveOrg: (orgId: string) => void;
  setActiveWorkspace: (workspaceId: string | null) => void;
  setOverrideOrg: (org: AuthUserDTO['organizations'][number] | null, workspaceId?: string | null) => void;
  startImpersonation: (payload: {
    accessToken: string;
    impersonation: AuthImpersonationDTO;
    workspaceId?: string | null;
  }) => void;
  exitImpersonation: () => void;
  clearSession: () => void;
}

export const useAuthStore = create<AuthState>()(
  persist(
    (set, get) => ({
      user: null,
      accessToken: null,
      refreshToken: null,
      activeOrgId: null,
      activeWorkspaceId: null,
      masterView: false,
      overrideOrg: null,
      impersonation: null,
      adminReturnSnapshot: null,
      setSession: ({ user, accessToken, refreshToken }) => {
        const defaultOrg = user.organizations[0] ?? null;
        const defaultWorkspace = defaultOrg?.workspaces[0] ?? null;
        const keepMasterView = Boolean(get().masterView && get().activeOrgId === defaultOrg?.id);
        set({
          user,
          accessToken,
          refreshToken,
          overrideOrg: null,
          impersonation: user.impersonation ?? null,
          adminReturnSnapshot: null,
          activeOrgId: get().activeOrgId ?? defaultOrg?.id ?? null,
          activeWorkspaceId: keepMasterView
            ? null
            : (get().activeWorkspaceId ?? defaultWorkspace?.id ?? null),
          masterView: keepMasterView,
        });
      },
      setUser: (user) => {
        const currentOrgId = get().activeOrgId;
        const validOrg =
          user.organizations.find((o) => o.id === currentOrgId) ?? user.organizations[0] ?? null;
        const sameOrg = Boolean(validOrg && validOrg.id === currentOrgId);
        const keepMasterView = sameOrg && get().masterView;
        const currentWsId = get().activeWorkspaceId;
        const validWs = keepMasterView
          ? null
          : (validOrg?.workspaces.find((w) => w.id === currentWsId) ??
            validOrg?.workspaces[0] ??
            null);
        set({
          user,
          impersonation: user.impersonation ?? get().impersonation,
          activeOrgId: validOrg?.id ?? null,
          activeWorkspaceId: validWs?.id ?? null,
          masterView: keepMasterView,
        });
      },
      setTokens: (accessToken, refreshToken) => set({ accessToken, refreshToken }),
      setActiveOrg: (orgId) => {
        const org = get().user?.organizations.find((o) => o.id === orgId);
        set({
          overrideOrg: null,
          activeOrgId: orgId,
          activeWorkspaceId: org?.workspaces[0]?.id ?? null,
          masterView: false,
        });
      },
      setActiveWorkspace: (workspaceId) =>
        set({ activeWorkspaceId: workspaceId, masterView: workspaceId === null }),
      setOverrideOrg: (org, workspaceId) => {
        if (!org) {
          const fallbackOrg = get().user?.organizations[0] ?? null;
          set({
            overrideOrg: null,
            activeOrgId: fallbackOrg?.id ?? null,
            activeWorkspaceId: fallbackOrg?.workspaces[0]?.id ?? null,
            masterView: false,
          });
          return;
        }
        const resolvedWorkspaceId =
          workspaceId !== undefined ? workspaceId : (org.workspaces[0]?.id ?? null);
        set({
          overrideOrg: org,
          activeOrgId: org.id,
          activeWorkspaceId: resolvedWorkspaceId,
          masterView: resolvedWorkspaceId === null,
        });
      },
      startImpersonation: ({ accessToken, impersonation, workspaceId }) => {
        const state = get();
        const snapshot: AdminSessionSnapshot | null =
          state.user && state.accessToken && state.refreshToken && !state.impersonation
            ? {
                user: state.user,
                accessToken: state.accessToken,
                refreshToken: state.refreshToken,
                activeOrgId: state.activeOrgId,
                activeWorkspaceId: state.activeWorkspaceId,
              }
            : state.adminReturnSnapshot;
        set({
          adminReturnSnapshot: snapshot,
          accessToken,
          impersonation,
          overrideOrg: null,
          activeOrgId: impersonation.organizationId,
          activeWorkspaceId: workspaceId ?? null,
          masterView: (workspaceId ?? null) === null,
        });
      },
      exitImpersonation: () => {
        const snap = get().adminReturnSnapshot;
        if (snap) {
          set({
            user: snap.user,
            accessToken: snap.accessToken,
            refreshToken: snap.refreshToken,
            activeOrgId: snap.activeOrgId,
            activeWorkspaceId: snap.activeWorkspaceId,
            masterView: snap.activeWorkspaceId === null,
            overrideOrg: null,
            impersonation: null,
            adminReturnSnapshot: null,
          });
          return;
        }
        set({ impersonation: null, adminReturnSnapshot: null, masterView: false });
      },
      clearSession: () =>
        set({
          user: null,
          accessToken: null,
          refreshToken: null,
          activeOrgId: null,
          activeWorkspaceId: null,
          masterView: false,
          overrideOrg: null,
          impersonation: null,
          adminReturnSnapshot: null,
        }),
    }),
    {
      name: 'neqtra-auth-v1',
    }
  )
);
