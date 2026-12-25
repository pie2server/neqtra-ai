import { useEffect, useState } from 'react';
import { hasPermission } from '@neqtra/types';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { DialogOverlay } from '../../components/ui/Modal';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bot,
  Play,
  Pause,
  CheckCircle2,
  XCircle,
  Sparkles,
  Cpu,
  ShieldCheck,
  BarChart3,
  Plus,
  Send,
  AlertTriangle,
  MessageSquare,
  LayoutGrid,
  List,
  Pencil,
  Trash2,
  Copy,
  Archive,
  ArchiveRestore,
  Search,
} from 'lucide-react';
import { api, ApiClientError } from '../../lib/api';
import { proposalTime, type MeetingProposal } from '../../lib/bookings';
import { useAuthStore } from '../../store/auth';
import { useToastStore } from '../../store/toast';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Badge, Card, EmptyState, Skeleton } from '../../components/ui/Primitives';
import { AskFirstPicker } from '../../components/agents/AskFirstPicker';
import { ChannelPicker } from '../../components/agents/ChannelPicker';
import { CorbelCount } from '../../components/charts/CorbelCharts';
import { CORBEL_SHELL_THEMES, useCorbelPalette } from '../../styles/corbel-shell-theme';

const TAB_IDS = ['agents', 'playground', 'approvals', 'providers', 'usage'] as const;
type Tab = (typeof TAB_IDS)[number];

const MODES = {
  APPROVAL_REQUIRED: 'Review every draft',
  SUGGEST_ONLY: 'Suggest only',
  AUTONOMOUS: 'Send automatically',
} as const;

const STYLES = ['professional', 'friendly', 'conversational', 'formal', 'persuasive', 'concise'];

const PROVIDER_PRESETS: Record<string, { label: string; model: string; keyUrl?: string }> = {
  OPENAI: { label: 'OpenAI', model: 'gpt-6-luna', keyUrl: 'https://platform.openai.com/api-keys' },
  GEMINI: {
    label: 'Google Gemini',
    model: 'gemini-3.8-flash',
    keyUrl: 'https://aistudio.google.com/apikey',
  },
  ANTHROPIC: {
    label: 'Anthropic',
    model: 'claude-opus-5-5',
    keyUrl: 'https://platform.claude.com/settings/keys',
  },
  OLLAMA: { label: 'Ollama (Local)', model: 'llama3.2' },
  OPENAI_COMPATIBLE: { label: 'OpenAI-Compatible Endpoint', model: '' },
};

const CHATGPT_USAGE_URL = 'https://chatgpt.com/settings/usage';

/** What OpenAI's sign-in came back with, when it didn't work. */
const CHATGPT_PROBLEMS: Record<string, string> = {
  declined: 'ChatGPT was not allowed to share your plan. Try again and approve the request.',
  expired: 'The sign-in took too long. Try again.',
  wrong_account:
    'That is a different ChatGPT account than before. Choose "Use a different account" to switch.',
  failed: 'OpenAI did not complete the sign-in. Try again in a minute.',
};

const readable = (value: string) => {
  const text = value.replace(/_/g, ' ').toLowerCase();
  return text.charAt(0).toUpperCase() + text.slice(1);
};

const errorText = (err: unknown) =>
  err instanceof ApiClientError ? err.message : 'Please try again.';

interface AgentDTO {
  id: string;
  name: string;
  description: string | null;
  type: string;
  executionMode: 'SUGGEST_ONLY' | 'APPROVAL_REQUIRED' | 'AUTONOMOUS';
  status: string;
  currentVersion: number;
  dailyBudgetUsd: number;
  modelId: string | null;
  testedAt: string | null;
  configuration: {
    systemInstructions: string;
    communicationStyle: string;
    temperature: number;
    maxOutputTokens: number;
    maxDailyActions: number;
    connectedChannels: string[];
    approvalSettings: { askFor?: string[] } | null;
  } | null;
  _count: { executions: number; approvals: number; versions: number };
}

interface ProviderDTO {
  id: string;
  scope: string;
  name: string;
  type: string;
  baseUrl: string | null;
  hasApiKey: boolean;
  chatgptPlan: boolean;
  ready: boolean;
  defaultModelKey: string | null;
  status: string;
  lastError: string | null;
  models: Array<{ id: string; modelKey: string; displayName: string }>;
}

interface ApprovalDTO {
  id: string;
  proposedReply: string;
  proposedMeeting: MeetingProposal | null;
  status: string;
  createdAt: string;
  agent: { name: string } | null;
  conversation: {
    id: string;
    subject: string | null;
    channel: string;
    contact: { firstName: string; lastName: string | null; email: string | null; company: string | null };
    messages: Array<{ bodyText: string; direction: string }>;
  };
  explainability?: {
    intent: string | null;
    sentiment: string | null;
    priority: string | null;
    confidence: number | null;
    summary: string | null;
    safetyFlags: string[];
    safeToAutoSend: boolean | null;
    modelKey: string | null;
    citations: Array<{ documentTitle: string; excerpt: string; score: number | null }>;
  } | null;
}

interface PlaygroundResult {
  sessionId: string;
  reply: string;
  classification: {
    intent: string;
    sentiment: string;
    priority: string;
    confidence: number;
    summary: string;
    recommended_action: string;
    requires_human_review: boolean;
  };
  leadScore: { score: number; band: string; reason: string };
  citations: Array<{ documentTitle: string; score: number; excerpt: string }>;
  safety: { safeToAutoSend: boolean; flags: string[] };
  usage: { modelKey: string; inputTokens: number; outputTokens: number; estimatedCostUsd: number; latencyMs: number };
}

const customerMessage = (ap: ApprovalDTO) =>
  ap.conversation.messages.find((m) => m.direction === 'INBOUND')?.bodyText;

export function AgentsPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user, activeOrgId, activeWorkspaceId } = useAuthStore();
  const pushToast = useToastStore((s) => s.push);
  const [palette] = useCorbelPalette();
  const shellTheme = CORBEL_SHELL_THEMES[palette];

  const role = user?.organizations.find((o) => o.id === activeOrgId)?.role ?? '';
  const can = (permission: Parameters<typeof hasPermission>[1]) =>
    hasPermission(role, permission);
  const canEdit = can('agents:write');
  const canActivate = can('agents:activate');
  const canApprove = can('inbox:approve');

  // The tab lives in the URL, so links and the back button work
  const [searchParams, setSearchParams] = useSearchParams();
  const tab = TAB_IDS.find((t) => t === searchParams.get('tab')) ?? 'agents';
  const setTab = (next: Tab) => setSearchParams(next === 'agents' ? {} : { tab: next });
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [agentToDelete, setAgentToDelete] = useState<AgentDTO | null>(null);
  const [editing, setEditing] = useState<{
    id: string;
    name: string;
    executionMode: AgentDTO['executionMode'];
    communicationStyle: string;
    systemInstructions: string;
    modelId: string;
    maxDailyActions: string;
    dailyBudgetUsd: string;
    connectedChannels: string[];
    askFor: string[];
  } | null>(null);

  // Playground state
  const [playAgentId, setPlayAgentId] = useState('');
  const [playInput, setPlayInput] = useState('');
  const [playResult, setPlayResult] = useState<(PlaygroundResult & { message: string }) | null>(null);

  // Provider form
  const [provForm, setProvForm] = useState({
    name: 'OpenAI',
    type: 'OPENAI',
    apiKey: '',
    baseUrl: '',
    defaultModelKey: PROVIDER_PRESETS.OPENAI.model,
  });

  // Approval edit buffer
  const [removingProviderId, setRemovingProviderId] = useState<string | null>(null);
  const [editingApprovalId, setEditingApprovalId] = useState<string | null>(null);
  const [editedText, setEditedText] = useState('');
  const [skipMeeting, setSkipMeeting] = useState(false);

  // Budget form
  const [dailyBudget, setDailyBudget] = useState('25');
  const [monthlyBudget, setMonthlyBudget] = useState('500');

  const agentsQuery = useQuery({
    queryKey: ['ai-agents', activeOrgId, activeWorkspaceId],
    queryFn: () => api.get<AgentDTO[]>('/ai/agents'),
    enabled: Boolean(activeOrgId),
  });
  const [showArchived, setShowArchived] = useState(false);
  const [agentSearch, setAgentSearch] = useState('');
  const archivedQuery = useQuery({
    queryKey: ['ai-agents', activeOrgId, activeWorkspaceId, 'archived'],
    queryFn: () => api.get<AgentDTO[]>('/ai/agents?archived=true'),
    enabled: Boolean(activeOrgId) && showArchived,
  });
  const shownQuery = showArchived ? archivedQuery : agentsQuery;
  const wantedName = agentSearch.trim().toLowerCase();
  const shownAgents = (shownQuery.data ?? []).filter((a) =>
    `${a.name} ${a.description ?? ''}`.toLowerCase().includes(wantedName)
  );

  const providersQuery = useQuery({
    queryKey: ['ai-providers', activeOrgId],
    queryFn: () => api.get<ProviderDTO[]>('/ai/providers'),
    enabled: Boolean(activeOrgId),
  });

  const approvalsQuery = useQuery({
    queryKey: ['ai-approvals', activeOrgId, activeWorkspaceId],
    queryFn: () => api.get<ApprovalDTO[]>('/ai/approvals?status=PENDING'),
    enabled: Boolean(activeOrgId),
    refetchInterval: 60_000,
  });

  const aiReady = providersQuery.data?.some((p) => p.ready);

  const autoReplyQuery = useQuery({
    queryKey: ['auto-reply', activeOrgId, activeWorkspaceId],
    queryFn: () =>
      api.get<{ mode: 'OFF' | 'DRAFT' | 'SEND'; agent: string | null; mailbox: string | null }>(
        '/conversations/auto-reply'
      ),
    enabled: Boolean(activeOrgId),
  });

  const budgetQuery = useQuery({
    queryKey: ['ai-budgets', activeOrgId],
    queryFn: () =>
      api.get<Array<{ workspaceId: string | null; dailyLimitUsd: number; monthlyLimitUsd: number }>>(
        '/ai/budgets'
      ),
    enabled: tab === 'usage',
  });
  const savedBudget = budgetQuery.data?.find((b) => !b.workspaceId);
  useEffect(() => {
    if (!savedBudget) return;
    setDailyBudget(String(savedBudget.dailyLimitUsd));
    setMonthlyBudget(String(savedBudget.monthlyLimitUsd));
  }, [savedBudget]);

  // Agents also decide who answers the inbox and what the dashboard shows
  const refreshAgents = () => {
    for (const key of ['ai-agents', 'auto-reply', 'dashboard']) {
      queryClient.invalidateQueries({ queryKey: [key] });
    }
  };

  const usageQuery = useQuery({
    queryKey: ['ai-usage', activeOrgId],
    queryFn: () =>
      api.get<{
        totals: { requests: number; inputTokens: number; outputTokens: number; estimatedCostUsd: number };
        records: Array<{ id: string; providerType: string; modelKey: string; requestType: string; inputTokens: number; outputTokens: number; estimatedCostUsd: number; createdAt: string }>;
      }>('/ai/usage'),
    enabled: tab === 'usage',
  });

  const editAgentMutation = useMutation({
    mutationFn: ({ id, modelId, askFor, ...form }: NonNullable<typeof editing>) =>
      api.patch(`/ai/agents/${id}`, {
        ...form,
        tone: form.communicationStyle,
        approvalSettings: { askFor },
        modelId: modelId || null,
        maxDailyActions: Number(form.maxDailyActions),
        dailyBudgetUsd: Number(form.dailyBudgetUsd),
      }),
    onSuccess: () => {
      setEditing(null);
      refreshAgents();
      pushToast({ title: 'Agent saved', variant: 'success' });
    },
    onError: (err) =>
      pushToast({ title: 'Could not save agent', description: errorText(err), variant: 'error' }),
  });

  const activateMutation = useMutation({
    mutationFn: (id: string) => api.post(`/ai/agents/${id}/activate`),
    onSuccess: () => {
      refreshAgents();
      pushToast({ title: 'Agent activated', variant: 'success' });
    },
    onError: (err) =>
      pushToast({
        title: 'Cannot activate agent',
        description: err instanceof ApiClientError ? err.message : 'Test agent first',
        variant: 'warning',
      }),
  });

  const pauseMutation = useMutation({
    mutationFn: (id: string) => api.post(`/ai/agents/${id}/pause`),
    onSuccess: () => {
      refreshAgents();
      pushToast({ title: 'Agent paused', variant: 'default' });
    },
    onError: (err) =>
      pushToast({ title: 'Could not pause agent', description: errorText(err), variant: 'error' }),
  });

  const duplicateMutation = useMutation({
    mutationFn: (id: string) => api.post<AgentDTO>(`/ai/agents/${id}/duplicate`),
    onSuccess: (copy) => {
      refreshAgents();
      pushToast({
        title: `${copy.name} created`,
        description: 'The copy stays off until you test and activate it.',
        variant: 'success',
      });
    },
    onError: (err) =>
      pushToast({ title: 'Could not copy agent', description: errorText(err), variant: 'error' }),
  });

  const archiveMutation = useMutation({
    mutationFn: (id: string) => api.post<{ name: string; status: string }>(`/ai/agents/${id}/archive`),
    onSuccess: (agent) => {
      refreshAgents();
      pushToast({
        title:
          agent.status === 'ARCHIVED'
            ? `${agent.name} archived`
            : `${agent.name} is back, and paused`,
        variant: 'default',
      });
    },
    onError: (err) =>
      pushToast({ title: 'Could not archive agent', description: errorText(err), variant: 'error' }),
  });

  const deleteAgentMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/ai/agents/${id}`),
    onSuccess: () => {
      const deletedName = agentToDelete?.name;
      setAgentToDelete(null);
      refreshAgents();
      pushToast({
        title: deletedName ? `${deletedName} deleted` : 'Agent deleted',
        variant: 'success',
      });
    },
    onError: (err) =>
      pushToast({
        title: 'Delete failed',
        description: err instanceof ApiClientError ? err.message : 'Could not delete agent',
        variant: 'error',
      }),
  });

  const playAgent = agentsQuery.data?.find((a) => a.id === playAgentId) ?? agentsQuery.data?.[0];
  const testAgentMutation = useMutation({
    mutationFn: (message: string) =>
      api.post<PlaygroundResult>(`/ai/agents/${playAgent?.id}/test`, { message }),
    onSuccess: (res, message) => {
      setPlayResult({ ...res, message });
      setPlayInput('');
      queryClient.invalidateQueries({ queryKey: ['ai-agents'] });
    },
    onError: (err) =>
      pushToast({
        title: 'Playground test failed',
        description: err instanceof ApiClientError ? err.message : 'Check provider API key',
        variant: 'error',
      }),
  });

  const refreshProviders = () => {
    queryClient.invalidateQueries({ queryKey: ['ai-providers'] });
    queryClient.invalidateQueries({ queryKey: ['auto-reply'] });
  };

  const chatgptQuery = useQuery({
    queryKey: ['ai-providers', 'chatgpt', activeOrgId],
    queryFn: () =>
      api.get<{
        available: boolean;
        connected: boolean;
        email: string | null;
        error: string | null;
      }>('/ai/chatgpt'),
    enabled: tab === 'providers' && Boolean(activeOrgId),
  });
  const chatgpt = chatgptQuery.data;

  const connectChatgptMutation = useMutation({
    mutationFn: (newAccount: boolean) =>
      api.post<{ url: string }>('/ai/chatgpt/connect', { newAccount }),
    onSuccess: ({ url }) => window.location.assign(url),
    onError: (err) =>
      pushToast({ title: 'Could not open ChatGPT', description: errorText(err), variant: 'error' }),
  });

  const signOutChatgptMutation = useMutation({
    mutationFn: () => api.post<{ revoked: boolean }>('/ai/chatgpt/sign-out'),
    onSuccess: ({ revoked }) => {
      refreshProviders();
      pushToast({
        title: 'ChatGPT disconnected',
        description: revoked
          ? undefined
          : 'OpenAI could not be reached, so also disconnect Neqtra AI in your ChatGPT settings.',
        variant: revoked ? 'default' : 'warning',
      });
    },
    onError: (err) =>
      pushToast({ title: 'Could not disconnect', description: errorText(err), variant: 'error' }),
  });

  const chatgptResult = searchParams.get('chatgpt');
  useEffect(() => {
    if (!chatgptResult || chatgptResult === 'connected') return;
    pushToast({
      title: 'ChatGPT is not connected',
      description: CHATGPT_PROBLEMS[chatgptResult] ?? CHATGPT_PROBLEMS.failed,
      variant: 'error',
    });
    setSearchParams({ tab: 'providers' }, { replace: true });
  }, [chatgptResult, pushToast, setSearchParams]);

  const testProviderMutation = useMutation({
    mutationFn: (id: string) =>
      api.post<{ ok: boolean; latencyMs: number; error?: string }>(`/ai/providers/${id}/test`),
    onSuccess: (res) => {
      refreshProviders();
      pushToast({
        title: res.ok ? `Connected (${res.latencyMs}ms)` : 'Connection test failed',
        description: res.error,
        variant: res.ok ? 'success' : 'error',
      });
    },
    onError: (err) =>
      pushToast({ title: 'Connection test failed', description: errorText(err), variant: 'error' }),
  });

  const saveProviderMutation = useMutation({
    mutationFn: () =>
      api.post<{ id: string }>('/ai/providers', {
        ...provForm,
        apiKey: provForm.apiKey.trim() || undefined,
        defaultModelKey: provForm.defaultModelKey.trim() || undefined,
      }),
    onSuccess: (saved) => {
      setProvForm({ ...provForm, apiKey: '' });
      refreshProviders();
      // Check the key straight away instead of at the first customer email
      testProviderMutation.mutate(saved.id);
    },
    onError: (err) =>
      pushToast({ title: 'Save failed', description: errorText(err), variant: 'error' }),
  });

  const removeProviderMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/ai/providers/${id}`),
    onSuccess: () => {
      refreshProviders();
      pushToast({ title: 'Provider and its key removed', variant: 'default' });
    },
    onError: (err) =>
      pushToast({ title: 'Could not remove provider', description: errorText(err), variant: 'error' }),
  });

  const approveMutation = useMutation({
    mutationFn: ({
      id,
      ...body
    }: {
      id: string;
      editedReply?: string;
      withoutMeeting?: boolean;
    }) =>
      api.post<{ delivered: boolean; deliveryNote?: string; outcomeUnknown?: boolean }>(
        `/ai/approvals/${id}/approve`,
        body
      ),
    onSuccess: (res) => {
      setEditingApprovalId(null);
      queryClient.invalidateQueries({ queryKey: ['ai-approvals'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      pushToast(
        res.delivered
          ? { title: 'Reply approved and sent', variant: 'success' }
          : {
              title: res.outcomeUnknown ? 'Delivery not confirmed' : 'Approved, but not sent',
              description: res.outcomeUnknown
                ? 'Check your Sent mail before sending it again.'
                : res.deliveryNote,
              variant: 'warning',
            }
      );
    },
    onError: (err) =>
      pushToast({
        title: 'Reply was not sent',
        description: err instanceof ApiClientError ? err.message : 'Please try again.',
        variant: 'error',
      }),
  });

  const rejectMutation = useMutation({
    mutationFn: (id: string) => api.post(`/ai/approvals/${id}/reject`, { reason: 'Rejected in Approval Center' }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['ai-approvals'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      pushToast({ title: 'Reply rejected', variant: 'default' });
    },
    onError: (err) =>
      pushToast({ title: 'Could not reject', description: errorText(err), variant: 'error' }),
  });

  const saveBudgetMutation = useMutation({
    mutationFn: () =>
      api.put('/ai/budgets', {
        dailyLimitUsd: Number(dailyBudget),
        monthlyLimitUsd: Number(monthlyBudget),
        hardThrottle: true,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['ai-budgets'] });
      pushToast({ title: 'AI usage budget saved', variant: 'success' });
    },
    onError: (err) =>
      pushToast({ title: 'Budget not saved', description: errorText(err), variant: 'error' }),
  });

  const openPlayground = (id: string) => {
    setPlayAgentId(id);
    setPlayResult(null);
    setTab('playground');
  };
  const openEditor = (agent: AgentDTO) =>
    setEditing({
      id: agent.id,
      name: agent.name,
      executionMode: agent.executionMode,
      communicationStyle: agent.configuration?.communicationStyle ?? 'professional',
      systemInstructions: agent.configuration?.systemInstructions ?? '',
      modelId: agent.modelId ?? '',
      maxDailyActions: String(agent.configuration?.maxDailyActions ?? 100),
      dailyBudgetUsd: String(agent.dailyBudgetUsd),
      // None saved means all of them
      connectedChannels: agent.configuration?.connectedChannels.length
        ? agent.configuration.connectedChannels
        : ['email', 'linkedin', 'whatsapp'],
      askFor: agent.configuration?.approvalSettings?.askFor ?? [],
    });
  // Links such as /app/agents?edit=<id> open that agent's settings
  const editId = searchParams.get('edit');
  useEffect(() => {
    const agent = editId && agentsQuery.data?.find((a) => a.id === editId);
    if (!agent) return;
    if (canEdit) openEditor(agent);
    setSearchParams({}, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editId, agentsQuery.data]);
  const runTest = () => {
    const message = playInput.trim();
    if (message && playAgent && !testAgentMutation.isPending) testAgentMutation.mutate(message);
  };

  const tabs: Array<{ id: Tab; label: string; mobileLabel: string; icon: typeof Bot }> = [
    { id: 'agents', label: 'AI Agents', mobileLabel: 'Agents', icon: Bot },
    { id: 'playground', label: 'Agent Playground', mobileLabel: 'Test', icon: Sparkles },
    { id: 'approvals', label: 'Approval Center', mobileLabel: 'Approvals', icon: ShieldCheck },
    { id: 'providers', label: 'Providers & Models', mobileLabel: 'Models', icon: Cpu },
    { id: 'usage', label: 'Usage & Budgets', mobileLabel: 'Usage', icon: BarChart3 },
  ];

  // A built-in entry without a key can't do anything, so it would only confuse here
  const myProviders = (providersQuery.data ?? []).filter(
    (p) =>
      (p.scope === 'organization' && (p.ready || p.hasApiKey)) ||
      (p.ready && !providersQuery.data?.some((o) => o.scope === 'organization' && o.type === p.type))
  );
  const needsKey = Boolean(PROVIDER_PRESETS[provForm.type].keyUrl);
  const savedKey = providersQuery.data?.some(
    (p) => p.scope === 'organization' && p.type === provForm.type && p.hasApiKey
  );
  const reviewing = approveMutation.isPending || rejectMutation.isPending;
  const visibleTabs = tabs.filter(
    (t) =>
      (t.id !== 'playground' && t.id !== 'providers') || canEdit
  );

  return (
    <div className="space-y-5">
      {/* Corbel Palette-Matched Hero Banner */}
      <div
        data-corbel-hero=""
        className="relative overflow-hidden rounded-[22px] text-white p-5 sm:p-6 border border-white/15 shadow-[0_18px_36px_-22px_rgba(15,35,50,0.45)] flex flex-wrap items-center justify-between gap-4"
        style={{ background: shellTheme.bannerBg }}
      >
        <div className="min-w-0">
          <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-white/12 border border-white/20 text-[10.5px] font-semibold text-white/95 mb-2">
            <Bot className="h-3 w-3" /> AI Inbox Agents
          </div>
          <h1 className="text-xl sm:text-2xl font-display font-bold text-white leading-tight tracking-[-0.025em]">
            Your inbox agents
          </h1>
          <p className="text-xs text-white/75 mt-1 max-w-xl">
            Create and manage the AI agents that draft and send your inbox replies
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {canEdit && (
            <button
              type="button"
              onClick={() => navigate('/app/agents/new')}
              className="inline-flex items-center gap-1.5 h-9 sm:h-10 px-4 sm:px-5 shrink-0 rounded-full bg-white hover:bg-white/90 text-[#14202a] text-xs font-semibold transition-colors shadow-sm"
            >
              <Plus className="h-3.5 w-3.5" />
              <span className="sm:hidden">New</span>
              <span className="hidden sm:inline">Create new agent</span>
            </button>
          )}
        </div>
      </div>

      {/* Sub-navigation + view toggle */}
      <div className="flex items-center justify-between gap-3 min-w-0">
        <div
          className="grid w-full sm:w-auto sm:inline-flex sm:min-w-0 sm:overflow-x-auto sm:items-center gap-1 rounded-2xl sm:rounded-full bg-white/70 backdrop-blur-md p-1 border border-[var(--cb-line,rgba(20,32,42,0.09))] shadow-[0_1px_0_rgba(255,255,255,0.75)_inset,0_12px_28px_-22px_rgba(28,60,82,0.2)]"
          style={{
            gridTemplateColumns: `repeat(${visibleTabs.length}, minmax(0, 1fr))`,
          }}
        >
          {visibleTabs.map((t) => {
            const Icon = t.icon;
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`relative flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-1.5 px-2 sm:px-3.5 py-2 sm:py-1.5 rounded-xl sm:rounded-full text-[10px] sm:text-xs font-semibold whitespace-nowrap transition-all ${
                  active
                    ? 'bg-[var(--cb-pill,#14202a)] text-[var(--cb-on-pill,#f3f7f8)] shadow-sm'
                    : 'text-[var(--cb-muted,#4c5a65)] hover:bg-white/75 hover:text-[var(--cb-text,#14202a)]'
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                <span className="sm:hidden truncate max-w-full">{t.mobileLabel}</span>
                <span className="hidden sm:inline">{t.label}</span>
                {t.id === 'approvals' && Boolean(approvalsQuery.data?.length) && (
                  <span className="absolute top-1 right-1 sm:static rounded-full bg-rose-500 text-white text-[9px] sm:text-[10px] min-w-[16px] h-4 px-1 inline-flex items-center justify-center leading-none">
                    {approvalsQuery.data?.length}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {tab === 'agents' && (
          <div className="hidden sm:flex items-center gap-1 rounded-full bg-white/70 backdrop-blur-md p-1 border border-[var(--cb-line,rgba(20,32,42,0.09))] shrink-0">
            <button
              type="button"
              onClick={() => setViewMode('grid')}
              aria-label="Grid view"
              className={`h-7 w-7 rounded-full flex items-center justify-center transition-colors ${
                viewMode === 'grid'
                  ? 'bg-[var(--cb-pill,#14202a)] text-[var(--cb-on-pill,#f3f7f8)]'
                  : 'text-[var(--cb-muted,#4c5a65)] hover:text-[var(--cb-text,#14202a)] hover:bg-white/70'
              }`}
            >
              <LayoutGrid className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setViewMode('list')}
              aria-label="List view"
              className={`h-7 w-7 rounded-full flex items-center justify-center transition-colors ${
                viewMode === 'list'
                  ? 'bg-[var(--cb-pill,#14202a)] text-[var(--cb-on-pill,#f3f7f8)]'
                  : 'text-[var(--cb-muted,#4c5a65)] hover:text-[var(--cb-text,#14202a)] hover:bg-white/70'
              }`}
            >
              <List className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>

      {aiReady === false && tab !== 'providers' && (
        <div className="rounded-[18px] border border-amber-200/90 bg-amber-50/85 backdrop-blur-sm px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-900">
          <span className="flex items-center gap-2 font-medium">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
            Agents can&rsquo;t write anything yet: no AI is connected.
          </span>
          {canEdit && (
            <Button size="sm" onClick={() => setTab('providers')} className="rounded-full">
              Connect AI
            </Button>
          )}
        </div>
      )}

      {tab === 'agents' && Boolean(agentsQuery.data?.length) && autoReplyQuery.data && (
        <div className="cb-pane !rounded-[18px] px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-[var(--cb-muted,#4c5a65)]">
          <span className="leading-relaxed">
            {autoReplyQuery.data.mode === 'OFF'
              ? 'Auto-reply is off, so agents only write when you ask for a draft.'
              : autoReplyQuery.data.agent
                ? `${autoReplyQuery.data.agent} ${
                    autoReplyQuery.data.mode === 'SEND' ? 'answers' : 'drafts answers to'
                  } new customer emails.`
                : 'Auto-reply is on, but no agent is active for email.'}
          </span>
          <Link
            to="/app/inbox"
            className="font-semibold text-[var(--cb-primary-ink,#1d5578)] hover:opacity-80 hover:underline shrink-0"
          >
            Change in Unified Inbox →
          </Link>
        </div>
      )}

      {tab === 'agents' && (Boolean(agentsQuery.data?.length) || showArchived) && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="relative w-full sm:w-72">
            <Search className="h-3.5 w-3.5 text-[var(--cb-faint,#64748b)] absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              aria-label="Search agents"
              placeholder="Search agents"
              value={agentSearch}
              onChange={(e) => setAgentSearch(e.target.value)}
              className="w-full h-9 pl-9 pr-3.5 rounded-full border border-[var(--cb-line-2,rgba(20,32,42,0.14))] bg-white/80 backdrop-blur-md text-xs text-[var(--cb-text,#14202a)] placeholder:text-[var(--cb-faint,#64748b)]"
            />
          </div>
          <button
            type="button"
            onClick={() => setShowArchived((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-full px-3.5 h-9 border border-[var(--cb-line,rgba(20,32,42,0.09))] bg-white/75 backdrop-blur-md text-xs font-semibold text-[var(--cb-muted,#4c5a65)] hover:text-[var(--cb-text,#14202a)] hover:bg-white transition-colors"
          >
            <Archive className="h-3.5 w-3.5" />
            {showArchived ? 'Back to agents' : 'Archived agents'}
          </button>
        </div>
      )}

      {/* TAB 1: AGENTS */}
      {tab === 'agents' && (
        <div
          className={
            viewMode === 'grid'
              ? 'grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4'
              : 'space-y-3'
          }
        >
          {shownQuery.isLoading ? (
            <>
              <Skeleton className="h-44 rounded-[22px]" />
              <Skeleton className="h-44 rounded-[22px]" />
            </>
          ) : shownQuery.isError ? (
            <Card className="col-span-full rounded-[22px] p-6 flex items-center justify-between gap-3 text-xs text-rose-700">
              Could not load agents. {errorText(shownQuery.error)}
              <Button size="sm" variant="secondary" onClick={() => shownQuery.refetch()} className="rounded-full">
                Retry
              </Button>
            </Card>
          ) : !shownAgents.length && (showArchived || wantedName) ? (
            <p className="col-span-full py-12 text-center text-xs text-[var(--cb-muted,#4c5a65)]">
              {wantedName ? 'No agent matches your search.' : 'No archived agents.'}
            </p>
          ) : !shownAgents.length ? (
            <div className="col-span-full rounded-[22px] border border-dashed border-[var(--cb-line-2,rgba(20,32,42,0.2))] bg-white/65 backdrop-blur-md px-6 py-20 text-center flex flex-col items-center justify-center">
              <div
                className="h-14 w-14 rounded-2xl flex items-center justify-center mb-5"
                style={{
                  background: 'var(--cb-primary-soft, #d6e8f5)',
                  color: 'var(--cb-primary-ink, #1d5578)',
                }}
              >
                <MessageSquare className="h-6 w-6" />
              </div>
              <h2 className="text-lg font-display font-semibold text-[var(--cb-text,#14202a)]">
                Create your first Inbox Agent
              </h2>
              <p className="text-xs text-[var(--cb-muted,#4c5a65)] mt-2 max-w-md leading-relaxed">
                Automate your email responses and save hours each week. Connect your inbox and let
                AI handle the routine conversations.
              </p>
              {canEdit && (
              <button
                type="button"
                onClick={() => navigate('/app/agents/new')}
                className="mt-6 inline-flex items-center gap-2 h-10 px-6 rounded-full bg-[var(--cb-pill,#14202a)] hover:opacity-90 text-[var(--cb-on-pill,#f3f7f8)] text-xs font-semibold transition-opacity shadow-sm"
              >
                <Plus className="h-3.5 w-3.5" /> Get started
              </button>
              )}
            </div>
          ) : (
            shownAgents.map((agent) => (
              <Card
                key={agent.id}
                className="relative overflow-hidden rounded-[22px] p-4 sm:p-5 bg-white/80 backdrop-blur-md border-[var(--cb-line,rgba(20,32,42,0.09))] shadow-[0_1px_0_rgba(255,255,255,0.75)_inset,0_18px_36px_-26px_rgba(28,60,82,0.22)] hover:shadow-[0_1px_0_rgba(255,255,255,0.85)_inset,0_22px_42px_-24px_rgba(28,60,82,0.28)] transition-all duration-200 flex flex-col justify-between gap-3.5 sm:gap-4"
              >
                <span
                  className="absolute inset-x-0 top-0 h-[3px] opacity-90"
                  style={{
                    backgroundColor:
                      agent.status === 'ACTIVE'
                        ? '#10b981'
                        : agent.status === 'TESTING'
                          ? 'var(--cb-primary, #2a6f9a)'
                          : 'var(--cb-line-2, rgba(20,32,42,0.2))',
                  }}
                />
                <div>
                  <div className="flex items-start justify-between gap-2.5">
                    <div className="flex items-start gap-2.5 min-w-0">
                      <span
                        className="h-9 w-9 rounded-xl flex items-center justify-center shrink-0 mt-0.5"
                        style={{
                          background: 'var(--cb-primary-soft, #d6e8f5)',
                          color: 'var(--cb-primary-ink, #1d5578)',
                        }}
                      >
                        <Bot className="h-4 w-4" />
                      </span>
                      <div className="min-w-0">
                        <h3 className="text-sm font-semibold text-[var(--cb-text,#14202a)] truncate">
                          {agent.name}
                        </h3>
                        <p className="text-[11px] text-[var(--cb-faint,#64748b)] mt-0.5">
                          {readable(agent.type)} · v{agent.currentVersion}
                        </p>
                      </div>
                    </div>
                    <Badge
                      variant={
                        agent.status === 'ACTIVE'
                          ? 'success'
                          : agent.status === 'TESTING'
                            ? 'brand'
                            : 'neutral'
                      }
                    >
                      {agent.status === 'TESTING' ? 'Tested' : readable(agent.status)}
                    </Badge>
                  </div>
                  <p className="text-xs text-[var(--cb-muted,#4c5a65)] mt-3 line-clamp-2 sm:line-clamp-3 leading-relaxed">
                    {agent.configuration?.systemInstructions ?? agent.description}
                  </p>
                  <div className="flex flex-wrap gap-1.5 mt-3">
                    <Badge variant="warning">{MODES[agent.executionMode]}</Badge>
                    <Badge variant="neutral">{agent._count.executions} {agent._count.executions === 1 ? 'reply' : 'replies'} written</Badge>
                  </div>
                </div>
                {(canEdit || canActivate) && (
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[var(--cb-line,rgba(20,32,42,0.09))]">
                    <div className="flex items-center gap-1.5">
                      {canEdit && (
                        <>
                          <Button size="sm" variant="secondary" onClick={() => openPlayground(agent.id)} className="rounded-full">
                            <Sparkles className="h-3 w-3" style={{ color: 'var(--cb-primary-ink, #1d5578)' }} /> Test
                          </Button>
                          <button
                            type="button"
                            onClick={() => openEditor(agent)}
                            aria-label={`Edit ${agent.name}`}
                            title="Edit agent"
                            className="h-8 w-8 rounded-full border border-[var(--cb-line,rgba(20,32,42,0.09))] bg-[var(--cb-well,rgba(20,32,42,0.05))] hover:bg-white text-[var(--cb-muted,#4c5a65)] hover:text-[var(--cb-text,#14202a)] flex items-center justify-center transition-colors"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={duplicateMutation.isPending}
                            onClick={() => duplicateMutation.mutate(agent.id)}
                            aria-label={`Copy ${agent.name}`}
                            title="Make a copy"
                            className="h-8 w-8 rounded-full border border-[var(--cb-line,rgba(20,32,42,0.09))] bg-[var(--cb-well,rgba(20,32,42,0.05))] hover:bg-white text-[var(--cb-muted,#4c5a65)] hover:text-[var(--cb-text,#14202a)] flex items-center justify-center transition-colors"
                          >
                            <Copy className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={archiveMutation.isPending}
                            onClick={() => archiveMutation.mutate(agent.id)}
                            aria-label={`${showArchived ? 'Restore' : 'Archive'} ${agent.name}`}
                            title={showArchived ? 'Restore agent' : 'Archive agent'}
                            className="h-8 w-8 rounded-full border border-[var(--cb-line,rgba(20,32,42,0.09))] bg-[var(--cb-well,rgba(20,32,42,0.05))] hover:bg-white text-[var(--cb-muted,#4c5a65)] hover:text-[var(--cb-text,#14202a)] flex items-center justify-center transition-colors"
                          >
                            {showArchived ? (
                              <ArchiveRestore className="h-3.5 w-3.5" />
                            ) : (
                              <Archive className="h-3.5 w-3.5" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => setAgentToDelete(agent)}
                            aria-label={`Delete ${agent.name}`}
                            title="Delete agent"
                            className="h-8 w-8 rounded-full border border-[var(--cb-line,rgba(20,32,42,0.09))] bg-[var(--cb-well,rgba(20,32,42,0.05))] hover:border-rose-200 hover:bg-rose-50 text-[var(--cb-muted,#4c5a65)] hover:text-rose-600 flex items-center justify-center transition-colors"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </>
                      )}
                    </div>
                    {canActivate &&
                      !showArchived &&
                      (agent.status === 'ACTIVE' ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={pauseMutation.isPending}
                          onClick={() => pauseMutation.mutate(agent.id)}
                          className="rounded-full"
                        >
                          <Pause className="h-3 w-3" /> Pause
                        </Button>
                      ) : agent.testedAt ? (
                        <Button
                          size="sm"
                          disabled={activateMutation.isPending}
                          onClick={() => activateMutation.mutate(agent.id)}
                          className="rounded-full"
                        >
                          <Play className="h-3 w-3" /> Activate
                        </Button>
                      ) : (
                        <span className="text-[11px] text-[var(--cb-faint,#64748b)]">Test it once to activate</span>
                      ))}
                  </div>
                )}
              </Card>
            ))
          )}
        </div>
      )}

      {/* Delete Confirmation Dialog */}
      {agentToDelete && (
        <DialogOverlay onClose={() => setAgentToDelete(null)} className="fixed inset-0 z-50 !mt-0 bg-[#14202a]/40 backdrop-blur-sm flex items-center justify-center p-4">
          <Card className="w-full max-w-md rounded-[22px] p-6 space-y-4 bg-white/95 border-[var(--cb-line,rgba(20,32,42,0.1))] shadow-2xl">
            <div className="flex items-start gap-3">
              <div className="h-10 w-10 rounded-full bg-rose-50 text-rose-600 flex items-center justify-center shrink-0">
                <Trash2 className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-sm font-semibold text-[var(--cb-text,#14202a)]">
                  Delete &ldquo;{agentToDelete.name}&rdquo;?
                </h2>
                <p className="text-xs text-[var(--cb-muted,#4c5a65)] mt-1 leading-relaxed">
                  This removes the agent from your workspace and stops it from handling future
                  conversations. Existing message history and audit logs are preserved.
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <Button
                size="sm"
                variant="secondary"
                disabled={deleteAgentMutation.isPending}
                onClick={() => setAgentToDelete(null)}
                className="rounded-full"
              >
                Cancel
              </Button>
              <button
                type="button"
                disabled={deleteAgentMutation.isPending}
                onClick={() => deleteAgentMutation.mutate(agentToDelete.id)}
                className="inline-flex items-center gap-1.5 h-8 px-4 rounded-full bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white text-xs font-semibold transition-colors"
              >
                <Trash2 className="h-3.5 w-3.5" />
                {deleteAgentMutation.isPending ? 'Deleting...' : 'Delete agent'}
              </button>
            </div>
          </Card>
        </DialogOverlay>
      )}

      {/* TAB 2: AGENT PLAYGROUND */}
      {tab === 'playground' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <Card className="lg:col-span-3 rounded-[22px] p-5 space-y-3 h-fit">
            <h2 className="text-[11px] font-bold uppercase tracking-[0.06em] text-[var(--cb-muted,#4c5a65)]">
              Simulation Controls
            </h2>
            <div>
              <label className="block text-xs font-medium text-[var(--cb-text,#14202a)] mb-1">Select Agent</label>
              <select
                aria-label="Select agent"
                value={playAgent?.id ?? ''}
                onChange={(e) => {
                  setPlayAgentId(e.target.value);
                  setPlayResult(null);
                }}
                className="w-full h-9 rounded-full border border-[var(--cb-line-2,rgba(20,32,42,0.14))] bg-white/85 px-3.5 text-xs text-[var(--cb-text,#14202a)]"
              >
                {agentsQuery.data?.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} ({readable(a.status)})
                  </option>
                ))}
              </select>
            </div>
            <p className="text-[11px] text-[var(--cb-faint,#64748b)] leading-relaxed">
              Playground runs are strictly isolated and never send external customer messages or
              create real calendar bookings.
            </p>
          </Card>

          <Card className="lg:col-span-5 rounded-[22px] p-5 flex flex-col justify-between min-h-[380px]">
            <div className="space-y-3">
              <h2 className="text-[11px] font-bold uppercase tracking-[0.06em] text-[var(--cb-muted,#4c5a65)]">
                Conversation Simulator
              </h2>
              {playResult ? (
                <div className="space-y-3">
                  <div className="p-3.5 rounded-2xl bg-[var(--cb-well,rgba(20,32,42,0.06))] text-xs text-[var(--cb-text,#14202a)]">
                    <p className="text-[10px] font-semibold text-[var(--cb-muted,#4c5a65)] mb-1">Simulated Prospect</p>
                    <p className="whitespace-pre-wrap">{playResult.message}</p>
                  </div>
                  <div className="p-3.5 rounded-2xl bg-[var(--cb-pill,#14202a)] text-xs text-[var(--cb-on-pill,#f3f7f8)] shadow-sm">
                    <p className="text-[10px] opacity-70 mb-1">AI Agent Response</p>
                    <p className="whitespace-pre-wrap leading-relaxed">{playResult.reply}</p>
                  </div>
                  {canActivate && playAgent && playAgent.status !== 'ACTIVE' && (
                    <div className="flex items-center justify-between gap-3 text-xs text-[var(--cb-muted,#4c5a65)]">
                      Happy with this answer?
                      <Button
                        size="sm"
                        loading={activateMutation.isPending}
                        onClick={() => activateMutation.mutate(playAgent.id)}
                        className="rounded-full"
                      >
                        <Play className="h-3 w-3" /> Activate {playAgent.name}
                      </Button>
                    </div>
                  )}
                </div>
              ) : (
                <p className="text-xs text-[var(--cb-muted,#4c5a65)] py-12 text-center">
                  {playAgent
                    ? 'Type a message a customer might send, and see how your agent would answer.'
                    : 'Create an agent first, then test it here.'}
                </p>
              )}
            </div>
            <div className="flex gap-2 pt-3 border-t border-[var(--cb-line,rgba(20,32,42,0.09))] mt-4">
              <input
                value={playInput}
                onChange={(e) => setPlayInput(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && runTest()}
                placeholder="e.g. Can we book a demo for our 20-person sales team next week?"
                className="flex-1 h-9 rounded-full border border-[var(--cb-line-2,rgba(20,32,42,0.14))] bg-white/85 px-3.5 text-xs text-[var(--cb-text,#14202a)] placeholder:text-[var(--cb-faint,#64748b)]"
              />
              <Button
                size="sm"
                loading={testAgentMutation.isPending}
                disabled={!playInput.trim() || !playAgent}
                onClick={runTest}
                className="rounded-full px-4"
              >
                <Send className="h-3.5 w-3.5" /> Run
              </Button>
            </div>
          </Card>

          <Card className="lg:col-span-4 rounded-[22px] p-5 space-y-4">
            <h2 className="text-[11px] font-bold uppercase tracking-[0.06em] text-[var(--cb-muted,#4c5a65)]">
              Diagnostics & Safety
            </h2>
            {!playResult ? (
              <p className="text-xs text-[var(--cb-muted,#4c5a65)]">Run a simulation to view structured telemetry.</p>
            ) : (
              <div className="space-y-3 text-xs">
                <div className="flex flex-wrap gap-1.5">
                  <Badge variant="brand">{readable(playResult.classification.intent)}</Badge>
                  <Badge variant="neutral">{readable(playResult.classification.sentiment)}</Badge>
                  <Badge variant="warning">{readable(playResult.classification.priority)}</Badge>
                </div>
                <p className="text-[var(--cb-muted,#4c5a65)]">{playResult.classification.summary}</p>
                <div className="p-3 rounded-2xl bg-[var(--cb-well,rgba(20,32,42,0.05))] border border-[var(--cb-line,rgba(20,32,42,0.08))] space-y-1">
                  <p className="font-semibold text-[var(--cb-text,#14202a)]">
                    Lead Score: {playResult.leadScore.score}/100 ({playResult.leadScore.band})
                  </p>
                  <p className="text-[11px] text-[var(--cb-faint,#64748b)]">{playResult.leadScore.reason}</p>
                </div>
                <div className="p-3 rounded-2xl bg-[var(--cb-well,rgba(20,32,42,0.05))] border border-[var(--cb-line,rgba(20,32,42,0.08))] space-y-1 font-mono text-[11px] text-[var(--cb-text,#14202a)]">
                  <p>Model: {playResult.usage.modelKey}</p>
                  <p>
                    Tokens: {playResult.usage.inputTokens} in / {playResult.usage.outputTokens} out
                  </p>
                  <p>Est. Cost: ${playResult.usage.estimatedCostUsd.toFixed(6)}</p>
                </div>
                <div className="p-3 rounded-2xl bg-[var(--cb-well,rgba(20,32,42,0.05))] border border-[var(--cb-line,rgba(20,32,42,0.08))]">
                  <p className="font-semibold text-[var(--cb-text,#14202a)]">Knowledge used</p>
                  <p className="text-[11px] text-[var(--cb-faint,#64748b)]">
                    {[...new Set(playResult.citations.map((c) => c.documentTitle))].join(', ') ||
                      'None matched this message'}
                  </p>
                </div>
                {playResult.safety.flags.length > 0 && (
                  <div className="p-3 rounded-2xl bg-rose-50 border border-rose-200 text-rose-700">
                    <p className="font-semibold flex items-center gap-1">
                      <AlertTriangle className="h-3.5 w-3.5" /> Safety Flags
                    </p>
                    <p className="text-[11px] mt-0.5">{playResult.safety.flags.map(readable).join(', ')}</p>
                  </div>
                )}
              </div>
            )}
          </Card>
        </div>
      )}

      {/* TAB 3: APPROVAL CENTER */}
      {tab === 'approvals' && (
        <div className="space-y-3">
          {approvalsQuery.isLoading ? (
            <Skeleton className="h-32 w-full rounded-[22px]" />
          ) : approvalsQuery.isError ? (
            <Card className="rounded-[22px] p-6 text-xs text-rose-700">
              Could not load approvals. {errorText(approvalsQuery.error)}
            </Card>
          ) : !approvalsQuery.data?.length ? (
            <Card className="rounded-[22px]">
              <EmptyState
                icon={<ShieldCheck className="h-5 w-5" />}
                title="Approval queue is clear"
                description="AI-generated replies requiring human review will appear here for one-click approval, editing, or rejection."
              />
            </Card>
          ) : (
            approvalsQuery.data.map((ap) => (
              <Card key={ap.id} className="rounded-[22px] p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-sm font-semibold text-[var(--cb-text,#14202a)]">
                      {ap.conversation.contact.firstName} {ap.conversation.contact.lastName ?? ''} (
                      {ap.conversation.contact.email ?? 'no email'})
                    </p>
                    <p className="text-xs text-[var(--cb-faint,#64748b)]">
                      Written by {ap.agent?.name ?? 'the default assistant'}
                    </p>
                  </div>
                  <Link
                    to={`/app/inbox?conversation=${ap.conversation.id}`}
                    className="text-xs font-semibold text-[var(--cb-primary-ink,#1d5578)] hover:underline"
                  >
                    Open conversation
                  </Link>
                </div>

                {customerMessage(ap) && (
                  <div className="border-l-2 border-[var(--cb-line-2,rgba(20,32,42,0.18))] pl-3 text-xs text-[var(--cb-muted,#4c5a65)]">
                    <p className="font-medium text-[var(--cb-text,#14202a)]">{ap.conversation.subject}</p>
                    <p className="whitespace-pre-wrap line-clamp-6">{customerMessage(ap)}</p>
                  </div>
                )}

                {editingApprovalId === ap.id ? (
                  <textarea
                    rows={4}
                    value={editedText}
                    onChange={(e) => setEditedText(e.target.value)}
                    className="w-full rounded-2xl border border-[var(--cb-line-2,rgba(20,32,42,0.14))] bg-white/90 p-3 text-xs text-[var(--cb-text,#14202a)]"
                  />
                ) : (
                  <div className="p-3.5 rounded-2xl bg-[var(--cb-well,rgba(20,32,42,0.05))] border border-[var(--cb-line,rgba(20,32,42,0.08))] text-xs text-[var(--cb-text,#14202a)] whitespace-pre-wrap">
                    {ap.proposedReply}
                  </div>
                )}

                {ap.explainability && (
                  <div className="rounded-2xl border border-[var(--cb-line,rgba(20,32,42,0.09))] bg-white/70 p-3.5 space-y-2.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--cb-text,#14202a)]">
                        <Sparkles className="h-3.5 w-3.5" style={{ color: 'var(--cb-primary-ink, #1d5578)' }} />
                        Why AI wrote this
                      </span>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {typeof ap.explainability.confidence === 'number' && (
                          <Badge
                            variant={
                              ap.explainability.confidence >= 0.8
                                ? 'success'
                                : ap.explainability.confidence >= 0.6
                                  ? 'warning'
                                  : 'danger'
                            }
                          >
                            {Math.round(ap.explainability.confidence * 100)}% confidence
                          </Badge>
                        )}
                        {ap.explainability.intent && (
                          <Badge variant="brand">{readable(ap.explainability.intent)}</Badge>
                        )}
                        {ap.explainability.sentiment && (
                          <Badge variant="neutral">{readable(ap.explainability.sentiment)}</Badge>
                        )}
                        {ap.explainability.modelKey && (
                          <span className="text-[10.5px] font-mono text-[var(--cb-faint,#64748b)]">
                            {ap.explainability.modelKey}
                          </span>
                        )}
                      </div>
                    </div>

                    {ap.explainability.summary && (
                      <p className="text-[11.5px] text-[var(--cb-muted,#4c5a65)] leading-relaxed">
                        {ap.explainability.summary}
                      </p>
                    )}

                    {ap.explainability.citations.length > 0 && (
                      <div className="space-y-1.5">
                        <p className="text-[10.5px] font-semibold uppercase tracking-wider text-[var(--cb-faint,#64748b)]">
                          Knowledge Base Sources ({ap.explainability.citations.length})
                        </p>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          {ap.explainability.citations.map((c, idx) => (
                            <div
                              key={`${c.documentTitle}-${idx}`}
                              className="rounded-xl border border-[var(--cb-line,rgba(20,32,42,0.08))] bg-[var(--cb-well,rgba(20,32,42,0.04))] px-2.5 py-2"
                            >
                              <p className="text-[11px] font-semibold text-[var(--cb-text,#14202a)] truncate">
                                {c.documentTitle}
                              </p>
                              {c.excerpt && (
                                <p className="text-[10.5px] text-[var(--cb-muted,#4c5a65)] line-clamp-2 mt-0.5 leading-snug">
                                  {c.excerpt}
                                </p>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {ap.explainability.safetyFlags.length > 0 && (
                      <div className="rounded-xl border border-rose-200 bg-rose-50/90 px-2.5 py-2 text-[11px] text-rose-700 flex items-center gap-1.5">
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                        <span>
                          <strong>Safety check:</strong>{' '}
                          {ap.explainability.safetyFlags.map(readable).join(', ')}
                        </span>
                      </div>
                    )}
                  </div>
                )}

                {ap.proposedMeeting && (
                  <div
                    className="rounded-2xl border p-3 text-xs"
                    style={{
                      background: 'var(--cb-primary-soft, #d6e8f5)',
                      borderColor: 'var(--cb-line-2, rgba(20,32,42,0.12))',
                      color: 'var(--cb-primary-ink, #1d5578)',
                    }}
                  >
                    <p>
                      Also books <strong>{ap.proposedMeeting.title}</strong> on{' '}
                      {proposalTime(ap.proposedMeeting)}. The video link and contact person are added
                      below the reply.
                    </p>
                    {editingApprovalId === ap.id && (
                      <label className="flex items-center gap-2 pt-2">
                        <input
                          type="checkbox"
                          checked={!skipMeeting}
                          onChange={(e) => setSkipMeeting(!e.target.checked)}
                        />
                        Book this meeting
                      </label>
                    )}
                  </div>
                )}

                {canApprove && (
                <div className="flex items-center gap-2">
                  {editingApprovalId === ap.id ? (
                    <Button
                      size="sm"
                      loading={approveMutation.isPending && approveMutation.variables?.id === ap.id}
                      disabled={reviewing}
                      onClick={() =>
                        editedText.trim() &&
                        approveMutation.mutate({
                          id: ap.id,
                          editedReply: editedText.trim(),
                          withoutMeeting: skipMeeting,
                        })
                      }
                      className="rounded-full"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" /> Send edited reply
                    </Button>
                  ) : (
                    <>
                      <Button
                        size="sm"
                        loading={approveMutation.isPending && approveMutation.variables?.id === ap.id}
                        disabled={reviewing}
                        onClick={() => approveMutation.mutate({ id: ap.id })}
                        className="rounded-full"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />{' '}
                        {ap.proposedMeeting ? 'Approve, book & send' : 'Approve & send'}
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          setEditingApprovalId(ap.id);
                          setEditedText(ap.proposedReply);
                          setSkipMeeting(false);
                        }}
                        className="rounded-full"
                      >
                        Edit first
                      </Button>
                    </>
                  )}
                  {editingApprovalId === ap.id && (
                    <Button size="sm" variant="secondary" onClick={() => setEditingApprovalId(null)} className="rounded-full">
                      Cancel
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={reviewing}
                    onClick={() => rejectMutation.mutate(ap.id)}
                    className="rounded-full"
                  >
                    <XCircle className="h-3.5 w-3.5" /> Reject
                  </Button>
                </div>
                )}
              </Card>
            ))
          )}
        </div>
      )}

      {/* TAB 4: PROVIDERS */}
      {tab === 'providers' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-5 space-y-5">
          {chatgpt?.available && (
            <Card className="rounded-[22px] p-5 space-y-3">
              <h2 className="text-sm font-semibold text-[var(--cb-text,#14202a)]">Use your ChatGPT plan</h2>
              {chatgpt.connected ? (
                <>
                  <p className="text-xs text-[var(--cb-muted,#4c5a65)]">
                    Using ChatGPT plan{chatgpt.email ? `: ${chatgpt.email}` : ''}. Everyone in this
                    organization uses it when an agent writes.
                  </p>
                  <div className="flex flex-wrap items-center gap-3">
                    <a
                      href={CHATGPT_USAGE_URL}
                      target="_blank"
                      rel="noreferrer"
                      className="text-xs font-semibold text-[var(--cb-primary-ink,#1d5578)] hover:underline"
                    >
                      Manage usage
                    </a>
                    <Button
                      size="sm"
                      variant="ghost"
                      loading={signOutChatgptMutation.isPending}
                      onClick={() => signOutChatgptMutation.mutate()}
                      className="rounded-full"
                    >
                      Disconnect ChatGPT
                    </Button>
                  </div>
                </>
              ) : (
                <>
                  <p className="text-xs text-[var(--cb-muted,#4c5a65)]">
                    Your agents write with the usage included in your ChatGPT plan, so you
                    don&rsquo;t need an API key. Sign in with your own account.
                  </p>
                  {chatgpt.error && <p className="text-xs text-rose-600">{chatgpt.error}</p>}
                  <Button
                    className="w-full rounded-full"
                    data-oai-siwc-button
                    loading={connectChatgptMutation.isPending}
                    onClick={() => connectChatgptMutation.mutate(false)}
                  >
                    Continue with ChatGPT
                  </Button>
                  {chatgpt.email && (
                    <button
                      type="button"
                      onClick={() => connectChatgptMutation.mutate(true)}
                      className="text-xs font-semibold text-[var(--cb-primary-ink,#1d5578)] hover:underline"
                    >
                      Use a different account
                    </button>
                  )}
                </>
              )}
            </Card>
          )}
          <Card className="rounded-[22px] p-5 space-y-4">
            <h2 className="text-sm font-semibold text-[var(--cb-text,#14202a)]">
              {chatgpt?.available ? 'Or add an AI key' : 'Add an AI key'}
            </h2>
            <p className="text-xs text-[var(--cb-muted,#4c5a65)]">
              API keys are encrypted with AES-256-GCM server-side and never returned to the browser.
            </p>
            <div className="space-y-3">
              <Input
                label="Display Name"
                value={provForm.name}
                onChange={(e) => setProvForm({ ...provForm, name: e.target.value })}
              />
              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">Provider</label>
                <select
                  value={provForm.type}
                  aria-label="Provider"
                  onChange={(e) =>
                    setProvForm({
                      name: PROVIDER_PRESETS[e.target.value].label,
                      type: e.target.value,
                      apiKey: '',
                      baseUrl: '',
                      defaultModelKey: PROVIDER_PRESETS[e.target.value].model,
                    })
                  }
                  className="w-full h-9 rounded-full border border-[var(--cb-line-2,rgba(20,32,42,0.14))] px-3.5 text-xs bg-white/85 text-[var(--cb-text,#14202a)]"
                >
                  {Object.entries(PROVIDER_PRESETS).map(([type, preset]) => (
                    <option key={type} value={type}>
                      {preset.label}
                    </option>
                  ))}
                </select>
              </div>
              {PROVIDER_PRESETS[provForm.type].keyUrl && (
                <a
                  href={PROVIDER_PRESETS[provForm.type].keyUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-block text-xs font-semibold text-[var(--cb-primary-ink,#1d5578)] hover:underline"
                >
                  Get your {PROVIDER_PRESETS[provForm.type].label} key
                </a>
              )}
              <Input
                label={needsKey ? 'API Key' : 'API Key (optional)'}
                type="password"
                placeholder={savedKey ? 'Saved. Leave empty to keep it' : 'Paste your key'}
                value={provForm.apiKey}
                onChange={(e) => setProvForm({ ...provForm, apiKey: e.target.value })}
              />
              <Input
                label="Model"
                placeholder="Model name"
                value={provForm.defaultModelKey}
                onChange={(e) => setProvForm({ ...provForm, defaultModelKey: e.target.value })}
              />
              <Input
                label={
                  provForm.type === 'OPENAI_COMPATIBLE' ? 'Base URL' : 'Custom Base URL (optional)'
                }
                placeholder="https://..."
                value={provForm.baseUrl}
                onChange={(e) => setProvForm({ ...provForm, baseUrl: e.target.value })}
              />
              <Button
                loading={saveProviderMutation.isPending}
                disabled={
                  (needsKey && !provForm.apiKey.trim() && !savedKey) ||
                  (provForm.type === 'OPENAI_COMPATIBLE' && !provForm.baseUrl.trim())
                }
                onClick={() => saveProviderMutation.mutate()}
                className="w-full rounded-full"
              >
                Save and test
              </Button>
              {chatgpt?.connected && provForm.type === 'OPENAI' && (
                <p className="text-xs text-[#92400E]">
                  Saving an OpenAI key disconnects your ChatGPT plan.
                </p>
              )}
            </div>
          </Card>
          </div>

          <div className="lg:col-span-7 space-y-3">
            {myProviders.map((p) => (
              <Card key={p.id} className="rounded-[22px] p-4 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <p className="text-sm font-semibold text-[var(--cb-text,#14202a)]">{p.name}</p>
                    <Badge
                      variant={
                        p.status === 'CONNECTED'
                          ? 'success'
                          : p.status === 'ERROR'
                            ? 'danger'
                            : 'warning'
                      }
                    >
                      {p.status === 'CONNECTED'
                        ? 'Connected'
                        : p.status === 'ERROR'
                          ? 'Not working'
                          : 'Not tested'}
                    </Badge>
                  </div>
                  <p className="text-xs text-[#6B7280] mt-0.5">
                    Model: {p.defaultModelKey ?? p.models[0]?.modelKey ?? 'automatic'} ·{' '}
                    {p.chatgptPlan
                      ? 'ChatGPT plan'
                      : p.hasApiKey
                        ? 'Key saved'
                        : 'Key from server settings'}
                  </p>
                  {p.lastError && <p className="text-[11px] text-[#DC2626] mt-1">{p.lastError}</p>}
                </div>
                <div className="flex items-center gap-1.5">
                  <Button
                    size="sm"
                    variant="secondary"
                    loading={testProviderMutation.isPending && testProviderMutation.variables === p.id}
                    onClick={() => testProviderMutation.mutate(p.id)}
                    className="rounded-full"
                  >
                    Test connection
                  </Button>
                  {p.scope === 'organization' && !p.chatgptPlan && (
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={removeProviderMutation.isPending}
                      onBlur={() => setRemovingProviderId(null)}
                      onClick={() =>
                        removingProviderId === p.id
                          ? removeProviderMutation.mutate(p.id)
                          : setRemovingProviderId(p.id)
                      }
                    >
                      {removingProviderId === p.id ? 'Remove it and its key' : 'Remove'}
                    </Button>
                  )}
                </div>
              </Card>
            ))}
            {providersQuery.data && !myProviders.length && (
              <Card>
                <EmptyState
                  icon={<Cpu className="h-5 w-5" />}
                  title="No AI connected yet"
                  description="Connect ChatGPT or add a key from one provider. Your agents will use it to read emails and write replies."
                />
              </Card>
            )}
          </div>
        </div>
      )}

      {/* TAB 5: USAGE & BUDGETS */}
      {tab === 'usage' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="cb-tile cb-sky p-5">
              <p className="text-[12px] font-semibold" style={{ color: 'var(--cb-muted)' }}>AI Requests</p>
              <p className="text-2xl font-display font-bold mt-2 tabular-nums leading-none" style={{ color: 'var(--cb-text)' }}>
                <CorbelCount value={usageQuery.data?.totals.requests ?? 0} format={(n) => Math.round(n).toLocaleString()} />
              </p>
            </div>
            <div className="cb-tile cb-mint p-5">
              <p className="text-[12px] font-semibold" style={{ color: 'var(--cb-muted)' }}>Input Tokens</p>
              <p className="text-2xl font-display font-bold mt-2 tabular-nums leading-none" style={{ color: 'var(--cb-text)' }}>
                <CorbelCount value={usageQuery.data?.totals.inputTokens ?? 0} format={(n) => Math.round(n).toLocaleString()} />
              </p>
            </div>
            <div className="cb-tile cb-lemon p-5">
              <p className="text-[12px] font-semibold" style={{ color: 'var(--cb-muted)' }}>Output Tokens</p>
              <p className="text-2xl font-display font-bold mt-2 tabular-nums leading-none" style={{ color: 'var(--cb-text)' }}>
                <CorbelCount value={usageQuery.data?.totals.outputTokens ?? 0} format={(n) => Math.round(n).toLocaleString()} />
              </p>
            </div>
            <div className="cb-tile cb-coral p-5">
              <p className="text-[12px] font-semibold" style={{ color: 'var(--cb-muted)' }}>Estimated Cost (USD)</p>
              <p className="text-2xl font-display font-bold mt-2 tabular-nums leading-none" style={{ color: 'var(--cb-text)' }}>
                <CorbelCount value={usageQuery.data?.totals.estimatedCostUsd ?? 0} format={(n) => `$${n.toFixed(4)}`} />
              </p>
            </div>
          </div>

          <Card className="rounded-[22px] p-5 space-y-4 max-w-xl">
            <h2 className="text-sm font-semibold text-[var(--cb-text,#14202a)]">Organization AI Spending Budgets</h2>
            <div className="grid grid-cols-2 gap-3">
              <Input
                label="Daily Limit (USD)"
                type="number"
                value={dailyBudget}
                onChange={(e) => setDailyBudget(e.target.value)}
              />
              <Input
                label="Monthly Limit (USD)"
                type="number"
                value={monthlyBudget}
                onChange={(e) => setMonthlyBudget(e.target.value)}
              />
            </div>
            <p className="text-xs text-[var(--cb-muted,#4c5a65)]">
              {savedBudget
                ? 'Agents stop writing when a limit is reached.'
                : 'No limit is saved yet. Agents stop writing when a limit is reached.'}
            </p>
            {canEdit && (
              <Button
                size="sm"
                loading={saveBudgetMutation.isPending}
                disabled={!(Number(dailyBudget) > 0 && Number(monthlyBudget) > 0)}
                onClick={() => saveBudgetMutation.mutate()}
                className="rounded-full"
              >
                Save limits
              </Button>
            )}
          </Card>
        </div>
      )}

      {/* Shown once, right after signing in */}
      {chatgptResult === 'connected' && (
        <div className="fixed inset-0 z-50 !mt-0 bg-[#14202a]/40 backdrop-blur-sm flex items-center justify-center p-4">
          <div
            role="dialog"
            aria-label="You're using your ChatGPT plan"
            className="w-full max-w-sm bg-white/95 border border-[var(--cb-line,rgba(20,32,42,0.1))] rounded-[22px] shadow-2xl p-6 space-y-3 text-center"
          >
            <h3 className="text-sm font-semibold text-[var(--cb-text,#14202a)]">
              You&rsquo;re using your ChatGPT plan
            </h3>
            <p className="text-xs text-[var(--cb-muted,#4c5a65)]">
              Agents now use your plan to read customer emails and write replies. You can check
              usage, or limit this app, in{' '}
              <a
                href={CHATGPT_USAGE_URL}
                target="_blank"
                rel="noreferrer"
                className="font-semibold text-[var(--cb-primary-ink,#1d5578)] hover:underline"
              >
                ChatGPT settings
              </a>
              .
            </p>
            <Button
              className="w-full rounded-full"
              onClick={() => setSearchParams({ tab: 'providers' }, { replace: true })}
            >
              Got it
            </Button>
          </div>
        </div>
      )}

      {/* Edit agent */}
      {editing && (
        <div
          className="fixed inset-0 z-50 !mt-0 bg-[#14202a]/40 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setEditing(null)}
        >
          <form
            role="dialog"
            aria-label="Edit agent"
            className="w-full max-w-lg bg-white/95 border border-[var(--cb-line,rgba(20,32,42,0.1))] rounded-[22px] shadow-2xl p-6 space-y-4 max-h-[90vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault();
              editAgentMutation.mutate(editing);
            }}
          >
            <h3 className="text-sm font-semibold text-[var(--cb-text,#14202a)]">Edit agent</h3>
            <Input
              label="Agent name"
              required
              minLength={2}
              maxLength={100}
              value={editing.name}
              onChange={(e) => setEditing({ ...editing, name: e.target.value })}
            />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block text-xs font-medium text-[#374151]">
                What happens to replies
                <select
                  value={editing.executionMode}
                  onChange={(e) =>
                    setEditing({
                      ...editing,
                      executionMode: e.target.value as AgentDTO['executionMode'],
                    })
                  }
                  className="mt-1 w-full h-9 rounded-lg border border-[#E5E7EB] px-2.5 text-xs bg-white"
                >
                  {Object.entries(MODES).map(([mode, label]) => (
                    <option key={mode} value={mode}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-xs font-medium text-[#374151]">
                Writing style
                <select
                  value={editing.communicationStyle}
                  onChange={(e) => setEditing({ ...editing, communicationStyle: e.target.value })}
                  className="mt-1 w-full h-9 rounded-lg border border-[#E5E7EB] px-2.5 text-xs bg-white"
                >
                  {STYLES.map((style) => (
                    <option key={style} value={style}>
                      {readable(style)}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <ChannelPicker
              value={editing.connectedChannels}
              onChange={(connectedChannels) => setEditing({ ...editing, connectedChannels })}
            />
            {editing.executionMode === 'AUTONOMOUS' && (
              <AskFirstPicker
                value={editing.askFor}
                onChange={(askFor) => setEditing({ ...editing, askFor })}
              />
            )}
            <label className="block text-xs font-medium text-[#374151]">
              AI model
              <select
                value={editing.modelId}
                onChange={(e) => setEditing({ ...editing, modelId: e.target.value })}
                className="mt-1 w-full h-9 rounded-lg border border-[#E5E7EB] px-2.5 text-xs bg-white"
              >
                <option value="">Default</option>
                {(providersQuery.data ?? []).flatMap((p) =>
                  p.models
                    .filter((m) => p.ready || m.id === editing.modelId)
                    .map((m) => (
                      <option key={m.id} value={m.id}>
                        {p.name}: {m.displayName}
                      </option>
                    ))
                )}
              </select>
            </label>
            <label className="block text-xs font-medium text-[#374151]">
              Instructions
              <textarea
                rows={8}
                required
                minLength={10}
                maxLength={8000}
                value={editing.systemInstructions}
                onChange={(e) => setEditing({ ...editing, systemInstructions: e.target.value })}
                className="mt-1 w-full rounded-lg border border-[#E5E7EB] p-2.5 text-xs font-normal"
              />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <Input
                label="Replies per day, at most"
                type="number"
                required
                min={1}
                max={5000}
                value={editing.maxDailyActions}
                onChange={(e) => setEditing({ ...editing, maxDailyActions: e.target.value })}
              />
              <Input
                label="AI budget per day (USD)"
                type="number"
                required
                min={0.1}
                max={1000}
                step="any"
                value={editing.dailyBudgetUsd}
                onChange={(e) => setEditing({ ...editing, dailyBudgetUsd: e.target.value })}
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" size="sm" onClick={() => setEditing(null)}>
                Cancel
              </Button>
              <Button type="submit" size="sm" loading={editAgentMutation.isPending}>
                Save changes
              </Button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
