import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Workflow,
  Play,
  Pause,
  Plus,
  Copy,
  CheckCircle2,
  XCircle,
  Sparkles,
  Clock,
  ShieldCheck,
  ListChecks,
  Trash2,
  Save,
  Rocket,
  SlidersHorizontal,
  GitBranch,
  GripVertical,
} from 'lucide-react';
import { api, ApiClientError } from '../../lib/api';
import { useAuthStore } from '../../store/auth';
import { useToastStore } from '../../store/toast';
import { Button } from '../../components/ui/Button';
import { Drawer } from '../../components/ui/Drawer';
import { Input } from '../../components/ui/Input';
import { Badge, Card, EmptyState, Skeleton } from '../../components/ui/Primitives';

type Tab = 'workflows' | 'builder' | 'templates' | 'sequences' | 'executions';

interface DefNode {
  nodeKey: string;
  nodeType: string;
  label: string;
  positionX: number;
  positionY: number;
  config: Record<string, unknown>;
}

interface DefEdge {
  sourceNodeKey: string;
  targetNodeKey: string;
  conditionBranch?: 'true' | 'false' | 'approved' | 'rejected' | 'default';
  label?: string;
}

interface WorkflowDTO {
  id: string;
  name: string;
  description: string | null;
  status: string;
  version: number;
  triggerType: string;
  totalExecutions: number;
  successfulExecutions: number;
  lastExecutedAt: string | null;
  definition: { nodes: DefNode[]; edges: DefEdge[] };
}

interface TemplateDTO {
  key: string;
  name: string;
  description: string;
  category: string;
  triggerType: string;
  requiredIntegrations: string[];
}

interface ExecutionDTO {
  id: string;
  status: string;
  triggerEvent: string | null;
  durationMs: number;
  startedAt: string;
  error: string | null;
  workflow: { name: string };
  nodeExecutions: Array<{ id: string; nodeKey: string; label: string; status: string; durationMs: number }>;
}

interface WorkflowApprovalDTO {
  id: string;
  actionSummary: string;
  status: string;
  createdAt: string;
  execution: { workflow: { name: string } };
}

interface SequenceDTO {
  id: string;
  name: string;
  description: string | null;
  status: string;
  steps: Array<{ id: string; stepOrder: number; delayDays: number; channel: string; subject: string | null }>;
  _count: { enrollments: number };
}

const NODE_LIBRARY = [
  { group: 'Triggers', type: 'trigger', label: 'New Lead Trigger', config: { event: 'lead.created' } },
  { group: 'Triggers', type: 'trigger', label: 'Outbound Reply Trigger', config: { event: 'conversation.message' } },
  { group: 'Triggers', type: 'trigger', label: 'Meeting Booked Trigger', config: { event: 'meeting.booked' } },
  { group: 'Triggers', type: 'trigger', label: 'Meeting No-Show Trigger', config: { event: 'meeting.no_show' } },
  { group: 'AI Nodes', type: 'ai_classify', label: 'AI Classify Message', config: {} },
  { group: 'AI Nodes', type: 'ai_classify', label: 'Sentiment & Intent Gate', config: { intent: 'INTERESTED' } },
  { group: 'AI Nodes', type: 'comm_notify_team', label: 'Generate AI Draft Reply', config: { action: 'generate_draft' } },
  { group: 'Logic', type: 'condition', label: 'If / Else Condition', config: { logic: 'AND', rules: [{ field: 'trigger.score', operator: 'gte', value: 75 }] } },
  { group: 'CRM Actions', type: 'crm_add_note', label: 'Add Lead Note', config: { content: 'Automated workflow note' } },
  { group: 'CRM Actions', type: 'crm_update_lead', label: 'Update Lead Status', config: { status: 'Qualified' } },
  { group: 'Communication', type: 'comm_notify_team', label: 'Notify Sales Team (Slack)', config: { title: 'Workflow Notification' } },
  { group: 'Communication', type: 'crm_update_lead', label: 'Propose / Book Meeting Slot', config: { action: 'propose_meeting' } },
  { group: 'Communication', type: 'comm_notify_team', label: 'Enroll in Follow-up Sequence', config: { action: 'enroll_sequence' } },
  { group: 'Control', type: 'delay', label: 'Delay / Wait', config: { durationMinutes: 60 } },
  { group: 'Control', type: 'request_approval', label: 'Request Human Approval', config: { actionSummary: 'Approve automated action' } },
  { group: 'Integrations', type: 'n8n_trigger', label: 'Execute n8n / Webhook', config: {} },
];

export function AutomationPage() {
  const location = useLocation();
  const isFollowUpsRoute = location.pathname.startsWith('/app/follow-ups');
  const queryClient = useQueryClient();
  const { activeOrgId, activeWorkspaceId } = useAuthStore();
  const pushToast = useToastStore((s) => s.push);

  const [tab, setTab] = useState<Tab>(isFollowUpsRoute ? 'sequences' : 'workflows');
  const [statusFilter, setStatusFilter] = useState<'all' | 'ACTIVE' | 'DRAFT'>('all');
  const [testDrawerOpen, setTestDrawerOpen] = useState(false);
  const [settingsDrawerOpen, setSettingsDrawerOpen] = useState(false);
  const [stopOnReply, setStopOnReply] = useState(true);
  const [stopOnMeeting, setStopOnMeeting] = useState(true);

  useEffect(() => {
    if (isFollowUpsRoute) {
      setTab('sequences');
    }
  }, [isFollowUpsRoute]);
  const [editingWorkflow, setEditingWorkflow] = useState<WorkflowDTO | null>(null);
  const [builderName, setBuilderName] = useState('New Sales Automation');
  const [builderNodes, setBuilderNodes] = useState<DefNode[]>([
    { nodeKey: 'trigger_1', nodeType: 'trigger', label: 'New Lead Created', positionX: 80, positionY: 100, config: { event: 'lead.created' } },
  ]);
  const [builderEdges, setBuilderEdges] = useState<DefEdge[]>([]);
  const [selectedNodeKey, setSelectedNodeKey] = useState<string | null>('trigger_1');
  const [draggingKey, setDraggingKey] = useState<string | null>(null);
  const dragOriginRef = useRef<{
    nodeKey: string;
    startClientX: number;
    startClientY: number;
    origX: number;
    origY: number;
  } | null>(null);

  useEffect(() => {
    if (!draggingKey) return;
    const onMove = (e: PointerEvent) => {
      const orig = dragOriginRef.current;
      if (!orig) return;
      const dx = e.clientX - orig.startClientX;
      const dy = e.clientY - orig.startClientY;
      setBuilderNodes((prev) =>
        prev.map((n) =>
          n.nodeKey === orig.nodeKey
            ? {
                ...n,
                positionX: Math.max(16, Math.round(orig.origX + dx)),
                positionY: Math.max(16, Math.round(orig.origY + dy)),
              }
            : n
        )
      );
    };
    const onUp = () => {
      dragOriginRef.current = null;
      setDraggingKey(null);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [draggingKey]);

  // Sequence creation state
  const [seqName, setSeqName] = useState('');
  const [seqSubject, setSeqSubject] = useState('Quick question about your sales workflow');
  const [seqBody, setSeqBody] = useState('Hi {{firstName}}, wanted to share how Neqtra AI automates lead replies.');

  const metricsQuery = useQuery({
    queryKey: ['workflow-metrics', activeOrgId, activeWorkspaceId],
    queryFn: () =>
      api.get<{
        totalWorkflows: number;
        activeWorkflows: number;
        pausedWorkflows: number;
        executionsToday: number;
        successfulExecutions: number;
        failedExecutions: number;
        awaitingApprovals: number;
        averageDurationMs: number;
      }>('/workflows/metrics'),
    enabled: Boolean(activeOrgId),
  });

  const workflowsQuery = useQuery({
    queryKey: ['workflows', activeOrgId, activeWorkspaceId],
    queryFn: () => api.get<WorkflowDTO[]>('/workflows'),
    enabled: Boolean(activeOrgId),
  });

  const templatesQuery = useQuery({
    queryKey: ['workflow-templates'],
    queryFn: () => api.get<TemplateDTO[]>('/workflows/templates'),
    enabled: tab === 'templates',
  });

  const executionsQuery = useQuery({
    queryKey: ['workflow-executions', activeOrgId, activeWorkspaceId],
    queryFn: () => api.get<ExecutionDTO[]>('/workflows/executions'),
    enabled: tab === 'executions',
  });

  const approvalsQuery = useQuery({
    queryKey: ['workflow-approvals', activeOrgId, activeWorkspaceId],
    queryFn: () => api.get<WorkflowApprovalDTO[]>('/workflows/approvals'),
    enabled: tab === 'executions',
  });

  const sequencesQuery = useQuery({
    queryKey: ['workflow-sequences', activeOrgId, activeWorkspaceId],
    queryFn: () => api.get<SequenceDTO[]>('/workflows/sequences'),
    enabled: tab === 'sequences',
  });

  const cloneTemplateMutation = useMutation({
    mutationFn: (key: string) => api.post<WorkflowDTO>(`/workflows/templates/${key}/clone`),
    onSuccess: (wf) => {
      queryClient.invalidateQueries({ queryKey: ['workflows'] });
      queryClient.invalidateQueries({ queryKey: ['workflow-metrics'] });
      openInBuilder(wf);
      pushToast({ title: 'Template cloned into workspace', variant: 'success' });
    },
  });

  const saveWorkflowMutation = useMutation({
    mutationFn: async () => {
      const payload = {
        name: builderName,
        triggerType: String(builderNodes[0]?.config?.event ?? 'lead.created'),
        definition: { nodes: builderNodes, edges: builderEdges },
      };
      if (editingWorkflow) {
        return api.patch<WorkflowDTO>(`/workflows/${editingWorkflow.id}`, payload);
      }
      return api.post<WorkflowDTO>('/workflows', payload);
    },
    onSuccess: (wf) => {
      setEditingWorkflow(wf);
      queryClient.invalidateQueries({ queryKey: ['workflows'] });
      queryClient.invalidateQueries({ queryKey: ['workflow-metrics'] });
      pushToast({ title: 'Workflow saved', variant: 'success' });
    },
    onError: (err) =>
      pushToast({
        title: 'Save failed',
        description: err instanceof ApiClientError ? err.message : 'Request failed',
        variant: 'error',
      }),
  });

  const publishMutation = useMutation({
    mutationFn: async (id: string) => {
      await api.patch(`/workflows/${id}`, {
        name: builderName,
        triggerType: String(builderNodes[0]?.config?.event ?? 'lead.created'),
        definition: { nodes: builderNodes, edges: builderEdges },
      });
      return api.post<{ workflow: WorkflowDTO }>(`/workflows/${id}/publish`);
    },
    onSuccess: (res) => {
      if (res?.workflow) {
        setEditingWorkflow(res.workflow);
      }
      queryClient.invalidateQueries({ queryKey: ['workflows'] });
      queryClient.invalidateQueries({ queryKey: ['workflow-metrics'] });
      pushToast({ title: 'Immutable workflow version published & activated', variant: 'success' });
    },
  });

  const testRunMutation = useMutation({
    mutationFn: (id: string) =>
      api.post(`/workflows/${id}/execute`, {
        triggerData: { score: 85, messageText: 'Interested in Enterprise demo', dealValueCents: 1500000 },
        syncWait: true,
        useDraft: true,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['workflows'] });
      queryClient.invalidateQueries({ queryKey: ['workflow-executions'] });
      queryClient.invalidateQueries({ queryKey: ['workflow-metrics'] });
      setTab('executions');
      pushToast({ title: 'Workflow test execution completed', variant: 'success' });
    },
  });

  const toggleStatusMutation = useMutation({
    mutationFn: ({ id, status }: { id: string; status: string }) =>
      api.patch(`/workflows/${id}`, { status }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['workflows'] });
      queryClient.invalidateQueries({ queryKey: ['workflow-metrics'] });
    },
  });

  const deleteWorkflowMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/workflows/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['workflows'] });
      queryClient.invalidateQueries({ queryKey: ['workflow-metrics'] });
      pushToast({ title: 'Workflow deleted', variant: 'default' });
    },
  });

  const approvalActionMutation = useMutation({
    mutationFn: ({ id, action }: { id: string; action: 'approve' | 'reject' }) =>
      api.post(`/workflows/approvals/${id}/${action}`, {}),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['workflow-approvals'] });
      queryClient.invalidateQueries({ queryKey: ['workflow-executions'] });
      queryClient.invalidateQueries({ queryKey: ['workflow-metrics'] });
      pushToast({ title: 'Workflow approval decision recorded', variant: 'success' });
    },
  });

  const createSequenceMutation = useMutation({
    mutationFn: () =>
      api.post('/workflows/sequences', {
        name: seqName,
        steps: [
          { delayDays: 0, channel: 'email', subject: seqSubject, bodyTemplate: seqBody },
          { delayDays: 2, channel: 'email', subject: `Re: ${seqSubject}`, bodyTemplate: 'Following up in case this got buried!' },
        ],
      }),
    onSuccess: () => {
      setSeqName('');
      queryClient.invalidateQueries({ queryKey: ['workflow-sequences'] });
      pushToast({ title: 'Sales sequence created', variant: 'success' });
    },
  });

  const openInBuilder = (wf: WorkflowDTO) => {
    setEditingWorkflow(wf);
    setBuilderName(wf.name);
    setBuilderNodes(wf.definition?.nodes ?? []);
    setBuilderEdges(wf.definition?.edges ?? []);
    setSelectedNodeKey(wf.definition?.nodes?.[0]?.nodeKey ?? null);
    setTab('builder');
  };

  const addNodeToCanvas = (item: (typeof NODE_LIBRARY)[number]) => {
    const key = `${item.type}_${builderNodes.length + 1}`;
    const last = builderNodes[builderNodes.length - 1];
    let posX = 24;
    let posY = 24;
    for (let slot = 0; slot < 40; slot++) {
      const candidateX = 24 + (slot % 3) * 240;
      const candidateY = 24 + Math.floor(slot / 3) * 126;
      const collides = builderNodes.some(
        (n) =>
          Math.abs((n.positionX ?? 24) - candidateX) < 220 &&
          Math.abs((n.positionY ?? 24) - candidateY) < 96
      );
      if (!collides) {
        posX = candidateX;
        posY = candidateY;
        break;
      }
    }
    const nextNode: DefNode = {
      nodeKey: key,
      nodeType: item.type,
      label: item.label,
      positionX: posX,
      positionY: posY,
      config: { ...item.config },
    };
    setBuilderNodes([...builderNodes, nextNode]);
    if (last) {
      setBuilderEdges([
        ...builderEdges,
        {
          sourceNodeKey: last.nodeKey,
          targetNodeKey: key,
          conditionBranch:
            last.nodeType === 'condition'
              ? 'true'
              : last.nodeType === 'request_approval'
                ? 'approved'
                : undefined,
        },
      ]);
    }
    setSelectedNodeKey(key);
  };

  const autoArrangeNodes = () => {
    setBuilderNodes((prev) =>
      prev.map((n, idx) => ({
        ...n,
        positionX: 24 + (idx % 3) * 240,
        positionY: 24 + Math.floor(idx / 3) * 126,
      }))
    );
  };

  const selectedNode = builderNodes.find((n) => n.nodeKey === selectedNodeKey) ?? null;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-display font-bold text-[#111827]">
            Automation & Workflow Engine
          </h1>
          <p className="text-xs text-[#6B7280] mt-0.5">
            Visual DAG workflows, immutable versioning, human approval gates, and automated sales
            sequences.
          </p>
        </div>
        <Button
          size="sm"
          onClick={() => {
            setEditingWorkflow(null);
            setBuilderName('Untitled Workflow');
            setBuilderNodes([
              { nodeKey: 'trigger_1', nodeType: 'trigger', label: 'New Lead Created', positionX: 80, positionY: 100, config: { event: 'lead.created' } },
            ]);
            setBuilderEdges([]);
            setSelectedNodeKey('trigger_1');
            setTab('builder');
          }}
        >
          <Plus className="h-3.5 w-3.5" /> New Workflow
        </Button>
      </div>

      {/* Live Metrics */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Card className="p-3.5">
          <p className="text-[11px] text-[#6B7280]">Workflows</p>
          <p className="text-xl font-display font-bold mt-1 tabular-nums">
            {metricsQuery.data?.totalWorkflows ?? 0}{' '}
            <span className="text-xs font-normal text-[#059669]">
              ({metricsQuery.data?.activeWorkflows ?? 0} active)
            </span>
          </p>
        </Card>
        <Card className="p-3.5">
          <p className="text-[11px] text-[#6B7280]">Executions Today</p>
          <p className="text-xl font-display font-bold mt-1 tabular-nums">
            {metricsQuery.data?.executionsToday ?? 0}
          </p>
        </Card>
        <Card className="p-3.5">
          <p className="text-[11px] text-[#6B7280]">Completed / Failed</p>
          <p className="text-xl font-display font-bold mt-1 tabular-nums">
            {metricsQuery.data?.successfulExecutions ?? 0} / {metricsQuery.data?.failedExecutions ?? 0}
          </p>
        </Card>
        <Card className="p-3.5">
          <p className="text-[11px] text-[#6B7280]">Awaiting Approvals</p>
          <p className="text-xl font-display font-bold mt-1 tabular-nums text-[#D97706]">
            {metricsQuery.data?.awaitingApprovals ?? 0}
          </p>
        </Card>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-1.5 border-b border-[#E5E7EB] overflow-x-auto pb-2">
        {[
          { id: 'workflows', label: 'Workflows', icon: Workflow },
          { id: 'builder', label: 'Visual Builder', icon: Sparkles },
          { id: 'templates', label: 'Templates (15)', icon: Copy },
          { id: 'sequences', label: 'Sales Sequences', icon: ListChecks },
          { id: 'executions', label: 'Executions & Approvals', icon: Clock },
        ].map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              onClick={() => setTab(t.id as Tab)}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors ${
                tab === t.id
                  ? 'bg-[#111827] text-white'
                  : 'text-[#4B5563] hover:bg-[#F1F3F6] hover:text-[#111827]'
              }`}
            >
              <Icon className="h-3.5 w-3.5" /> {t.label}
            </button>
          );
        })}
      </div>

      {/* TAB: WORKFLOWS */}
      {tab === 'workflows' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex items-center gap-1 rounded-lg bg-[#F5F5F5] p-1">
              {(
                [
                  { id: 'all', label: 'All workflows' },
                  { id: 'ACTIVE', label: 'Live' },
                  { id: 'DRAFT', label: 'Drafts' },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setStatusFilter(f.id)}
                  className={`px-3 py-1 rounded-md text-xs font-medium transition-all ${
                    statusFilter === f.id
                      ? 'bg-white text-[#141414] shadow-card'
                      : 'text-[#666666] hover:text-[#141414]'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
            <p className="text-[11px] text-[#666666]">
              {(workflowsQuery.data ?? []).filter((w) => statusFilter === 'all' || w.status === statusFilter).length} workflows
            </p>
          </div>
          {workflowsQuery.isLoading ? (
            <Skeleton className="h-32 w-full" />
          ) : !(workflowsQuery.data ?? []).filter((w) => statusFilter === 'all' || w.status === statusFilter).length ? (
            <Card>
              <EmptyState
                icon={<Workflow className="h-5 w-5" />}
                title="No workflows yet"
                description="Clone one of the 15 ready-to-use sales templates or build a custom automation from scratch."
                action={
                  <Button size="sm" onClick={() => setTab('templates')}>
                    Browse 15 Templates
                  </Button>
                }
              />
            </Card>
          ) : (
            (workflowsQuery.data ?? [])
              .filter((w) => statusFilter === 'all' || w.status === statusFilter)
              .map((wf) => (
              <Card key={wf.id} className="p-4 flex flex-wrap items-center justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-sm font-semibold text-[#111827]">{wf.name}</h3>
                    <Badge variant={wf.status === 'ACTIVE' ? 'success' : 'neutral'}>
                      {wf.status}
                    </Badge>
                    <Badge variant="brand">v{wf.version}</Badge>
                  </div>
                  <p className="text-xs text-[#6B7280] mt-0.5">
                    Trigger: {wf.triggerType} · {wf.totalExecutions} runs ({wf.successfulExecutions} succeeded)
                  </p>
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  <Button size="sm" variant="secondary" onClick={() => openInBuilder(wf)}>
                    Open Builder
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    loading={testRunMutation.isPending}
                    onClick={() => testRunMutation.mutate(wf.id)}
                  >
                    <Play className="h-3 w-3" /> Test Run
                  </Button>
                  <Button
                    size="sm"
                    onClick={() =>
                      toggleStatusMutation.mutate({
                        id: wf.id,
                        status: wf.status === 'ACTIVE' ? 'PAUSED' : 'ACTIVE',
                      })
                    }
                  >
                    {wf.status === 'ACTIVE' ? (
                      <>
                        <Pause className="h-3 w-3" /> Pause
                      </>
                    ) : (
                      <>
                        <Play className="h-3 w-3" /> Activate
                      </>
                    )}
                  </Button>
                  <button
                    onClick={() => deleteWorkflowMutation.mutate(wf.id)}
                    className="p-1.5 text-[#6B7280] hover:text-[#DC2626]"
                    aria-label="Delete workflow"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </Card>
            ))
          )}
        </div>
      )}

      {/* TAB: VISUAL BUILDER */}
      {tab === 'builder' && (
        <div className="space-y-4">
          <Card className="p-3.5 flex flex-wrap items-center justify-between gap-3">
            <input
              value={builderName}
              onChange={(e) => setBuilderName(e.target.value)}
              aria-label="Workflow name"
              className="text-sm font-semibold text-[#111827] border border-[#E5E7EB] rounded-lg px-3 h-8 w-full sm:w-96 min-w-0"
            />
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                variant="secondary"
                loading={saveWorkflowMutation.isPending}
                onClick={() => saveWorkflowMutation.mutate()}
              >
                <Save className="h-3.5 w-3.5" /> Save Draft
              </Button>
              {editingWorkflow && (
                <>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => setSettingsDrawerOpen(true)}
                  >
                    <SlidersHorizontal className="h-3.5 w-3.5" /> Settings
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => setTestDrawerOpen(true)}
                  >
                    <Play className="h-3.5 w-3.5" /> Test
                  </Button>
                  <Button
                    size="sm"
                    loading={publishMutation.isPending}
                    onClick={() => publishMutation.mutate(editingWorkflow.id)}
                  >
                    <Rocket className="h-3.5 w-3.5" /> Publish Version
                  </Button>
                </>
              )}
            </div>
          </Card>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {/* Left: Node Library */}
            <Card className="lg:col-span-3 p-3.5 space-y-2 h-fit">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-[#6B7280]">
                Node Library (Click to Add)
              </p>
              <div className="space-y-1.5">
                {NODE_LIBRARY.map((item) => (
                  <button
                    key={`${item.type}-${item.label}`}
                    onClick={() => addNodeToCanvas(item)}
                    className="w-full text-left p-2.5 rounded-lg border border-[#E5E7EB] bg-white hover:bg-[#F8F9FB] text-xs transition-colors"
                  >
                    <p className="font-semibold text-[#111827]">{item.label}</p>
                    <p className="text-[10px] text-[#6B7280]">{item.group}</p>
                  </button>
                ))}
              </div>
            </Card>

            {/* Center: Interactive 2D Drag-and-Drop DAG Canvas */}
            <Card className="lg:col-span-6 p-4 bg-[#FAF8F5] flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-[#666666]">
                  Drag nodes to reposition · {builderNodes.length} nodes · {builderEdges.length} branches
                </p>
                <Button size="sm" variant="secondary" onClick={autoArrangeNodes}>
                  Auto-arrange
                </Button>
              </div>
              <div className="relative w-full h-[460px] rounded-xl border border-[#E5E5E5] bg-white overflow-auto select-none">
                {(() => {
                  const canvasWidth = Math.max(
                    760,
                    ...builderNodes.map((n) => (n.positionX ?? 24) + 240)
                  );
                  const canvasHeight = Math.max(
                    440,
                    ...builderNodes.map((n) => (n.positionY ?? 24) + 120)
                  );
                  return (
                    <div
                      className="relative bg-[radial-gradient(#E5E7EB_1px,transparent_1px)] [background-size:18px_18px]"
                      style={{ width: canvasWidth, height: canvasHeight }}
                    >
                      <svg
                        className="absolute inset-0 pointer-events-none"
                        width={canvasWidth}
                        height={canvasHeight}
                      >
                        <defs>
                          <marker
                            id="wf-arrow"
                            viewBox="0 0 10 10"
                            refX="8"
                            refY="5"
                            markerWidth="6"
                            markerHeight="6"
                            orient="auto-start-reverse"
                          >
                            <path d="M 0 1 L 10 5 L 0 9 z" fill="#64748B" />
                          </marker>
                        </defs>
                        {builderEdges.map((edge, idx) => {
                          const src = builderNodes.find((n) => n.nodeKey === edge.sourceNodeKey);
                          const dst = builderNodes.find((n) => n.nodeKey === edge.targetNodeKey);
                          if (!src || !dst) return null;
                          const x1 = (src.positionX ?? 24) + 105;
                          const y1 = (src.positionY ?? 24) + 74;
                          const x2 = (dst.positionX ?? 24) + 105;
                          const y2 = dst.positionY ?? 24;
                          const midX = (x1 + x2) / 2;
                          const midY = (y1 + y2) / 2;
                          return (
                            <g key={`${edge.sourceNodeKey}-${edge.targetNodeKey}-${idx}`}>
                              <path
                                d={`M ${x1} ${y1} C ${x1} ${midY}, ${x2} ${midY}, ${x2} ${y2}`}
                                fill="none"
                                stroke={
                                  edge.conditionBranch === 'false' ||
                                  edge.conditionBranch === 'rejected'
                                    ? '#DC2626'
                                    : edge.conditionBranch === 'true' ||
                                        edge.conditionBranch === 'approved'
                                      ? '#17823E'
                                      : '#94A3B8'
                                }
                                strokeWidth="1.75"
                                markerEnd="url(#wf-arrow)"
                              />
                              {edge.conditionBranch && (
                                <g transform={`translate(${midX}, ${midY})`}>
                                  <rect
                                    x="-26"
                                    y="-9"
                                    width="52"
                                    height="18"
                                    rx="9"
                                    fill="#FFFFFF"
                                    stroke="#E5E5E5"
                                  />
                                  <text
                                    textAnchor="middle"
                                    dominantBaseline="central"
                                    fontSize="9"
                                    fontWeight="600"
                                    fill="#141414"
                                  >
                                    {edge.conditionBranch}
                                  </text>
                                </g>
                              )}
                            </g>
                          );
                        })}
                      </svg>

                      {builderNodes.map((node) => {
                        const x = node.positionX ?? 24;
                        const y = node.positionY ?? 24;
                        const active = selectedNodeKey === node.nodeKey;
                        return (
                          <div
                            key={node.nodeKey}
                            role="button"
                            tabIndex={0}
                            onClick={() => setSelectedNodeKey(node.nodeKey)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                setSelectedNodeKey(node.nodeKey);
                              }
                            }}
                            onPointerDown={(e) => {
                              setSelectedNodeKey(node.nodeKey);
                              dragOriginRef.current = {
                                nodeKey: node.nodeKey,
                                startClientX: e.clientX,
                                startClientY: e.clientY,
                                origX: x,
                                origY: y,
                              };
                              setDraggingKey(node.nodeKey);
                            }}
                            style={{ left: x, top: y, width: 210 }}
                            className={`absolute p-3 rounded-xl border bg-white shadow-card cursor-grab active:cursor-grabbing transition-shadow ${
                              active
                                ? 'border-[#141414] ring-2 ring-[#141414]/20 z-10'
                                : 'border-[#E5E5E5] hover:border-[#9CA3AF]'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-1.5">
                              <span className="inline-flex items-center gap-1 min-w-0">
                                <GripVertical className="h-3.5 w-3.5 text-[#6B7280] shrink-0" />
                                <span className="text-xs font-semibold text-[#111827] truncate">
                                  {node.label}
                                </span>
                              </span>
                              <Badge variant={node.nodeType.startsWith('ai_') ? 'brand' : 'neutral'}>
                                {node.nodeType}
                              </Badge>
                            </div>
                            <p className="text-[10px] font-mono text-[#6B7280] mt-1 truncate">
                              {node.nodeKey} ({x}, {y})
                            </p>
                          </div>
                        );
                      })}
                    </div>
                  );
                })()}
              </div>
            </Card>

            {/* Right: Node Inspector */}
            <Card className="lg:col-span-3 p-4 space-y-3 h-fit">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-[#6B7280]">
                Node Configuration
              </p>
              {!selectedNode ? (
                <p className="text-xs text-[#6B7280]">Select a node on the canvas to configure it.</p>
              ) : (
                <div className="space-y-3">
                  <Input
                    label="Node Label"
                    value={selectedNode.label}
                    onChange={(e) =>
                      setBuilderNodes((ns) =>
                        ns.map((n) =>
                          n.nodeKey === selectedNode.nodeKey ? { ...n, label: e.target.value } : n
                        )
                      )
                    }
                  />
                  <div>
                    <label className="block text-xs font-medium text-[#374151] mb-1">
                      JSON Config
                    </label>
                    <textarea
                      aria-label="JSON Config"
                      rows={5}
                      value={JSON.stringify(selectedNode.config, null, 2)}
                      onChange={(e) => {
                        try {
                          const parsed = JSON.parse(e.target.value);
                          setBuilderNodes((ns) =>
                            ns.map((n) =>
                              n.nodeKey === selectedNode.nodeKey ? { ...n, config: parsed } : n
                            )
                          );
                        } catch {
                          // wait for valid json
                        }
                      }}
                      className="w-full rounded-lg border border-[#E5E7EB] p-2 font-mono text-[11px]"
                    />
                  </div>
                  <div className="space-y-2 pt-1 border-t border-[#E5E5E5]">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-semibold text-[#141414] flex items-center gap-1">
                        <GitBranch className="h-3.5 w-3.5" /> Outgoing Branches
                      </span>
                      {builderNodes.length > 1 && (
                        <button
                          type="button"
                          onClick={() => {
                            const fallbackTarget = builderNodes.find(
                              (n) => n.nodeKey !== selectedNode.nodeKey
                            );
                            if (!fallbackTarget) return;
                            setBuilderEdges((es) => [
                              ...es,
                              {
                                sourceNodeKey: selectedNode.nodeKey,
                                targetNodeKey: fallbackTarget.nodeKey,
                                conditionBranch:
                                  selectedNode.nodeType === 'condition'
                                    ? 'true'
                                    : selectedNode.nodeType === 'request_approval'
                                      ? 'approved'
                                      : 'default',
                              },
                            ]);
                          }}
                          className="text-[11px] font-semibold text-[#17823E] hover:underline"
                        >
                          + Add Branch
                        </button>
                      )}
                    </div>
                    {builderEdges
                      .map((edge, idx) => ({ edge, idx }))
                      .filter(({ edge }) => edge.sourceNodeKey === selectedNode.nodeKey)
                      .map(({ edge, idx }) => (
                        <div
                          key={`${edge.sourceNodeKey}-${idx}`}
                          className="rounded-lg border border-[#E5E5E5] bg-[#FAF8F5] p-2 space-y-1.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <select
                              aria-label="Branch condition"
                              value={edge.conditionBranch ?? 'default'}
                              onChange={(e) => {
                                const val = e.target.value as DefEdge['conditionBranch'];
                                setBuilderEdges((es) =>
                                  es.map((item, i) =>
                                    i === idx ? { ...item, conditionBranch: val } : item
                                  )
                                );
                              }}
                              className="h-7 rounded border border-[#E5E5E5] bg-white px-2 text-[11px]"
                            >
                              <option value="default">default</option>
                              <option value="true">true</option>
                              <option value="false">false</option>
                              <option value="approved">approved</option>
                              <option value="rejected">rejected</option>
                            </select>
                            <button
                              type="button"
                              onClick={() =>
                                setBuilderEdges((es) => es.filter((_, i) => i !== idx))
                              }
                              className="text-[11px] text-[#DC2626] hover:underline"
                            >
                              Remove
                            </button>
                          </div>
                          <select
                            aria-label="Target node"
                            value={edge.targetNodeKey}
                            onChange={(e) => {
                              const nextTarget = e.target.value;
                              setBuilderEdges((es) =>
                                es.map((item, i) =>
                                  i === idx ? { ...item, targetNodeKey: nextTarget } : item
                                )
                              );
                            }}
                            className="w-full h-7 rounded border border-[#E5E5E5] bg-white px-2 text-[11px]"
                          >
                            {builderNodes
                              .filter((n) => n.nodeKey !== selectedNode.nodeKey)
                              .map((n) => (
                                <option key={n.nodeKey} value={n.nodeKey}>
                                  {n.label} ({n.nodeKey})
                                </option>
                              ))}
                          </select>
                        </div>
                      ))}
                  </div>
                  {selectedNode.nodeType !== 'trigger' && (
                    <Button
                      size="sm"
                      variant="danger"
                      className="w-full"
                      onClick={() => {
                        setBuilderNodes((ns) => ns.filter((n) => n.nodeKey !== selectedNode.nodeKey));
                        setBuilderEdges((es) =>
                          es.filter(
                            (e) =>
                              e.sourceNodeKey !== selectedNode.nodeKey &&
                              e.targetNodeKey !== selectedNode.nodeKey
                          )
                        );
                        setSelectedNodeKey(null);
                      }}
                    >
                      Remove Node
                    </Button>
                  )}
                </div>
              )}
            </Card>
          </div>
        </div>
      )}

      {/* TAB: TEMPLATES */}
      {tab === 'templates' && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {templatesQuery.data?.map((tpl) => (
            <Card key={tpl.key} className="p-5 flex flex-col justify-between gap-4">
              <div>
                <Badge variant="neutral">{tpl.category}</Badge>
                <h3 className="text-sm font-semibold text-[#111827] mt-2">{tpl.name}</h3>
                <p className="text-xs text-[#4B5563] mt-1.5 leading-relaxed">{tpl.description}</p>
              </div>
              <Button
                size="sm"
                variant="secondary"
                loading={cloneTemplateMutation.isPending}
                onClick={() => cloneTemplateMutation.mutate(tpl.key)}
              >
                <Copy className="h-3.5 w-3.5" /> Use Template
              </Button>
            </Card>
          ))}
        </div>
      )}

      {/* TAB: SEQUENCES */}
      {tab === 'sequences' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <Card className="lg:col-span-5 p-5 space-y-3 h-fit">
            <h2 className="text-sm font-semibold text-[#111827]">Create Sales Sequence</h2>
            <p className="text-xs text-[#6B7280]">
              Automatically stops on reply, meeting booked, or contact opt-out/unsubscribe.
            </p>
            <Input
              label="Sequence Name"
              placeholder="Inbound Demo Follow-up (3-Step)"
              value={seqName}
              onChange={(e) => setSeqName(e.target.value)}
            />
            <Input
              label="Step 1 Subject"
              value={seqSubject}
              onChange={(e) => setSeqSubject(e.target.value)}
            />
            <div>
              <label className="block text-xs font-medium text-[#374151] mb-1">Step 1 Body</label>
              <textarea
                aria-label="Step 1 Body"
                rows={3}
                value={seqBody}
                onChange={(e) => setSeqBody(e.target.value)}
                className="w-full rounded-lg border border-[#E5E7EB] p-2.5 text-xs"
              />
            </div>
            <Button
              loading={createSequenceMutation.isPending}
              disabled={seqName.trim().length < 2}
              onClick={() => createSequenceMutation.mutate()}
              className="w-full"
            >
              Create Sequence
            </Button>
          </Card>

          <div className="lg:col-span-7 space-y-3">
            {sequencesQuery.data?.map((seq) => (
              <Card key={seq.id} className="p-4 space-y-2">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-[#111827]">{seq.name}</h3>
                  <Badge variant="success">{seq.status}</Badge>
                </div>
                <p className="text-xs text-[#6B7280]">
                  {seq.steps.length} steps · {seq._count.enrollments} enrolled contacts
                </p>
              </Card>
            ))}
          </div>
        </div>
      )}

      {/* TAB: EXECUTIONS & APPROVALS */}
      {tab === 'executions' && (
        <div className="space-y-5">
          {approvalsQuery.data && approvalsQuery.data.length > 0 && (
            <div className="space-y-2">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-[#D97706] flex items-center gap-1.5">
                <ShieldCheck className="h-4 w-4" /> Pending Workflow Approvals ({approvalsQuery.data.length})
              </h2>
              {approvalsQuery.data.map((ap) => (
                <Card key={ap.id} className="p-4 flex flex-wrap items-center justify-between gap-3 border-[#FDE68A] bg-[#FFFBEB]">
                  <div>
                    <p className="text-sm font-semibold text-[#111827]">{ap.actionSummary}</p>
                    <p className="text-xs text-[#78350F]">Workflow: {ap.execution.workflow.name}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button
                      size="sm"
                      onClick={() => approvalActionMutation.mutate({ id: ap.id, action: 'approve' })}
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" /> Approve & Resume
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => approvalActionMutation.mutate({ id: ap.id, action: 'reject' })}
                    >
                      <XCircle className="h-3.5 w-3.5" /> Reject
                    </Button>
                  </div>
                </Card>
              ))}
            </div>
          )}

          <div className="space-y-3">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[#6B7280]">
              Recent Execution Runs
            </h2>
            {executionsQuery.data?.map((ex) => (
              <Card key={ex.id} className="p-4 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-sm font-semibold text-[#111827]">{ex.workflow.name}</p>
                    <p className="text-[11px] text-[#6B7280] font-mono">
                      {new Date(ex.startedAt).toLocaleString()} · {ex.durationMs}ms
                    </p>
                  </div>
                  <Badge
                    variant={
                      ex.status === 'COMPLETED'
                        ? 'success'
                        : ex.status === 'FAILED'
                          ? 'danger'
                          : 'warning'
                    }
                  >
                    {ex.status}
                  </Badge>
                </div>
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {ex.nodeExecutions.map((ne) => (
                    <Badge key={ne.id} variant={ne.status === 'COMPLETED' ? 'neutral' : 'warning'}>
                      {ne.label} ({ne.status})
                    </Badge>
                  ))}
                </div>
              </Card>
            ))}
          </div>
        </div>
      )}

      {/* Test Workflow Drawer */}
      <Drawer
        open={testDrawerOpen}
        onClose={() => setTestDrawerOpen(false)}
        title={`Test Workflow${editingWorkflow ? `: ${editingWorkflow.name}` : ''}`}
        subtitle="Runs this workflow against the backend execution engine with your saved nodes."
      >
        <div className="space-y-4 text-xs">
          <div className="rounded-xl border border-[#E5E5E5] bg-[#FAF8F5] p-3.5 space-y-2">
            <p className="font-semibold text-[#141414]">Execution Summary</p>
            <p className="text-[#4B5563]">
              Nodes: <span className="font-mono font-semibold">{builderNodes.length}</span> · Edges:{' '}
              <span className="font-mono font-semibold">{builderEdges.length}</span>
            </p>
            <div className="space-y-1.5 pt-1">
              {builderNodes.map((n, idx) => (
                <div
                  key={n.nodeKey}
                  className="flex items-center justify-between rounded-lg bg-white border border-[#E5E5E5] px-2.5 py-1.5"
                >
                  <span className="font-medium text-[#141414]">
                    {idx + 1}. {n.label}
                  </span>
                  <span className="font-mono text-[10px] text-[#666666]">{n.nodeType}</span>
                </div>
              ))}
            </div>
          </div>
          {editingWorkflow && (
            <Button
              size="sm"
              className="w-full"
              loading={testRunMutation.isPending}
              onClick={() => {
                testRunMutation.mutate(editingWorkflow.id);
                setTestDrawerOpen(false);
              }}
            >
              <Play className="h-3.5 w-3.5" /> Execute Workflow Test Run
            </Button>
          )}
        </div>
      </Drawer>

      {/* Workflow Settings Drawer */}
      <Drawer
        open={settingsDrawerOpen}
        onClose={() => setSettingsDrawerOpen(false)}
        title="Workflow Stop & Retry Policy"
        subtitle="Configure global exit conditions and approval safety rules."
      >
        <div className="space-y-4 text-xs">
          <label className="flex items-start justify-between gap-3 rounded-xl border border-[#E5E5E5] p-3.5 cursor-pointer">
            <div>
              <p className="font-semibold text-[#141414]">Stop sequence on prospect reply</p>
              <p className="text-[#666666] mt-0.5">
                Immediately halts pending follow-ups when an inbound message arrives.
              </p>
            </div>
            <input
              type="checkbox"
              checked={stopOnReply}
              onChange={(e) => setStopOnReply(e.target.checked)}
              className="mt-0.5 accent-[#17823E]"
            />
          </label>
          <label className="flex items-start justify-between gap-3 rounded-xl border border-[#E5E5E5] p-3.5 cursor-pointer">
            <div>
              <p className="font-semibold text-[#141414]">Stop sequence on booked meeting</p>
              <p className="text-[#666666] mt-0.5">
                Cancels scheduled workflow reminders once a calendar invite is confirmed.
              </p>
            </div>
            <input
              type="checkbox"
              checked={stopOnMeeting}
              onChange={(e) => setStopOnMeeting(e.target.checked)}
              className="mt-0.5 accent-[#17823E]"
            />
          </label>
          <p className="text-[11px] text-[#666666]">
            Engine-level stop-on-reply and opt-out guards are enforced automatically in backend sequence workers.
          </p>
        </div>
      </Drawer>
    </div>
  );
}
