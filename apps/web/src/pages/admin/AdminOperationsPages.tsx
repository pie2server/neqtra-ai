import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bot, GitBranch, Inbox, Plug, RotateCcw, ShieldOff, XCircle } from 'lucide-react';
import { api, ApiClientError } from '../../lib/api';
import { useToastStore } from '../../store/toast';
import { Badge, Card, Tabs } from '../../components/ui/Primitives';
import { Button } from '../../components/ui/Button';
import {
  ConfirmationDialog,
  ErrorState,
  FilterBar,
  LoadingSkeleton,
  MetricCard,
  StatusIndicator,
} from '../../components/admin/AdminPrimitives';
import { AdminDataTable } from '../../components/admin/AdminDataTable';

export function AdminAgentsPage() {
  const [status, setStatus] = useState('ALL');
  const [page, setPage] = useState(1);
  useEffect(() => setPage(1), [status]);
  const query = useQuery({
    queryKey: ['admin-agents', status, page],
    queryFn: () =>
      api.getWithMeta<{
        agents: Array<{
          id: string;
          name: string;
          agentType: string;
          executionMode: string;
          status: string;
          organization: { name: string };
          workspace: { name: string };
          _count: { executions: number; approvals: number };
        }>;
        failedExecutions: Array<{
          id: string;
          providerType: string;
          modelKey: string;
          errorMessage: string | null;
          createdAt: string;
        }>;
      }>(`/admin/agents?status=${status}&page=${page}&limit=50`),
  });

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-display font-bold text-[#111827]">AI Agents Operations</h1>
        <p className="text-xs text-[#6B7280] mt-0.5">
          Monitor configured AI agent types, autonomy modes, execution volumes, and failed agent runs across workspaces.
        </p>
      </div>

      <FilterBar>
        <select
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          className="h-9 px-3 rounded-lg border border-[#E5E7EB] bg-white text-xs"
        >
          <option value="ALL">All Agent Statuses</option>
          {['ACTIVE', 'PAUSED', 'TESTING', 'DRAFT', 'ARCHIVED'].map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      </FilterBar>

      <AdminDataTable
        rows={query.data?.data.agents ?? []}
        page={page}
        totalPages={query.data?.meta.totalPages}
        total={query.data?.meta.total}
        onPageChange={setPage}
        rowKey={(a) => a.id}
        loading={query.isLoading}
        error={query.isError ? 'Failed to load agents' : null}
        onRetry={() => query.refetch()}
        emptyIcon={<Bot className="h-5 w-5" />}
        emptyTitle="No agents found"
        columns={[
          {
            key: 'name',
            header: 'Agent',
            render: (a) => (
              <div>
                <p className="font-semibold text-[#111827]">{a.name}</p>
                <p className="text-[11px] font-mono text-[#6B7280]">{a.agentType}</p>
              </div>
            ),
          },
          {
            key: 'owner',
            header: 'Organization / Workspace',
            render: (a) => (
              <span>
                {a.organization.name} / <span className="text-[#6B7280]">{a.workspace.name}</span>
              </span>
            ),
          },
          { key: 'mode', header: 'Autonomy', render: (a) => <Badge>{a.executionMode}</Badge> },
          { key: 'status', header: 'Status', render: (a) => <StatusIndicator status={a.status} /> },
          {
            key: 'counts',
            header: 'Runs / Approvals',
            align: 'right',
            render: (a) => (
              <span className="font-mono tabular-nums">
                {a._count.executions} / {a._count.approvals}
              </span>
            ),
          },
        ]}
      />

      {query.data && query.data.data.failedExecutions.length > 0 && (
        <Card className="p-4">
          <h3 className="text-sm font-semibold text-[#111827] mb-2">Recent Failed Agent Executions</h3>
          <div className="divide-y divide-[#F0F0F0] text-xs">
            {query.data.data.failedExecutions.map((f) => (
              <div key={f.id} className="py-2 flex items-center justify-between gap-2">
                <span className="font-mono">
                  {f.providerType} ({f.modelKey}) · {f.errorMessage ?? 'Execution error'}
                </span>
                <span className="text-[#6B7280] shrink-0">{new Date(f.createdAt).toLocaleString()}</span>
              </div>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
}

export function AdminWorkflowsPage() {
  const qc = useQueryClient();
  const pushToast = useToastStore((s) => s.push);
  const [tab, setTab] = useState<'executions' | 'workflows' | 'enrollments' | 'dlq'>('executions');
  const [retryId, setRetryId] = useState<string | null>(null);

  const query = useQuery({
    queryKey: ['admin-workflows'],
    queryFn: () =>
      api.get<{
        workflows: Array<{
          id: string;
          name: string;
          triggerType: string;
          status: string;
          version: number;
          workspace: { name: string; organization: { name: string } };
          _count: { executions: number };
        }>;
        executions: Array<{
          id: string;
          triggerEvent: string | null;
          status: string;
          currentNodeKey: string | null;
          error: string | null;
          startedAt: string;
          durationMs: number;
          workflow: { name: string };
        }>;
        enrollments: Array<{
          id: string;
          status: string;
          currentStep: number;
          stopReason: string | null;
          nextRunAt: string | null;
          sequence: { name: string };
        }>;
        bullmq: { available: boolean; queues: Record<string, { waiting: number; active: number; delayed: number; failed: number }> };
        failedQueueJobs: Array<{ id?: string; name: string; failedReason?: string; attemptsMade: number }>;
      }>('/admin/workflows'),
  });

  const retryMutation = useMutation({
    mutationFn: (id: string) => api.post(`/admin/workflows/executions/${id}/retry`, {}),
    onSuccess: () => {
      pushToast({ title: 'Safe idempotent workflow retry queued', variant: 'success' });
      setRetryId(null);
      void qc.invalidateQueries({ queryKey: ['admin-workflows'] });
    },
    onError: (e) =>
      pushToast({ title: e instanceof ApiClientError ? e.message : 'Retry failed', variant: 'error' }),
  });

  const cancelMutation = useMutation({
    mutationFn: (id: string) => api.post(`/admin/workflows/executions/${id}/cancel`, {}),
    onSuccess: () => {
      pushToast({ title: 'Workflow execution cancelled cleanly', variant: 'success' });
      void qc.invalidateQueries({ queryKey: ['admin-workflows'] });
    },
    onError: (e) =>
      pushToast({ title: e instanceof ApiClientError ? e.message : 'Cancel failed', variant: 'error' }),
  });

  const d = query.data;

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-display font-bold text-[#111827]">Workflows, Sequences &amp; Queues</h1>
        <p className="text-xs text-[#6B7280] mt-0.5">
          Inspect live BullMQ queue depth, DLQ failed jobs, checkpointed executions, and trigger safe retries.
        </p>
      </div>

      {d && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <MetricCard
            label="BullMQ Status"
            value={d.bullmq.available ? 'Online' : 'Postgres Fallback'}
            subtext={`${Object.keys(d.bullmq.queues).length} queues active`}
            icon={<GitBranch className="h-4 w-4" />}
          />
          <MetricCard
            label="Total Workflow Runs"
            value={d.executions.length}
            subtext={`${d.workflows.length} published/draft definitions`}
          />
          <MetricCard
            label="Failed Queue Jobs (DLQ)"
            value={d.failedQueueJobs.length}
            tone={d.failedQueueJobs.length > 0 ? 'warning' : 'success'}
          />
        </div>
      )}

      <Tabs
        value={tab}
        onChange={setTab}
        items={[
          { id: 'executions', label: 'Executions', count: d?.executions.length },
          { id: 'workflows', label: 'Definitions', count: d?.workflows.length },
          { id: 'enrollments', label: 'Sequences', count: d?.enrollments.length },
          { id: 'dlq', label: 'BullMQ DLQ', count: d?.failedQueueJobs.length },
        ]}
      />

      {query.isError ? (
        <ErrorState onRetry={() => query.refetch()} />
      ) : query.isLoading || !d ? (
        <LoadingSkeleton rows={5} />
      ) : tab === 'executions' ? (
        <AdminDataTable
          rows={d.executions}
          rowKey={(e) => e.id}
          emptyTitle="No workflow executions recorded"
          columns={[
            {
              key: 'wf',
              header: 'Workflow',
              render: (e) => (
                <div>
                  <p className="font-semibold">{e.workflow.name}</p>
                  <p className="text-[11px] font-mono text-[#6B7280]">{e.triggerEvent ?? 'manual'}</p>
                </div>
              ),
            },
            { key: 'status', header: 'Status', render: (e) => <StatusIndicator status={e.status} /> },
            {
              key: 'err',
              header: 'Node / Error',
              render: (e) => (
                <span className="text-xs text-[#6B7280]">
                  {e.error ? `${e.currentNodeKey ?? 'node'}: ${e.error}` : e.currentNodeKey ?? '—'}
                </span>
              ),
            },
            {
              key: 'actions',
              header: 'Operations',
              align: 'right',
              render: (e) => (
                <div className="inline-flex items-center gap-1.5">
                  {['FAILED', 'WAITING', 'PENDING'].includes(e.status) && (
                    <Button size="sm" variant="secondary" onClick={() => setRetryId(e.id)}>
                      <RotateCcw className="h-3 w-3" /> Safe Retry
                    </Button>
                  )}
                  {['RUNNING', 'WAITING', 'PENDING'].includes(e.status) && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => cancelMutation.mutate(e.id)}
                    >
                      <XCircle className="h-3.5 w-3.5 text-rose-600" /> Cancel
                    </Button>
                  )}
                </div>
              ),
            },
          ]}
        />
      ) : tab === 'workflows' ? (
        <AdminDataTable
          rows={d.workflows}
          rowKey={(w) => w.id}
          emptyTitle="No workflows configured"
          columns={[
            { key: 'name', header: 'Workflow', render: (w) => <span className="font-semibold">{w.name}</span> },
            {
              key: 'org',
              header: 'Org / Workspace',
              render: (w) => <span>{w.workspace.organization.name} / {w.workspace.name}</span>,
            },
            { key: 'status', header: 'Status', render: (w) => <StatusIndicator status={w.status} /> },
            { key: 'ver', header: 'Version', align: 'right', render: (w) => <span className="font-mono">v{w.version} ({w._count.executions} runs)</span> },
          ]}
        />
      ) : tab === 'enrollments' ? (
        <AdminDataTable
          rows={d.enrollments}
          rowKey={(e) => e.id}
          emptyTitle="No active sequence enrollments"
          columns={[
            { key: 'seq', header: 'Sequence', render: (e) => <span className="font-semibold">{e.sequence.name}</span> },
            { key: 'status', header: 'Status', render: (e) => <StatusIndicator status={e.status} /> },
            { key: 'step', header: 'Step', render: (e) => <span className="font-mono">Step {e.currentStep}</span> },
            { key: 'stop', header: 'Stop Reason', render: (e) => <span className="text-[#6B7280]">{e.stopReason ?? '—'}</span> },
          ]}
        />
      ) : (
        <AdminDataTable
          rows={d.failedQueueJobs}
          rowKey={(j) => String(j.id ?? j.name)}
          emptyTitle="Zero failed BullMQ jobs"
          emptyDescription="Dead-lettered queue jobs appear here when retries are exhausted."
          columns={[
            { key: 'id', header: 'Job ID', render: (j) => <span className="font-mono text-xs">{j.id ?? '—'}</span> },
            { key: 'name', header: 'Job Name', render: (j) => <span className="font-semibold">{j.name}</span> },
            { key: 'attempts', header: 'Attempts', render: (j) => <span className="font-mono">{j.attemptsMade}</span> },
            { key: 'reason', header: 'Failure Reason', render: (j) => <span className="text-rose-700">{j.failedReason ?? 'Unknown error'}</span> },
          ]}
        />
      )}

      <ConfirmationDialog
        open={Boolean(retryId)}
        onClose={() => setRetryId(null)}
        title="Trigger Safe Workflow Retry?"
        description="Completed checkpoint nodes are automatically skipped to prevent duplicate outbound sends or billing charges."
        confirmLabel="Queue Retry"
        danger={false}
        loading={retryMutation.isPending}
        onConfirm={() => {
          if (retryId) retryMutation.mutate(retryId);
        }}
      />
    </div>
  );
}

export function AdminIntegrationsPage() {
  const qc = useQueryClient();
  const pushToast = useToastStore((s) => s.push);
  const [status, setStatus] = useState('ALL');
  const [page, setPage] = useState(1);
  useEffect(() => setPage(1), [status]);
  const [confirmDisableId, setConfirmDisableId] = useState<string | null>(null);

  const query = useQuery({
    queryKey: ['admin-integrations', status, page],
    queryFn: () =>
      api.getWithMeta<{
        integrations: Array<{
          id: string;
          provider: string;
          displayName: string;
          accountEmail: string | null;
          status: string;
          lastSyncedAt: string | null;
          lastError: string | null;
          oauthExpiresAt: string | null;
          organization: { name: string };
          workspace: { name: string };
        }>;
        webhookFailures: Array<{
          id: string;
          provider: string;
          eventType: string;
          error: string | null;
          createdAt: string;
        }>;
      }>(`/admin/integrations?status=${status}&page=${page}&limit=50`),
  });

  const disableMutation = useMutation({
    mutationFn: (id: string) => api.post(`/admin/integrations/${id}/disable`, {}),
    onSuccess: () => {
      pushToast({ title: 'Integration disabled cleanly', variant: 'success' });
      setConfirmDisableId(null);
      void qc.invalidateQueries({ queryKey: ['admin-integrations'] });
    },
  });

  const reauthMutation = useMutation({
    mutationFn: (id: string) => api.post(`/admin/integrations/${id}/mark-reauth`, {}),
    onSuccess: () => {
      pushToast({ title: 'Reauthentication state flagged for workspace', variant: 'success' });
      void qc.invalidateQueries({ queryKey: ['admin-integrations'] });
    },
  });

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-display font-bold text-[#111827]">Integration Health Registry</h1>
        <p className="text-xs text-[#6B7280] mt-0.5">
          Monitor connected provider status, OAuth expiry metadata, webhook verification failures, and disable compromised connections. Credentials remain encrypted at rest.
        </p>
      </div>

      <FilterBar>
        <select
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          className="h-9 px-3 rounded-lg border border-[#E5E7EB] bg-white text-xs"
        >
          <option value="ALL">All Connection States</option>
          {['CONNECTED', 'AWAITING_CREDENTIALS', 'ERROR', 'EXPIRED', 'REQUIRES_REAUTH', 'DISABLED'].map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      </FilterBar>

      <AdminDataTable
        rows={query.data?.data.integrations ?? []}
        page={page}
        totalPages={query.data?.meta.totalPages}
        total={query.data?.meta.total}
        onPageChange={setPage}
        rowKey={(i) => i.id}
        loading={query.isLoading}
        error={query.isError ? 'Failed to load integrations' : null}
        onRetry={() => query.refetch()}
        emptyIcon={<Plug className="h-5 w-5" />}
        emptyTitle="No workspace integrations configured"
        columns={[
          {
            key: 'provider',
            header: 'Provider',
            render: (i) => (
              <div>
                <p className="font-semibold text-[#111827]">{i.displayName}</p>
                <p className="text-[11px] font-mono text-[#6B7280]">
                  {i.provider} {i.accountEmail ? `· ${i.accountEmail}` : ''}
                </p>
              </div>
            ),
          },
          {
            key: 'owner',
            header: 'Tenant / Workspace',
            render: (i) => <span>{i.organization.name} / {i.workspace.name}</span>,
          },
          { key: 'status', header: 'Status', render: (i) => <StatusIndicator status={i.status} /> },
          {
            key: 'sync',
            header: 'Sync / Error',
            render: (i) => (
              <span className="text-xs text-[#6B7280]">
                {i.lastError
                  ? i.lastError.slice(0, 70)
                  : i.lastSyncedAt
                    ? `Synced ${new Date(i.lastSyncedAt).toLocaleString()}`
                    : 'Not synced yet'}
              </span>
            ),
          },
          {
            key: 'actions',
            header: 'Actions',
            align: 'right',
            render: (i) => (
              <div className="inline-flex items-center gap-1.5">
                <Button size="sm" variant="secondary" onClick={() => reauthMutation.mutate(i.id)}>
                  Flag Reauth
                </Button>
                {i.status !== 'DISABLED' && (
                  <Button size="sm" variant="ghost" onClick={() => setConfirmDisableId(i.id)}>
                    <ShieldOff className="h-3.5 w-3.5 text-rose-600" /> Disable
                  </Button>
                )}
              </div>
            ),
          },
        ]}
      />

      {query.data && query.data.data.webhookFailures.length > 0 && (
        <Card className="p-4">
          <h3 className="text-sm font-semibold text-[#111827] mb-2">Recent Inbound Webhook Security Failures</h3>
          <div className="divide-y divide-[#F0F0F0] text-xs">
            {query.data.data.webhookFailures.map((w) => (
              <div key={w.id} className="py-2 flex items-center justify-between gap-2">
                <span className="font-mono">
                  {w.provider} · {w.eventType} · {w.error ?? 'Signature verification failed'}
                </span>
                <span className="text-[#6B7280]">{new Date(w.createdAt).toLocaleString()}</span>
              </div>
            ))}
          </div>
        </Card>
      )}

      <ConfirmationDialog
        open={Boolean(confirmDisableId)}
        onClose={() => setConfirmDisableId(null)}
        title="Disable Tenant Integration?"
        description="Outbound sends and inbound webhooks for this integration will pause immediately until the tenant reconnects."
        confirmLabel="Disable Integration"
        loading={disableMutation.isPending}
        onConfirm={() => {
          if (confirmDisableId) disableMutation.mutate(confirmDisableId);
        }}
      />
    </div>
  );
}

export function AdminInboxMonitorPage() {
  const query = useQuery({
    queryKey: ['admin-inbox-monitor'],
    queryFn: () =>
      api.get<{
        summary: {
          totalConversations: number;
          pendingApprovals: number;
          sentMessages: number;
          failedMessages: number;
          bouncedMessages: number;
        };
        recentFailures: Array<{
          id: string;
          organizationId: string;
          conversationId: string;
          providerName: string | null;
          deliveryStatus: string;
          metadata: Record<string, unknown> | null;
          createdAt: string;
        }>;
      }>('/admin/inbox-monitor'),
  });

  const d = query.data;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-display font-bold text-[#111827]">Inbox &amp; Delivery Monitor</h1>
          <p className="text-xs text-[#6B7280] mt-0.5">
            Privacy-safe operational telemetry for message delivery failures, bounces, and approval backlog. Private message text is never exposed here.
          </p>
        </div>
        <Badge variant="brand">Privacy-Safe Telemetry</Badge>
      </div>

      {query.isError ? (
        <ErrorState onRetry={() => query.refetch()} />
      ) : query.isLoading || !d ? (
        <LoadingSkeleton rows={4} />
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
            <MetricCard label="Conversations" value={d.summary.totalConversations} icon={<Inbox className="h-4 w-4" />} />
            <MetricCard label="Pending Approvals" value={d.summary.pendingApprovals} />
            <MetricCard label="Sent / Delivered" value={d.summary.sentMessages} tone="success" />
            <MetricCard label="Failed Deliveries" value={d.summary.failedMessages} tone={d.summary.failedMessages > 0 ? 'danger' : 'default'} />
            <MetricCard label="Bounced" value={d.summary.bouncedMessages} tone={d.summary.bouncedMessages > 0 ? 'warning' : 'default'} />
          </div>

          <AdminDataTable
            rows={d.recentFailures}
            rowKey={(r) => r.id}
            emptyTitle="Zero delivery failures recorded"
            emptyDescription="Failed or bounced provider delivery attempts will appear here with provider error codes."
            columns={[
              { key: 'provider', header: 'Provider', render: (r) => <span className="font-semibold">{r.providerName ?? 'EMAIL'}</span> },
              { key: 'status', header: 'Delivery Status', render: (r) => <StatusIndicator status={r.deliveryStatus} /> },
              {
                key: 'err',
                header: 'Error Metadata',
                render: (r) => (
                  <span className="text-xs text-[#6B7280] font-mono">
                    {String((r.metadata as { error?: string } | null)?.error ?? 'Delivery rejected by provider')}
                  </span>
                ),
              },
              {
                key: 'time',
                header: 'Timestamp',
                align: 'right',
                render: (r) => <span className="text-xs text-[#6B7280]">{new Date(r.createdAt).toLocaleString()}</span>,
              },
            ]}
          />
        </>
      )}
    </div>
  );
}
