import { useQuery } from '@tanstack/react-query';
import { hasPermission, type DashboardMetricsDTO } from '@neqtra/types';
import { api } from '../lib/api';
import { useAuthStore } from '../store/auth';

export const DEFAULT_DAYS = 14;

export interface AgentSummaryDTO {
  id: string;
  name: string;
  type: string;
  status: string;
  executionMode: string;
}

export function useDashboardMetrics(days = DEFAULT_DAYS, enabled = true) {
  const { activeOrgId, activeWorkspaceId } = useAuthStore();
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return useQuery({
    queryKey: ['dashboard', activeOrgId, activeWorkspaceId, days],
    queryFn: () =>
      api.get<DashboardMetricsDTO>(`/analytics/dashboard?days=${days}&tz=${encodeURIComponent(tz)}`),
    enabled: enabled && Boolean(activeOrgId),
    // Live events do most of the work; this covers a dropped connection and imports
    refetchInterval: 60_000,
    // Keep the numbers on screen while the range changes, but never across workspaces
    placeholderData: (previous, query) =>
      query?.queryKey[1] === activeOrgId && query.queryKey[2] === activeWorkspaceId
        ? previous
        : undefined,
  });
}

/** Getting-started progress, shared by the dashboard banner and the sidebar checklist. */
export function useSetupProgress() {
  const { user, activeOrgId, activeWorkspaceId } = useAuthStore();
  const role = user?.organizations.find((o) => o.id === activeOrgId)?.role ?? '';
  const canCreateAgents = hasPermission(role, 'agents:write');
  // Other roles can't finish the setup, so they aren't asked to
  const canSetUp = hasPermission(role, 'agents:activate');

  const metrics = useDashboardMetrics(DEFAULT_DAYS, canSetUp);
  const agents = useQuery({
    queryKey: ['ai-agents', activeOrgId, activeWorkspaceId],
    queryFn: () => api.get<AgentSummaryDTO[]>('/ai/agents'),
    enabled: Boolean(activeOrgId),
  });
  const receptionists = useQuery({
    queryKey: ['receptionists', activeWorkspaceId],
    queryFn: () =>
      api.get<Array<{ number: string | null; answering: boolean; problem: string | null }>>('/receptionists'),
    enabled: Boolean(activeWorkspaceId) && canSetUp,
  });

  const withNumber = receptionists.data?.filter((r) => r.number) ?? [];
  const called = Boolean(metrics.data && metrics.data.callsAnswered > 0);
  const steps = [
    {
      id: 'receptionist',
      title: 'Set up your receptionist',
      description: 'Tell it about your business, and what counts as urgent.',
      done: Boolean(receptionists.data?.length),
      to: '/app/receptionist',
    },
    {
      id: 'number',
      title: 'Add your phone number',
      description: withNumber[0]?.problem ?? 'Our team checks it and connects it for you.',
      done: called || withNumber.some((r) => r.answering),
      to: '/app/receptionist',
    },
    {
      id: 'call',
      title: 'Make a test call',
      description: 'Call your number and ask what your customers would ask.',
      done: called,
      to: '/app/receptionist',
    },
    {
      id: 'check',
      title: 'Check your first call',
      description: 'Open it in your inbox and read what was said.',
      done: Boolean(called && metrics.data!.unreadConversations < metrics.data!.totalConversations),
      to: '/app/inbox',
    },
  ];

  return {
    agents,
    canCreateAgents,
    /** False until everything has loaded, so finished steps never flash as unfinished. */
    ready: canSetUp && Boolean(metrics.data && receptionists.data),
    steps,
    completed: steps.filter((s) => s.done).length,
    next: steps.find((s) => !s.done),
  };
}
