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
  // Setup needs both; other roles can't finish it, so they aren't asked to
  const canSetUp = canCreateAgents && hasPermission(role, 'integrations:manage');

  const metrics = useDashboardMetrics(DEFAULT_DAYS, canSetUp);
  const agents = useQuery({
    queryKey: ['ai-agents', activeOrgId, activeWorkspaceId],
    queryFn: () => api.get<AgentSummaryDTO[]>('/ai/agents'),
    enabled: Boolean(activeOrgId),
  });
  const integrations = useQuery({
    queryKey: ['integrations-list', activeOrgId, activeWorkspaceId],
    queryFn: () => api.get<Array<{ id: string; status: string }>>('/integrations'),
    enabled: Boolean(activeOrgId) && canSetUp,
  });

  const steps = [
    {
      id: 'agent',
      title: 'Create your first agent',
      description: 'Pick a starting point and answer a few questions.',
      done: Boolean(agents.data?.length),
      to: '/app/setup',
    },
    {
      id: 'connect',
      title: 'Connect an outbound tool',
      description: 'Smartlead, Instantly, Gmail, Outlook and more. We verify the connection.',
      done: Boolean(integrations.data?.some((c) => c.status === 'CONNECTED')),
      to: '/app/integrations',
    },
    {
      id: 'draft',
      title: 'Get your first reply drafted',
      description: 'Once a lead replies, the draft shows up in Unified Inbox.',
      done: Boolean(metrics.data && metrics.data.repliesDrafted + metrics.data.aiRepliesSent > 0),
      to: '/app/inbox',
    },
    {
      id: 'send',
      title: 'Send your first reply',
      description: 'Approve a draft (or let auto-send do it) and you are live.',
      done: Boolean(metrics.data && metrics.data.aiRepliesSent > 0),
      to: '/app/agents?tab=approvals',
    },
  ];

  return {
    agents,
    integrations,
    canCreateAgents,
    /** False until everything has loaded, so finished steps never flash as unfinished. */
    ready: canSetUp && Boolean(metrics.data && agents.data && integrations.data),
    steps,
    completed: steps.filter((s) => s.done).length,
    next: steps.find((s) => !s.done),
  };
}
