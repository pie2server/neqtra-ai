import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Activity, Eye, KeyRound, LifeBuoy, Lock, Plus, Settings, Shield } from 'lucide-react';
import { api, ApiClientError } from '../../lib/api';
import { useAuthStore } from '../../store/auth';
import { useToastStore } from '../../store/toast';
import { Badge, Card, Switch, Tabs } from '../../components/ui/Primitives';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { Input } from '../../components/ui/Input';
import {
  AuditTimeline,
  ConfirmationDialog,
  ErrorState,
  LoadingSkeleton,
  MetricCard,
  StatusIndicator,
} from '../../components/admin/AdminPrimitives';
import { AdminDataTable } from '../../components/admin/AdminDataTable';

export function AdminSecurityPage() {
  const [tab, setTab] = useState<'logs' | 'webhooks' | 'impersonations' | 'keys' | 'admins'>('logs');
  const query = useQuery({
    queryKey: ['admin-security-events'],
    queryFn: () =>
      api.get<{
        securityAuditLogs: Array<{
          id: string;
          action: string;
          resource: string;
          createdAt: string;
          user?: { email: string } | null;
          details?: unknown;
        }>;
        webhookFailures: Array<{
          id: string;
          provider: string;
          eventType: string;
          error: string | null;
          createdAt: string;
        }>;
        activeImpersonations: Array<{
          id: string;
          reason: string;
          expiresAt: string;
          endedAt: string | null;
          adminUser: { email: string };
          targetUser: { email: string };
          organization: { name: string };
        }>;
        activeApiKeys: Array<{
          id: string;
          name: string;
          keyPrefix: string;
          scopes: string[];
          organization: { name: string };
          lastUsedAt: string | null;
        }>;
        adminUsers: Array<{
          id: string;
          email: string;
          fullName: string;
          adminPermissions: string[];
          lastLoginAt: string | null;
        }>;
      }>('/admin/security/events'),
  });

  const d = query.data;

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-display font-bold text-[#141414]">Platform Security &amp; Audit Center</h1>
        <p className="text-xs text-[#6B7280] mt-0.5">
          Security audit events, inbound webhook signature failures, customer impersonation logs, API key prefixes, and Super Admin roster.
        </p>
      </div>

      {query.isError ? (
        <ErrorState onRetry={() => query.refetch()} />
      ) : query.isLoading || !d ? (
        <LoadingSkeleton rows={5} />
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <MetricCard label="Security Audit Events" value={d.securityAuditLogs.length} icon={<Lock className="h-4 w-4" />} />
            <MetricCard label="Webhook Failures" value={d.webhookFailures.length} tone={d.webhookFailures.length > 0 ? 'warning' : 'default'} />
            <MetricCard label="Impersonation Sessions" value={d.activeImpersonations.length} icon={<Eye className="h-4 w-4" />} />
            <MetricCard label="Active API Keys" value={d.activeApiKeys.length} icon={<KeyRound className="h-4 w-4" />} />
          </div>

          <Tabs
            value={tab}
            onChange={setTab}
            items={[
              { id: 'logs', label: 'Security Logs', count: d.securityAuditLogs.length },
              { id: 'webhooks', label: 'Webhook Failures', count: d.webhookFailures.length },
              { id: 'impersonations', label: 'Impersonations', count: d.activeImpersonations.length },
              { id: 'keys', label: 'API Key Inventory', count: d.activeApiKeys.length },
              { id: 'admins', label: 'Super Admins', count: d.adminUsers.length },
            ]}
          />

          {tab === 'logs' && (
            <Card className="p-4">
              <AuditTimeline events={d.securityAuditLogs} />
            </Card>
          )}

          {tab === 'webhooks' && (
            <AdminDataTable
              rows={d.webhookFailures}
              rowKey={(w) => w.id}
              emptyTitle="Zero webhook security failures"
              columns={[
                { key: 'prov', header: 'Provider', render: (w) => <span className="font-semibold">{w.provider}</span> },
                { key: 'ev', header: 'Event Type', render: (w) => <span className="font-mono">{w.eventType}</span> },
                { key: 'err', header: 'Error', render: (w) => <span className="text-rose-700">{w.error ?? 'Invalid signature'}</span> },
                { key: 'at', header: 'Timestamp', align: 'right', render: (w) => <span>{new Date(w.createdAt).toLocaleString()}</span> },
              ]}
            />
          )}

          {tab === 'impersonations' && (
            <AdminDataTable
              rows={d.activeImpersonations}
              rowKey={(s) => s.id}
              emptyTitle="No impersonation sessions recorded"
              columns={[
                { key: 'adm', header: 'Admin', render: (s) => <span className="font-medium">{s.adminUser.email}</span> },
                { key: 'tgt', header: 'Target / Org', render: (s) => <span>{s.targetUser.email} ({s.organization.name})</span> },
                { key: 'rsn', header: 'Explicit Reason', render: (s) => <span>{s.reason}</span> },
                {
                  key: 'state',
                  header: 'State',
                  align: 'right',
                  render: (s) => (
                    <StatusIndicator status={s.endedAt ? 'ENDED' : new Date(s.expiresAt) < new Date() ? 'EXPIRED' : 'ACTIVE'} />
                  ),
                },
              ]}
            />
          )}

          {tab === 'keys' && (
            <AdminDataTable
              rows={d.activeApiKeys}
              rowKey={(k) => k.id}
              emptyTitle="No active API keys"
              columns={[
                { key: 'name', header: 'Name / Prefix', render: (k) => <span>{k.name} (<code className="font-mono">{k.keyPrefix}...</code>)</span> },
                { key: 'org', header: 'Organization', render: (k) => <span>{k.organization.name}</span> },
                { key: 'scopes', header: 'Scopes', render: (k) => <span className="font-mono text-[11px]">{k.scopes.join(', ') || '*'}</span> },
              ]}
            />
          )}

          {tab === 'admins' && (
            <AdminDataTable
              rows={d.adminUsers}
              rowKey={(a) => a.id}
              columns={[
                { key: 'name', header: 'Super Admin', render: (a) => <span>{a.fullName} ({a.email})</span> },
                {
                  key: 'perms',
                  header: 'Permissions',
                  render: (a) => (
                    <div className="flex flex-wrap gap-1">
                      {a.adminPermissions.map((p) => (
                        <Badge key={p} variant="brand">{p}</Badge>
                      ))}
                    </div>
                  ),
                },
              ]}
            />
          )}
        </>
      )}
    </div>
  );
}

export function AdminSupportPage() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const pushToast = useToastStore((s) => s.push);
  const startImpersonation = useAuthStore((s) => s.startImpersonation);

  const [newTicketOpen, setNewTicketOpen] = useState(false);
  const [impOpen, setImpOpen] = useState(false);
  const [ticketForm, setTicketForm] = useState({
    organizationId: '',
    subject: '',
    description: '',
    severity: 'MEDIUM',
  });
  const [impForm, setImpForm] = useState({
    organizationId: '',
    reason: '',
  });

  const orgsQuery = useQuery({
    queryKey: ['admin-support-orgs'],
    queryFn: () => api.get<Array<{ id: string; name: string }>>('/admin/tenants'),
  });

  const ticketsQuery = useQuery({
    queryKey: ['admin-support-tickets'],
    queryFn: () =>
      api.get<
        Array<{
          id: string;
          subject: string;
          description: string;
          severity: string;
          status: string;
          createdAt: string;
          organization: { id: string; name: string };
          assignedAdmin?: { email: string } | null;
        }>
      >('/admin/support/tickets'),
  });

  const createTicketMutation = useMutation({
    mutationFn: () => api.post('/admin/support/tickets', ticketForm),
    onSuccess: () => {
      pushToast({ title: 'Support ticket created', variant: 'success' });
      setNewTicketOpen(false);
      setTicketForm({ organizationId: '', subject: '', description: '', severity: 'MEDIUM' });
      void qc.invalidateQueries({ queryKey: ['admin-support-tickets'] });
    },
    onError: (e) =>
      pushToast({ title: e instanceof ApiClientError ? e.message : 'Ticket creation failed', variant: 'error' }),
  });

  const resolveTicketMutation = useMutation({
    mutationFn: (id: string) => api.patch(`/admin/support/tickets/${id}`, { status: 'RESOLVED' }),
    onSuccess: () => {
      pushToast({ title: 'Ticket marked resolved', variant: 'success' });
      void qc.invalidateQueries({ queryKey: ['admin-support-tickets'] });
    },
  });

  const impMutation = useMutation({
    mutationFn: () =>
      api.post<{
        accessToken: string;
        impersonation: {
          sessionId: string;
          adminUserId: string;
          targetUserId: string;
          targetEmail: string;
          organizationId: string;
          organizationName: string;
          reason: string;
          expiresAt: string;
        };
        targetWorkspaceId: string | null;
      }>('/admin/support/impersonate', impForm),
    onSuccess: (res) => {
      startImpersonation({
        accessToken: res.accessToken,
        impersonation: res.impersonation,
        workspaceId: res.targetWorkspaceId,
      });
      setImpOpen(false);
      pushToast({ title: `Inspection mode started for ${res.impersonation.organizationName}`, variant: 'default' });
      navigate('/app');
    },
    onError: (e) =>
      pushToast({ title: e instanceof ApiClientError ? e.message : 'Impersonation blocked', variant: 'error' }),
  });

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-display font-bold text-[#141414]">Customer Support &amp; Controlled Inspection</h1>
          <p className="text-xs text-[#6B7280] mt-0.5">
            Track escalated customer issues and start audited, time-boxed (30m) read-safe support inspection sessions.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button size="sm" variant="secondary" onClick={() => setImpOpen(true)}>
            <Eye className="h-3.5 w-3.5" /> Start Customer Inspection
          </Button>
          <Button size="sm" onClick={() => setNewTicketOpen(true)}>
            <Plus className="h-3.5 w-3.5" /> New Ticket
          </Button>
        </div>
      </div>

      <AdminDataTable
        rows={ticketsQuery.data ?? []}
        rowKey={(t) => t.id}
        loading={ticketsQuery.isLoading}
        error={ticketsQuery.isError ? 'Failed to load tickets' : null}
        onRetry={() => ticketsQuery.refetch()}
        emptyIcon={<LifeBuoy className="h-5 w-5" />}
        emptyTitle="No open customer support tickets"
        emptyDescription="Create an operational issue ticket when investigating customer incidents."
        columns={[
          {
            key: 'subject',
            header: 'Issue',
            render: (t) => (
              <div>
                <p className="font-semibold text-[#141414]">{t.subject}</p>
                <p className="text-[11px] text-[#6B7280] truncate max-w-md">{t.description}</p>
              </div>
            ),
          },
          { key: 'org', header: 'Organization', render: (t) => <span>{t.organization.name}</span> },
          { key: 'sev', header: 'Severity', render: (t) => <StatusIndicator status={t.severity} /> },
          { key: 'status', header: 'Status', render: (t) => <StatusIndicator status={t.status} /> },
          {
            key: 'act',
            header: 'Actions',
            align: 'right',
            render: (t) =>
              t.status !== 'RESOLVED' ? (
                <Button size="sm" variant="secondary" onClick={() => resolveTicketMutation.mutate(t.id)}>
                  Resolve
                </Button>
              ) : (
                <span className="text-xs text-[#6B7280]">Resolved</span>
              ),
          },
        ]}
      />

      <Modal
        open={newTicketOpen}
        onClose={() => setNewTicketOpen(false)}
        title="Create Customer Support Ticket"
        footer={
          <>
            <Button variant="secondary" size="sm" onClick={() => setNewTicketOpen(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              loading={createTicketMutation.isPending}
              disabled={!ticketForm.organizationId || ticketForm.subject.trim().length < 3}
              onClick={() => createTicketMutation.mutate()}
            >
              Create Ticket
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <div>
            <label className="text-xs font-medium text-[#141414]">Organization</label>
            <select
              value={ticketForm.organizationId}
              onChange={(e) => setTicketForm((f) => ({ ...f, organizationId: e.target.value }))}
              className="w-full h-9 mt-1 px-3 rounded-lg border border-[#E5E5E5] text-xs bg-white"
            >
              <option value="">Select organization...</option>
              {(orgsQuery.data ?? []).map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
          </div>
          <Input
            label="Subject"
            value={ticketForm.subject}
            onChange={(e) => setTicketForm((f) => ({ ...f, subject: e.target.value }))}
          />
          <div>
            <label className="text-xs font-medium text-[#141414]">Severity</label>
            <select
              value={ticketForm.severity}
              onChange={(e) => setTicketForm((f) => ({ ...f, severity: e.target.value }))}
              className="w-full h-9 mt-1 px-3 rounded-lg border border-[#E5E5E5] text-xs bg-white"
            >
              {['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="text-xs font-medium text-[#141414]">Description</label>
            <textarea
              rows={3}
              value={ticketForm.description}
              onChange={(e) => setTicketForm((f) => ({ ...f, description: e.target.value }))}
              className="w-full mt-1 p-2.5 rounded-lg border border-[#E5E5E5] text-xs"
            />
          </div>
        </div>
      </Modal>

      <Modal
        open={impOpen}
        onClose={() => setImpOpen(false)}
        title="Start Audited Customer Inspection (Impersonation)"
        description="Generates a 30-minute scoped customer session. Super Admin access, API key creation, webhook secret rotation, and billing checkout are disabled while active."
        footer={
          <>
            <Button variant="secondary" size="sm" onClick={() => setImpOpen(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              loading={impMutation.isPending}
              disabled={!impForm.organizationId || impForm.reason.trim().length < 8}
              onClick={() => impMutation.mutate()}
            >
              Start Audited Inspection
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <div>
            <label className="text-xs font-medium text-[#141414]">Target Organization</label>
            <select
              value={impForm.organizationId}
              onChange={(e) => setImpForm((f) => ({ ...f, organizationId: e.target.value }))}
              className="w-full h-9 mt-1 px-3 rounded-lg border border-[#E5E5E5] text-xs bg-white"
            >
              <option value="">Select organization...</option>
              {(orgsQuery.data ?? []).map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
          </div>
          <Input
            label="Audit Reason (min 8 characters)"
            value={impForm.reason}
            onChange={(e) => setImpForm((f) => ({ ...f, reason: e.target.value }))}
            placeholder="Ticket #412: verify workflow enrollment timezone trigger"
          />
        </div>
      </Modal>
    </div>
  );
}

export function AdminSystemHealthPage() {
  const query = useQuery({
    queryKey: ['admin-system-health-full'],
    queryFn: () =>
      api.get<{
        status: string;
        database: { status: string; latencyMs: number };
        redis: { configured: boolean; connected: boolean; latencyMs?: number };
        bullmq: { available: boolean; queues: Record<string, { waiting: number; active: number; delayed: number; failed: number }> };
        worker: {
          running: boolean;
          bullmqRunning?: boolean;
          recoveredStalledExecutions?: number;
          processedSchedules?: number;
          lastRunAt?: string | null;
        };
        storage: { configured: boolean; bucket: string | null };
        integrationsHealth: { total: number; errors: number };
        aiProvidersHealth: { total: number; errors: number };
        emailFailures24h: number;
        webhookFailures24h: number;
        recentFailedWorkflows: Array<{ id: string; error: string | null; startedAt: string }>;
        process: { uptimeSec: number; rssMb: number; heapUsedMb: number; nodeVersion: string };
      }>('/admin/system-health'),
    refetchInterval: 15_000,
  });

  const d = query.data;

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-display font-bold text-[#141414]">System Health &amp; Telemetry</h1>
          <p className="text-xs text-[#6B7280] mt-0.5">
            Live database, Redis, BullMQ queues, background scheduler, object storage, and error telemetry.
          </p>
        </div>
        {d && <StatusIndicator status={d.status} />}
      </div>

      {query.isError ? (
        <ErrorState onRetry={() => query.refetch()} />
      ) : query.isLoading || !d ? (
        <LoadingSkeleton rows={5} />
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <MetricCard
              label="PostgreSQL Connectivity"
              value={`${d.database.latencyMs} ms`}
              subtext={d.database.status}
              icon={<Activity className="h-4 w-4 text-[#17823E]" />}
              tone="success"
            />
            <MetricCard
              label="Redis 7 Health"
              value={d.redis.connected ? 'Connected' : 'Offline'}
              subtext={d.redis.connected ? `Ping ${d.redis.latencyMs ?? 0}ms` : 'Fallback active'}
              tone={d.redis.connected ? 'success' : 'warning'}
            />
            <MetricCard
              label="S3 Storage Config"
              value={d.storage.configured ? 'Configured' : 'Unconfigured'}
              subtext={d.storage.bucket ? `Bucket: ${d.storage.bucket}` : 'Set S3_ACCESS_KEY/SECRET_KEY'}
              tone={d.storage.configured ? 'success' : 'warning'}
            />
            <MetricCard
              label="24h Delivery / Webhook Errors"
              value={`${d.emailFailures24h} / ${d.webhookFailures24h}`}
              subtext={`Integrations err: ${d.integrationsHealth.errors} · AI err: ${d.aiProvidersHealth.errors}`}
              tone={d.emailFailures24h + d.webhookFailures24h > 0 ? 'warning' : 'default'}
            />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card className="p-5 space-y-2 text-xs">
              <h3 className="text-sm font-semibold text-[#141414]">BullMQ Queues</h3>
              {Object.entries(d.bullmq.queues).map(([name, counts]) => (
                <div key={name} className="py-2 border-b border-[#F0F0F0] flex justify-between">
                  <span className="font-mono font-semibold">{name}</span>
                  <span className="font-mono text-[#6B7280]">
                    wait {counts.waiting} · act {counts.active} · del {counts.delayed} · fail {counts.failed}
                  </span>
                </div>
              ))}
            </Card>

            <Card className="p-5 space-y-2 text-xs">
              <h3 className="text-sm font-semibold text-[#141414]">API Process &amp; Worker Telemetry</h3>
              <div className="flex justify-between py-1.5 border-b border-[#F0F0F0]">
                <span className="text-[#6B7280]">Node Runtime</span>
                <span className="font-mono">{d.process.nodeVersion} · Uptime {d.process.uptimeSec}s</span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-[#F0F0F0]">
                <span className="text-[#6B7280]">Memory (RSS / Heap)</span>
                <span className="font-mono">{d.process.rssMb}MB / {d.process.heapUsedMb}MB</span>
              </div>
              <div className="flex justify-between py-1.5">
                <span className="text-[#6B7280]">Worker Loop &amp; Recovery</span>
                <span className="font-mono">
                  {d.worker.bullmqRunning ? 'BullMQ Active' : d.worker.running ? 'Polling' : 'Idle'} ·{' '}
                  {d.worker.recoveredStalledExecutions ?? 0} stalled recovered
                </span>
              </div>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}

export function AdminSettingsPage() {
  const qc = useQueryClient();
  const pushToast = useToastStore((s) => s.push);
  const [confirmSave, setConfirmSave] = useState<{ key: string; value: unknown } | null>(null);

  const query = useQuery({
    queryKey: ['admin-settings'],
    queryFn: () =>
      api.get<
        Array<{
          id: string | null;
          key: string;
          value: unknown;
          description: string | null;
          isPublicSafe: boolean;
        }>
      >('/admin/settings'),
  });

  const saveMutation = useMutation({
    mutationFn: (payload: { key: string; value: unknown }) => api.put('/admin/settings', payload),
    onSuccess: () => {
      pushToast({ title: 'Platform setting updated & audited', variant: 'success' });
      setConfirmSave(null);
      void qc.invalidateQueries({ queryKey: ['admin-settings'] });
    },
    onError: (e) =>
      pushToast({ title: e instanceof ApiClientError ? e.message : 'Save failed', variant: 'error' }),
  });

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-display font-bold text-[#141414]">Platform Settings &amp; Guardrails</h1>
        <p className="text-xs text-[#6B7280] mt-0.5">
          Manage platform-wide maintenance controls, self-serve registration status, default plans, and trial limits. Infrastructure secrets stay strictly outside UI state.
        </p>
      </div>

      {query.isError ? (
        <ErrorState onRetry={() => query.refetch()} />
      ) : query.isLoading ? (
        <LoadingSkeleton rows={4} />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {(query.data ?? []).map((item) => {
            const isBool = typeof item.value === 'boolean';
            return (
              <Card key={item.key} className="p-4 flex flex-col justify-between gap-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <Settings className="h-3.5 w-3.5 text-[#6B7280]" />
                      <span className="font-mono text-xs font-semibold text-[#141414]">{item.key}</span>
                    </div>
                    <p className="text-xs text-[#6B7280] mt-1">{item.description ?? 'Operational configuration'}</p>
                  </div>
                  {isBool && (
                    <Switch
                      checked={Boolean(item.value)}
                      onChange={(next) => setConfirmSave({ key: item.key, value: next })}
                      ariaLabel={`Toggle ${item.key}`}
                    />
                  )}
                </div>
                {!isBool && (
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      defaultValue={String(item.value ?? '')}
                      id={`setting-${item.key}`}
                      className="flex-1 h-8 px-2.5 rounded-lg border border-[#E5E5E5] text-xs font-mono"
                    />
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        const el = document.getElementById(`setting-${item.key}`) as HTMLInputElement | null;
                        if (!el) return;
                        const raw = el.value.trim();
                        const parsed = /^\d+$/.test(raw) ? Number(raw) : raw;
                        setConfirmSave({ key: item.key, value: parsed });
                      }}
                    >
                      Save
                    </Button>
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}

      <ConfirmationDialog
        open={Boolean(confirmSave)}
        onClose={() => setConfirmSave(null)}
        title={`Update Platform Setting "${confirmSave?.key}"?`}
        description={`New value: ${JSON.stringify(confirmSave?.value)}. This affects platform-wide behavior and writes an AuditLog entry.`}
        confirmLabel="Apply Setting"
        danger={confirmSave?.key === 'maintenance_mode' || confirmSave?.key === 'signups_enabled'}
        loading={saveMutation.isPending}
        onConfirm={() => {
          if (confirmSave) saveMutation.mutate(confirmSave);
        }}
      />
    </div>
  );
}
