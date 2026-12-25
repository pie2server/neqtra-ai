import { useState } from 'react';
import { DialogOverlay } from '../../components/ui/Modal';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Plug,
  Calendar,
  Hash,
  Database,
  MessageSquare,
  Workflow,
  Webhook,
  LayoutGrid,
  List,
  Plus,
  ChevronDown,
  ChevronUp,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  Trash2,
  Copy,
  Check,
  ExternalLink,
  X,
  Mail,
  ArrowLeft,
  ShieldCheck,
} from 'lucide-react';
import { api, ApiClientError } from '../../lib/api';
import { startOneClickConnect, type CatalogItem } from '../../lib/integrations';
import { useAuthStore } from '../../store/auth';
import { useToastStore } from '../../store/toast';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Badge, Card, Skeleton } from '../../components/ui/Primitives';
import { ProviderIcon } from '../../components/ui/ProviderIcon';

interface IntegrationItem {
  id: string;
  provider: string;
  displayName: string;
  status: string;
  lastTestedAt: string | null;
  lastSyncedAt: string | null;
  lastError: string | null;
  accounts: Array<{ accountEmail: string | null; accountName: string | null }>;
}

interface WebhookEndpointDTO {
  id: string;
  url: string;
  description: string | null;
  subscribedEvents: string[];
  isEnabled: boolean;
  deliveries: Array<{
    id: string;
    eventType: string;
    statusCode: number | null;
    success: boolean;
    createdAt: string;
  }>;
}

type HubTab = 'all' | 'outbound' | 'calendar' | 'slack' | 'crm' | 'messaging' | 'automation' | 'webhooks';

const HUB_TABS: Array<{
  id: HubTab;
  label: string;
  icon: typeof Plug;
  iconColor: string;
  showStatusBadge?: boolean;
  title: string;
  subtitle: string;
  howItWorks: string;
  ctaLabel: string;
  emptyText: string;
}> = [
  {
    id: 'all',
    label: 'All',
    icon: LayoutGrid,
    iconColor: 'text-[#111827]',
    title: 'All integrations',
    subtitle: 'Click Connect, sign in, and you are done.',
    howItWorks:
      'Connect opens the provider’s own sign-in page and brings you back here. Tools without a sign-in page ask for a key instead, which is checked straight away.',
    ctaLabel: 'Connect a tool',
    emptyText: 'Nothing connected yet.',
  },
  {
    id: 'outbound',
    label: 'Outbound tools',
    icon: Plug,
    iconColor: 'text-orange-500',
    showStatusBadge: true,
    title: 'Outbound tools',
    subtitle: 'Connect the tools you send from so new replies flow into Neqtra AI.',
    howItWorks:
      'Connect Smartlead, Instantly, Lemlist, Gmail, or Outlook. Incoming replies are automatically matched to leads, classified by your AI agent, and routed to Unified Inbox or Approval Center.',
    ctaLabel: 'Add outbound tool',
    emptyText: 'No outbound tools connected yet.',
  },
  {
    id: 'calendar',
    label: 'Calendar',
    icon: Calendar,
    iconColor: 'text-blue-600',
    showStatusBadge: true,
    title: 'Calendar',
    subtitle: 'Connect your calendar so AI agents check real availability and book meetings.',
    howItWorks:
      'Neqtra AI reads real open slots from Google Calendar, Microsoft Calendar, Cal.com, or Calendly — never double-booking or inventing availability.',
    ctaLabel: 'Add calendar',
    emptyText: 'No calendar connected yet.',
  },
  {
    id: 'slack',
    label: 'Slack',
    icon: Hash,
    iconColor: 'text-purple-600',
    showStatusBadge: true,
    title: 'Slack',
    subtitle: 'Get notified in Slack when agents draft replies, book meetings or need your review.',
    howItWorks:
      'Connect your Slack workspace and map events like pending approvals, meeting bookings, and escalations to specific channels.',
    ctaLabel: 'Add Slack channel',
    emptyText: 'No Slack channels connected yet.',
  },
  {
    id: 'crm',
    label: 'CRMs',
    icon: Database,
    iconColor: 'text-emerald-600',
    title: 'CRM integrations',
    subtitle:
      'Connect a CRM so agents can create and advance deals when leads reply or book a meeting.',
    howItWorks:
      'Bidirectional sync for HubSpot, Salesforce, and Pipedrive with field mapping, conflict resolution, and loop prevention.',
    ctaLabel: 'Connect CRM',
    emptyText: 'No CRM connections yet.',
  },
  {
    id: 'messaging',
    label: 'Messaging',
    icon: MessageSquare,
    iconColor: 'text-teal-600',
    title: 'Messaging channels',
    subtitle: 'Connect WhatsApp Business Platform and authorized LinkedIn partner integrations.',
    howItWorks:
      'All messaging channels strictly follow official APIs, opt-in consent rules, and approved template requirements.',
    ctaLabel: 'Add messaging channel',
    emptyText: 'No messaging channels connected yet.',
  },
  {
    id: 'automation',
    label: 'Automation',
    icon: Workflow,
    iconColor: 'text-amber-600',
    title: 'External automation',
    subtitle: 'Trigger n8n workflows and sync lead sheets from Neqtra AI events.',
    howItWorks:
      'Pair Neqtra AI built-in workflows with external n8n instances or Google Sheets via verified API credentials.',
    ctaLabel: 'Add automation tool',
    emptyText: 'No external automation tools connected yet.',
  },
  {
    id: 'webhooks',
    label: 'Webhooks',
    icon: Webhook,
    iconColor: 'text-slate-700',
    title: 'Signed Webhooks',
    subtitle: 'Deliver HMAC-SHA256 signed real-time events to your own backend endpoints.',
    howItWorks:
      'Every webhook payload is signed with your endpoint secret so your receiver can verify authenticity and prevent replay attacks.',
    ctaLabel: 'Add webhook',
    emptyText: 'No webhook endpoints configured yet.',
  },
];

function matchesTab(item: CatalogItem, tab: HubTab): boolean {
  const cat = item.category.toLowerCase();
  const prov = item.provider.toLowerCase();
  if (tab === 'all') return Boolean(item.oauth || item.credentialFields);
  if (tab === 'outbound') return cat === 'outreach' || cat === 'email';
  if (tab === 'calendar') return cat === 'calendar';
  if (tab === 'slack') return prov === 'slack';
  if (tab === 'crm') return cat === 'crm';
  if (tab === 'messaging') return cat === 'messaging' && prov !== 'slack';
  if (tab === 'automation') return cat === 'automation';
  return false;
}

function connectHint(item: CatalogItem, connected: boolean): string {
  if (connected) return 'Connected';
  if (item.oauth?.ready) return 'One click';
  return item.credentialFields ? 'Paste a key' : 'Needs one-time setup';
}

export function IntegrationsHubPage() {
  const queryClient = useQueryClient();
  const { activeOrgId, activeWorkspaceId } = useAuthStore();
  const pushToast = useToastStore((s) => s.push);

  const [activeTab, setActiveTab] = useState<HubTab>('all');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('list');
  const [howItWorksOpen, setHowItWorksOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);

  // Provider configuration modal
  const [configTarget, setConfigTarget] = useState<CatalogItem | null>(null);
  const [credentials, setCredentials] = useState<Record<string, string>>({});
  const [copiedRedirect, setCopiedRedirect] = useState(false);

  // Webhook modal/form
  const [whModalOpen, setWhModalOpen] = useState(false);
  const [whUrl, setWhUrl] = useState('');
  const [whDesc, setWhDesc] = useState('');
  const [createdSecret, setCreatedSecret] = useState<string | null>(null);
  const [copiedSecret, setCopiedSecret] = useState(false);
  const [calShareToken, setCalShareToken] = useState(() =>
    Math.random().toString(36).slice(2, 10)
  );
  const [copiedCalLink, setCopiedCalLink] = useState(false);

  const catalogQuery = useQuery({
    queryKey: ['integration-catalog'],
    queryFn: () => api.get<CatalogItem[]>('/integrations/catalog'),
    enabled: Boolean(activeOrgId),
  });

  const installedQuery = useQuery({
    queryKey: ['integrations', activeOrgId, activeWorkspaceId],
    queryFn: () => api.get<IntegrationItem[]>('/integrations'),
    enabled: Boolean(activeOrgId),
  });

  const webhooksQuery = useQuery({
    queryKey: ['webhooks', activeOrgId, activeWorkspaceId],
    queryFn: () => api.get<WebhookEndpointDTO[]>('/webhooks'),
    enabled: activeTab === 'webhooks' && Boolean(activeOrgId),
  });

  const connectOAuthMutation = useMutation({
    mutationFn: startOneClickConnect,
    onError: (err) =>
      pushToast({
        title: 'Could not start sign-in',
        description: err instanceof ApiClientError ? err.message : 'Please try again.',
        variant: 'error',
      }),
  });

  const closePicker = () => {
    setPickerOpen(false);
    setConfigTarget(null);
    setCredentials({});
  };

  const saveCredsMutation = useMutation({
    mutationFn: (item: CatalogItem) =>
      api.post(`/integrations/${item.provider}/connect`, { credentials }),
    onSuccess: (_res, item) => {
      closePicker();
      queryClient.invalidateQueries({ queryKey: ['integrations'] });
      queryClient.invalidateQueries({ queryKey: ['integrations-list'] });
      pushToast({ title: `${item.name} connected`, variant: 'success' });
    },
    onError: (err) =>
      pushToast({
        title: 'Could not connect',
        description: err instanceof ApiClientError ? err.message : 'Request failed',
        variant: 'error',
      }),
  });

  const testMutation = useMutation({
    mutationFn: (id: string) =>
      api.post<{ ok: boolean; latencyMs: number; error?: string }>(`/integrations/${id}/test`),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['integrations'] });
      queryClient.invalidateQueries({ queryKey: ['integrations-list'] });
      pushToast({
        title: res.ok ? `Connected (${res.latencyMs}ms)` : 'Connection test failed',
        description: res.error,
        variant: res.ok ? 'success' : 'error',
      });
    },
  });

  const syncMutation = useMutation({
    mutationFn: (id: string) => api.post(`/integrations/${id}/sync`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['integrations'] });
      pushToast({ title: 'Synchronization completed', variant: 'success' });
    },
    onError: (err) =>
      pushToast({
        title: 'Sync failed',
        description: err instanceof ApiClientError ? err.message : 'Unable to sync',
        variant: 'error',
      }),
  });

  const disconnectMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/integrations/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['integrations'] });
      queryClient.invalidateQueries({ queryKey: ['integrations-list'] });
      pushToast({ title: 'Integration disconnected', variant: 'default' });
    },
  });

  const createWebhookMutation = useMutation({
    mutationFn: () =>
      api.post<{ signingSecret: string }>('/webhooks', {
        url: whUrl,
        description: whDesc || undefined,
        subscribedEvents: ['conversation.message', 'lead.created', 'meeting.booked'],
      }),
    onSuccess: (res) => {
      setWhUrl('');
      setWhDesc('');
      setWhModalOpen(false);
      setCreatedSecret(res.signingSecret);
      queryClient.invalidateQueries({ queryKey: ['webhooks'] });
      pushToast({ title: 'Signed webhook created', variant: 'success' });
    },
    onError: (err) =>
      pushToast({
        title: 'Could not create webhook',
        description: err instanceof ApiClientError ? err.message : 'Invalid URL',
        variant: 'error',
      }),
  });

  const deleteWebhookMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/webhooks/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['webhooks'] });
      pushToast({ title: 'Webhook deleted', variant: 'default' });
    },
  });

  const catalog = catalogQuery.data ?? [];
  const installed = installedQuery.data ?? [];

  const getTabInstalled = (tabId: HubTab) => {
    const providerKeys = new Set(
      catalog.filter((c) => matchesTab(c, tabId)).map((c) => c.provider.toLowerCase())
    );
    return installed.filter((i) => providerKeys.has(i.provider.toLowerCase()));
  };

  const tabMeta = HUB_TABS.find((t) => t.id === activeTab) ?? HUB_TABS[0];
  const tabCatalog = catalog.filter((c) => matchesTab(c, activeTab));
  const tabInstalled = getTabInstalled(activeTab);
  const connectedCount = tabInstalled.filter((i) => i.status === 'CONNECTED').length;

  const handleStartConnect = (item: CatalogItem) => {
    if (item.oauth?.ready) {
      connectOAuthMutation.mutate(item.provider);
      return;
    }
    setConfigTarget(item);
    setCredentials({});
    setPickerOpen(true);
  };
  const isLeaving = connectOAuthMutation.isPending || connectOAuthMutation.isSuccess;

  const handlePrimaryCta = () => {
    if (activeTab === 'webhooks') {
      setWhModalOpen(true);
    } else if (activeTab === 'slack' && tabCatalog.length === 1) {
      handleStartConnect(tabCatalog[0]);
    } else {
      setPickerOpen(true);
    }
  };

  return (
    <div className="space-y-5">
      {/* Horizontal Category Tab Bar */}
      <div className="flex flex-wrap lg:flex-nowrap items-center gap-0.5 xl:gap-1 border-b border-[#E5E7EB] overflow-x-auto pb-px">
        {HUB_TABS.map((t) => {
          const isActive = activeTab === t.id;
          const count = getTabInstalled(t.id).filter((i) => i.status === 'CONNECTED').length;
          const tabIconKey =
            t.id === 'all'
              ? ''
              : t.id === 'outbound'
              ? 'outbound'
              : t.id === 'calendar'
                ? 'calendar'
                : t.id === 'slack'
                  ? 'slack'
                  : t.id === 'crm'
                    ? 'crms'
                    : t.id === 'messaging'
                      ? 'whatsapp'
                      : t.id === 'automation'
                        ? 'n8n'
                        : 'webhook';
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setActiveTab(t.id);
                setHowItWorksOpen(false);
              }}
              className={`relative px-2.5 xl:px-3 py-2.5 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap transition-colors shrink-0 ${
                isActive
                  ? 'text-[#111827] font-semibold'
                  : 'text-[#6B7280] hover:text-[#111827]'
              }`}
            >
              {t.id === 'all' ? (
                <LayoutGrid className="h-4 w-4" />
              ) : (
                <ProviderIcon provider={tabIconKey} size={16} />
              )}
              <span>{t.label}</span>
              {t.showStatusBadge && (
                <span className="inline-flex items-center gap-1 rounded-full bg-[#F3F4F6] px-1.5 py-0.5 text-[10px] font-medium text-[#6B7280]">
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      count > 0 ? 'bg-emerald-500' : 'bg-amber-400'
                    }`}
                  />
                  {count > 0 ? `${count} connected` : 'Not set up'}
                </span>
              )}
              {isActive && (
                <span className="absolute bottom-0 inset-x-0 h-[2px] bg-[#111827] rounded-full" />
              )}
            </button>
          );
        })}
      </div>

      {/* Main Category Card */}
      <div className="rounded-2xl border border-[#E5E7EB] bg-white p-5 sm:p-6 space-y-5">
        {/* Card Header */}
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <p className="inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-widest text-[#6B7280]">
              {activeTab !== 'all' && (
              <ProviderIcon
                provider={
                  activeTab === 'outbound'
                    ? 'outbound'
                    : activeTab === 'calendar'
                      ? 'calendar'
                      : activeTab === 'slack'
                        ? 'slack'
                        : activeTab === 'crm'
                          ? 'crms'
                          : activeTab === 'messaging'
                            ? 'whatsapp'
                            : activeTab === 'automation'
                              ? 'n8n'
                              : 'webhook'
                }
                size={13}
              />
              )}
              {activeTab === 'webhooks'
                ? (webhooksQuery.data?.length ?? 0) > 0
                  ? `${webhooksQuery.data?.length} CONFIGURED`
                  : 'NONE CONFIGURED'
                : connectedCount > 0
                  ? `${connectedCount} CONNECTED`
                  : 'NONE CONNECTED'}
            </p>
            <h1 className="text-lg font-display font-bold text-[#111827]">{tabMeta.title}</h1>
            <div className="text-xs text-[#6B7280] flex flex-wrap items-center gap-1.5">
              <span>{tabMeta.subtitle}</span>
              <button
                type="button"
                onClick={() => setHowItWorksOpen((v) => !v)}
                className="inline-flex items-center gap-0.5 font-semibold text-[#111827] hover:underline"
              >
                How it works
                {howItWorksOpen ? (
                  <ChevronUp className="h-3.5 w-3.5" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5" />
                )}
              </button>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {activeTab !== 'webhooks' && (
              <div className="hidden sm:flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setViewMode('grid')}
                  aria-label="Grid view"
                  className={`h-9 w-9 rounded-full flex items-center justify-center transition-colors ${
                    viewMode === 'grid'
                      ? 'bg-[#111827] text-white'
                      : 'bg-white border border-[#E5E7EB] text-[#4B5563] hover:text-[#111827]'
                  }`}
                >
                  <LayoutGrid className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('list')}
                  aria-label="List view"
                  className={`h-9 w-9 rounded-full flex items-center justify-center transition-colors ${
                    viewMode === 'list'
                      ? 'bg-[#111827] text-white'
                      : 'bg-white border border-[#E5E7EB] text-[#4B5563] hover:text-[#111827]'
                  }`}
                >
                  <List className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            {activeTab !== 'all' && (
            <button
              type="button"
              onClick={handlePrimaryCta}
              className="inline-flex items-center gap-1.5 h-9 px-4 rounded-full bg-[#111827] hover:bg-[#1F2937] text-white text-xs font-medium transition-colors"
            >
              {activeTab === 'slack' ? (
                <ProviderIcon provider="slack" size={14} />
              ) : (
                <Plus className="h-3.5 w-3.5" />
              )}
              {tabMeta.ctaLabel}
            </button>
            )}
          </div>
        </div>

        {/* Collapsible How It Works Box */}
        {howItWorksOpen && (
          <div className="rounded-xl border border-[#E5E7EB] bg-[#FAFAFB] px-4 py-3 text-xs text-[#4B5563] leading-relaxed">
            {tabMeta.howItWorks}
          </div>
        )}

        {/* ==================== WEBHOOKS TAB BODY ==================== */}
        {activeTab === 'webhooks' ? (
          <div className="space-y-4">
            {createdSecret && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="text-xs text-emerald-900">
                  <p className="font-semibold">Webhook Signing Secret (shown once)</p>
                  <code className="font-mono text-[11px] break-all">{createdSecret}</code>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(createdSecret);
                    setCopiedSecret(true);
                    setTimeout(() => setCopiedSecret(false), 2000);
                  }}
                  className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-white border border-emerald-200 text-xs font-medium text-emerald-900"
                >
                  {copiedSecret ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  {copiedSecret ? 'Copied' : 'Copy secret'}
                </button>
              </div>
            )}

            {webhooksQuery.isLoading ? (
              <Skeleton className="h-20 w-full" />
            ) : !(webhooksQuery.data ?? []).length ? (
              <div className="py-10 text-center text-xs text-[#6B7280]">{tabMeta.emptyText}</div>
            ) : (
              <div className="divide-y divide-[#F1F3F6]">
                {(webhooksQuery.data ?? []).map((wh) => (
                  <div
                    key={wh.id}
                    className="py-3.5 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-[#111827] truncate">{wh.url}</p>
                      <p className="text-[11px] text-[#6B7280] mt-0.5">
                        {wh.description || 'Signed webhook'} · {wh.subscribedEvents.join(', ')}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge variant={wh.isEnabled ? 'success' : 'neutral'}>
                        {wh.isEnabled ? 'Active' : 'Disabled'}
                      </Badge>
                      <button
                        type="button"
                        onClick={() => deleteWebhookMutation.mutate(wh.id)}
                        className="h-8 w-8 rounded-lg border border-[#E5E7EB] hover:border-red-200 hover:bg-red-50 text-[#6B7280] hover:text-red-600 flex items-center justify-center"
                        title="Delete webhook"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : /* ==================== INTEGRATIONS TAB BODY ==================== */
        installedQuery.isLoading ? (
          <Skeleton className="h-20 w-full" />
        ) : tabInstalled.length === 0 ? (
          activeTab === 'crm' ? (
            <div className="py-12 flex flex-col items-center justify-center text-center">
              <div className="flex items-center gap-3 mb-4 opacity-60">
                <span className="h-9 w-9 rounded-xl bg-[#F3F4F6] flex items-center justify-center">
                  <ProviderIcon provider="hubspot" size={20} />
                </span>
                <span className="h-9 w-9 rounded-xl bg-[#F3F4F6] flex items-center justify-center">
                  <ProviderIcon provider="salesforce" size={20} />
                </span>
                <span className="h-9 w-9 rounded-xl bg-[#F3F4F6] flex items-center justify-center">
                  <ProviderIcon provider="pipedrive" size={20} />
                </span>
              </div>
              <p className="text-xs font-medium text-[#374151]">{tabMeta.emptyText}</p>
              <p className="text-[11px] text-[#6B7280] mt-1">
                Connect HubSpot, Salesforce, or Pipedrive to sync deals from replies and bookings.
              </p>
            </div>
          ) : (
            <div className="py-10 text-center text-xs text-[#6B7280]">{tabMeta.emptyText}</div>
          )
        ) : (
          <div
            className={
              viewMode === 'grid'
                ? 'grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4'
                : 'divide-y divide-[#F1F3F6]'
            }
          >
            {tabInstalled.map((conn) => (
              <div
                key={conn.id}
                className={
                  viewMode === 'grid'
                    ? 'rounded-xl border border-[#E5E7EB] p-4 flex flex-col justify-between gap-3'
                    : 'py-3.5 flex flex-wrap items-center justify-between gap-4'
                }
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="h-9 w-9 rounded-xl bg-white border border-[#E5E7EB] flex items-center justify-center shrink-0">
                    <ProviderIcon provider={conn.provider} size={18} />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <p className="text-sm font-semibold text-[#111827] truncate">
                        {conn.displayName}
                      </p>
                    <Badge
                      variant={
                        conn.status === 'CONNECTED'
                          ? 'success'
                          : conn.status === 'ERROR'
                            ? 'danger'
                            : 'neutral'
                      }
                    >
                      {conn.status === 'CONNECTED' ? (
                        <span className="inline-flex items-center gap-1">
                          <CheckCircle2 className="h-3 w-3" /> Connected
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1">
                          <AlertTriangle className="h-3 w-3" />{' '}
                          {conn.status === 'ERROR' ? 'Not working' : 'Needs reconnecting'}
                        </span>
                      )}
                    </Badge>
                  </div>
                  <p className="text-xs text-[#6B7280] mt-0.5 truncate">
                    {conn.accounts[0]?.accountEmail || conn.provider}
                    {conn.lastSyncedAt
                      ? ` · Last synced ${new Date(conn.lastSyncedAt).toLocaleString()}`
                      : ''}
                  </p>
                  {conn.lastError && (
                    <p className="text-[11px] text-red-600 mt-1 truncate">{conn.lastError}</p>
                  )}
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {conn.status !== 'CONNECTED' && (
                    <Button
                      size="sm"
                      disabled={isLeaving}
                      onClick={() => {
                        const item = catalog.find((c) => c.provider === conn.provider);
                        if (item) handleStartConnect(item);
                      }}
                    >
                      Reconnect
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => testMutation.mutate(conn.id)}
                  >
                    Test
                  </Button>
                  {(conn.provider === 'GMAIL' || conn.provider === 'OUTLOOK') && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => syncMutation.mutate(conn.id)}
                  >
                    <RefreshCw className="h-3.5 w-3.5" /> Sync
                  </Button>
                  )}
                  <button
                    type="button"
                    onClick={() => disconnectMutation.mutate(conn.id)}
                    className="h-8 w-8 rounded-lg border border-[#E5E7EB] hover:border-red-200 hover:bg-red-50 text-[#6B7280] hover:text-red-600 flex items-center justify-center transition-colors"
                    title="Disconnect"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* ==================== ONE-CLICK CARDS ==================== */}
        {activeTab === 'all' &&
          (catalogQuery.isLoading ? (
            <Skeleton className="h-40 w-full" />
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
              {tabCatalog.map((item) => {
                const connected = installed.some(
                  (i) => i.provider === item.provider && i.status === 'CONNECTED'
                );
                return (
                  <div
                    key={item.provider}
                    className="rounded-xl border border-[#E5E7EB] p-4 flex items-center gap-3"
                  >
                    <span className="h-10 w-10 rounded-xl border border-[#E5E7EB] flex items-center justify-center shrink-0">
                      <ProviderIcon provider={item.provider} size={20} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold text-[#111827] truncate">{item.name}</p>
                      <p className="text-[11px] text-[#6B7280]">{connectHint(item, connected)}</p>
                    </div>
                    <Button
                      size="sm"
                      variant={connected ? 'secondary' : 'primary'}
                      aria-label={`Connect ${item.name}`}
                      loading={isLeaving && connectOAuthMutation.variables === item.provider}
                      disabled={isLeaving}
                      onClick={() => handleStartConnect(item)}
                    >
                      {connected ? 'Add another' : 'Connect'}
                    </Button>
                  </div>
                );
              })}
            </div>
          ))}
      </div>

      {/* ==================== 2-STEP ADD TOOL MODAL ==================== */}
      {pickerOpen && (
        <DialogOverlay onClose={() => { setPickerOpen(false); setConfigTarget(null); }} className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4 overflow-y-auto">
          <div className="w-full max-w-[600px] rounded-2xl bg-white border border-[#E5E7EB] shadow-[0_24px_60px_rgba(16,24,40,0.2)] overflow-hidden my-auto">
            {/* Modal Header */}
            <div className="px-6 py-4 border-b border-[#F1F3F6] flex items-center justify-between gap-4">
              <div className="flex items-center gap-2.5">
                {configTarget && activeTab !== 'all' && activeTab !== 'slack' && (
                  <button
                    type="button"
                    onClick={() => setConfigTarget(null)}
                    aria-label="Back to step 1"
                    className="p-1 rounded-lg text-[#6B7280] hover:text-[#111827] hover:bg-[#F3F4F6]"
                  >
                    <ArrowLeft className="h-4 w-4" />
                  </button>
                )}
                <h2 className="text-base font-display font-bold text-[#111827]">
                  {configTarget
                    ? `Connect ${configTarget.name}`
                    : activeTab === 'calendar'
                    ? 'Add calendar account'
                    : tabMeta.ctaLabel}
                </h2>
              </div>
              <button
                type="button"
                onClick={closePicker}
                aria-label="Close modal"
                className="p-1 rounded-lg text-[#6B7280] hover:text-[#111827] hover:bg-[#F3F4F6]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-6 max-h-[75vh] overflow-y-auto space-y-6">
              {!configTarget ? (
                <>
                  {/* Step 1 of 2 Subheader */}
                  {activeTab !== 'calendar' && activeTab !== 'crm' && (
                    <div className="flex items-start gap-3">
                      <div className="h-9 w-9 rounded-full bg-[#F3F4F6] flex items-center justify-center text-[#111827] shrink-0">
                        <Mail className="h-4 w-4" />
                      </div>
                      <div>
                        <h3 className="text-sm font-semibold text-[#111827]">
                          {activeTab === 'outbound'
                            ? 'Choose your outbound tool'
                            : `Choose your ${tabMeta.label.toLowerCase()} provider`}
                        </h3>
                        <p className="text-xs text-[#6B7280] mt-0.5">
                          {activeTab === 'outbound'
                            ? 'Step 1 of 2: which tool sends your campaigns?'
                            : 'Step 1 of 2: select a provider to connect to this workspace.'}
                        </p>
                      </div>
                    </div>
                  )}

                  {catalogQuery.isLoading ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <Skeleton className="h-16" />
                      <Skeleton className="h-16" />
                    </div>
                  ) : activeTab === 'calendar' ? (
                    (() => {
                      const shareUrl = `${window.location.origin}/app/integrations?connect=calendar&ws=${activeWorkspaceId ?? 'default'}&ref=${calShareToken}`;
                      const findCatalog = (keys: string[]) =>
                        catalog.find((c) => keys.includes(c.provider.toLowerCase()));
                      const directCalendars = [
                        {
                          key: 'google_calendar',
                          icon: 'googlecalendar',
                          title: 'Google Calendar',
                          desc: 'Connect your Google account',
                          item: findCatalog(['google_calendar', 'googlecalendar']),
                        },
                        {
                          key: 'outlook_calendar',
                          icon: 'outlook',
                          title: 'Outlook Calendar',
                          desc: 'Connect your Microsoft account',
                          item: findCatalog(['outlook_calendar', 'microsoft_calendar', 'outlook']),
                        },
                        {
                          key: 'cal_com',
                          icon: 'calcom',
                          title: 'Cal.com',
                          desc: 'Connect your Cal.com account',
                          item: findCatalog(['cal_com', 'calcom', 'cal']),
                        },
                        {
                          key: 'calendly',
                          icon: 'calendly',
                          title: 'Calendly',
                          desc: 'Connect your Calendly account',
                          item: findCatalog(['calendly']),
                        },
                        {
                          key: 'hubspot',
                          icon: 'hubspot',
                          title: 'HubSpot Meetings',
                          desc: 'Connect your HubSpot account',
                          item: findCatalog(['hubspot']),
                        },
                      ];
                      return (
                        <div className="space-y-5">
                          {/* Calendar integration subheader */}
                          <div className="flex items-start gap-3">
                            <div className="h-9 w-9 rounded-full bg-[#F3F4F6] flex items-center justify-center text-[#111827] shrink-0">
                              <Calendar className="h-4 w-4" />
                            </div>
                            <div>
                              <h3 className="text-sm font-semibold text-[#111827]">
                                Calendar integration
                              </h3>
                              <p className="text-xs text-[#6B7280] mt-0.5">
                                Connect a calendar and configure availability for meeting
                                scheduling.
                              </p>
                            </div>
                          </div>

                          {/* Option 1: Share a link with your client */}
                          <div className="rounded-2xl border border-[#E5E7EB] p-4 space-y-3.5">
                            <div>
                              <h4 className="text-xs font-semibold text-[#111827]">
                                Option 1: Share a link with your client
                              </h4>
                              <p className="text-xs text-[#6B7280] mt-1 leading-relaxed">
                                If your client needs to connect their own calendar, you can either
                                copy the link or email it directly to them.
                              </p>
                            </div>

                            <div className="flex items-center gap-2">
                              <div className="flex-1 min-w-0 h-10 rounded-xl border border-[#E5E7EB] bg-[#FAFAFB] px-3 flex items-center text-xs font-mono text-[#374151] truncate">
                                {shareUrl}
                              </div>
                              <button
                                type="button"
                                onClick={() => {
                                  navigator.clipboard.writeText(shareUrl);
                                  setCopiedCalLink(true);
                                  setTimeout(() => setCopiedCalLink(false), 2000);
                                  pushToast({ title: 'Calendar invite link copied', variant: 'success' });
                                }}
                                title="Copy link"
                                className="h-10 w-10 rounded-full border border-[#E5E7EB] bg-white hover:bg-[#F3F4F6] flex items-center justify-center text-[#374151] shrink-0 transition-colors"
                              >
                                {copiedCalLink ? (
                                  <Check className="h-4 w-4 text-emerald-600" />
                                ) : (
                                  <Copy className="h-4 w-4" />
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setCalShareToken(Math.random().toString(36).slice(2, 10));
                                  pushToast({ title: 'Generated new share link', variant: 'default' });
                                }}
                                title="Regenerate link"
                                className="h-10 w-10 rounded-full border border-[#E5E7EB] bg-white hover:bg-[#F3F4F6] flex items-center justify-center text-[#374151] shrink-0 transition-colors"
                              >
                                <RefreshCw className="h-4 w-4" />
                              </button>
                            </div>

                            {/* Email the Link sub-card */}
                            <div className="rounded-xl border border-[#E5E7EB] bg-[#FAFAFB] p-3.5 flex flex-wrap items-center justify-between gap-3">
                              <div className="flex items-center gap-3 min-w-0">
                                <span className="h-9 w-9 rounded-full bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
                                  <Mail className="h-4 w-4" />
                                </span>
                                <div className="min-w-0">
                                  <p className="text-xs font-semibold text-[#111827]">
                                    Email the Link
                                  </p>
                                  <p className="text-[11px] text-[#6B7280]">
                                    Send the connection link directly to your client&apos;s email
                                  </p>
                                </div>
                              </div>
                              <a
                                href={`mailto:?subject=${encodeURIComponent('Connect your calendar to Neqtra AI')}&body=${encodeURIComponent(`Hi,\n\nPlease use this link to connect your calendar to our Neqtra AI workspace:\n${shareUrl}\n`)}`}
                                className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-full border border-[#E5E7EB] bg-white hover:bg-[#F3F4F6] text-xs font-medium text-[#111827] shrink-0 transition-colors"
                              >
                                <Mail className="h-3.5 w-3.5" />
                                Email link
                              </a>
                            </div>
                          </div>

                          {/* OR Divider */}
                          <div className="flex items-center gap-3">
                            <div className="flex-1 h-px bg-[#E5E7EB]" />
                            <span className="text-[11px] font-medium text-[#9CA3AF]">OR</span>
                            <div className="flex-1 h-px bg-[#E5E7EB]" />
                          </div>

                          {/* Option 2: Connect a calendar directly now */}
                          <div className="rounded-2xl border border-[#E5E7EB] p-4 space-y-3">
                            <h4 className="text-xs font-semibold text-[#111827]">
                              Option 2: Connect a calendar directly now
                            </h4>

                            <div className="space-y-2.5">
                              {directCalendars.map((cal) => (
                                <div
                                  key={cal.key}
                                  className="rounded-xl border border-[#E5E7EB] bg-white px-4 py-3 flex items-center justify-between gap-3"
                                >
                                  <div className="flex items-center gap-3 min-w-0">
                                    <span className="h-9 w-9 rounded-xl bg-[#FAFAFB] border border-[#F1F3F6] flex items-center justify-center shrink-0">
                                      <ProviderIcon provider={cal.icon} size={22} />
                                    </span>
                                    <div className="min-w-0">
                                      <p className="text-xs font-semibold text-[#111827] truncate">
                                        {cal.title}
                                      </p>
                                      <p className="text-[11px] text-[#6B7280] truncate">
                                        {cal.desc}
                                      </p>
                                    </div>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (cal.item) handleStartConnect(cal.item);
                                    }}
                                    className="h-8 px-4 rounded-full border border-[#E5E7EB] bg-white hover:bg-[#111827] hover:text-white hover:border-[#111827] text-xs font-medium text-[#111827] shrink-0 transition-colors"
                                  >
                                    Connect
                                  </button>
                                </div>
                              ))}
                            </div>
                          </div>
                        </div>
                      );
                    })()
                  ) : activeTab === 'outbound' ? (
                    (() => {
                      const emailSequencers: Array<{
                        key: string;
                        backendKey: string;
                        name: string;
                      }> = [
                        { key: 'smartlead', backendKey: 'smartlead', name: 'Smartlead' },
                        { key: 'instantly', backendKey: 'instantly', name: 'Instantly' },
                        { key: 'emailbison', backendKey: 'email_bison', name: 'EmailBison' },
                        { key: 'manyreach', backendKey: 'manyreach', name: 'ManyReach' },
                        { key: 'plusvibe', backendKey: 'plusvibe', name: 'Plusvibe' },
                        { key: 'sendkit', backendKey: 'sendkit', name: 'Sendkit' },
                        { key: 'lemlist', backendKey: 'lemlist', name: 'Lemlist' },
                      ];

                      const linkedinTools: Array<{
                        key: string;
                        backendKey: string;
                        name: string;
                      }> = [
                        { key: 'heyreach', backendKey: 'heyreach', name: 'HeyReach' },
                        { key: 'prosp', backendKey: 'prosp', name: 'Prosp' },
                        { key: 'expandi', backendKey: 'expandi', name: 'Expandi' },
                        { key: 'getsales', backendKey: 'getsales', name: 'GetSales' },
                        { key: 'aimfox', backendKey: 'aimfox', name: 'AimFox' },
                        { key: 'gelee', backendKey: 'gelee', name: 'Gelee' },
                        { key: 'reactin', backendKey: 'reactin', name: 'ReactIn' },
                        { key: 'lemlist', backendKey: 'lemlist', name: 'Lemlist' },
                      ];

                      const isAvailable = (tool: { backendKey: string }) =>
                        catalog.some((c) => c.provider.toLowerCase() === tool.backendKey);

                      const selectOutboundTool = (tool: {
                        key: string;
                        backendKey: string;
                        name: string;
                      }) => {
                        const existing = catalog.find(
                          (c) => c.provider.toLowerCase() === tool.backendKey.toLowerCase()
                        );
                        if (existing) handleStartConnect(existing);
                      };

                      return (
                        <>
                          {/* Email Sequencers */}
                          <div className="space-y-2.5">
                            <div>
                              <h4 className="text-xs font-semibold text-[#111827]">
                                Email sequencers
                              </h4>
                              <p className="text-[11px] text-[#6B7280] mt-0.5">
                                Cold email tools. Replies land in the inbox of the campaign sender.
                              </p>
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                              {emailSequencers.map((tool) => (
                                <button
                                  key={tool.key}
                                  type="button"
                                  disabled={!isAvailable(tool)}
                                  onClick={() => selectOutboundTool(tool)}
                                  className="disabled:opacity-60 disabled:hover:border-[#E5E7EB] disabled:cursor-not-allowed flex items-center justify-between gap-2 p-3 rounded-xl border border-[#E5E7EB] hover:border-[#111827] bg-white transition-all text-left"
                                >
                                  <span className="flex items-center gap-3 min-w-0">
                                    <span className="h-9 w-9 rounded-lg border border-[#E5E7EB] bg-[#FAFAFB] flex items-center justify-center shrink-0">
                                      <ProviderIcon provider={tool.key} size={20} />
                                    </span>
                                    <span className="text-xs font-semibold text-[#111827] truncate">
                                      {tool.name}
                                    </span>
                                  </span>
                                  {!isAvailable(tool) && (
                                    <span className="inline-flex items-center gap-1 rounded-full bg-[#F3F4F6] px-2 py-0.5 text-[10px] font-medium text-[#374151] shrink-0">
                                      Coming soon
                                    </span>
                                  )}
                                </button>
                              ))}
                            </div>
                          </div>

                          {/* LinkedIn Tools */}
                          <div className="space-y-2.5">
                            <div>
                              <h4 className="text-xs font-semibold text-[#111827]">
                                LinkedIn tools
                              </h4>
                              <p className="text-[11px] text-[#6B7280] mt-0.5">
                                LinkedIn outreach. Replies arrive as DMs.
                              </p>
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                              {linkedinTools.map((tool) => (
                                <button
                                  key={`li-${tool.key}`}
                                  type="button"
                                  disabled={!isAvailable(tool)}
                                  onClick={() => selectOutboundTool(tool)}
                                  className="disabled:opacity-60 disabled:hover:border-[#E5E7EB] disabled:cursor-not-allowed flex items-center justify-between gap-2 p-3 rounded-xl border border-[#E5E7EB] hover:border-[#111827] bg-white transition-all text-left"
                                >
                                  <span className="flex items-center gap-3 min-w-0">
                                    <span className="h-9 w-9 rounded-lg border border-[#E5E7EB] bg-[#FAFAFB] flex items-center justify-center shrink-0">
                                      <ProviderIcon provider={tool.key} size={20} />
                                    </span>
                                    <span className="text-xs font-semibold text-[#111827] truncate">
                                      {tool.name}
                                    </span>
                                  </span>
                                  {!isAvailable(tool) && (
                                    <span className="inline-flex items-center gap-1 rounded-full bg-[#F3F4F6] px-2 py-0.5 text-[10px] font-medium text-[#374151] shrink-0">
                                      Coming soon
                                    </span>
                                  )}
                                </button>
                              ))}
                            </div>
                          </div>

                          {/* Footer Helper Note */}
                          <p className="text-xs text-[#6B7280] pt-2 border-t border-[#F1F3F6]">
                            Gmail and Outlook mailboxes are connected under{' '}
                            <Link
                              to="/app/mailboxes"
                              onClick={() => setPickerOpen(false)}
                              className="font-semibold text-[#111827] hover:underline"
                            >
                              Mailboxes
                            </Link>
                            , not here.
                          </p>
                        </>
                      );
                    })()
                  ) : activeTab === 'crm' ? (
                    <div className="space-y-4">
                      <p className="text-xs text-[#6B7280]">
                        Choose which CRM to connect. You can add more than one.
                      </p>
                      <div className="space-y-2.5">
                        {[
                          {
                            key: 'hubspot',
                            title: 'HubSpot',
                            desc: 'Deals, contacts, and AI intent tagging',
                          },
                          {
                            key: 'salesforce',
                            title: 'Salesforce',
                            desc: 'Opportunities, leads, and AI intent tagging',
                          },
                          {
                            key: 'pipedrive',
                            title: 'Pipedrive',
                            desc: 'Deals, people, notes, and AI intent tagging',
                          },
                          {
                            key: 'close',
                            title: 'Close CRM',
                            desc: 'Sync leads, opportunities, and email activities via API key',
                          },
                          {
                            key: 'attio',
                            title: 'Attio CRM',
                            desc: 'Sync workspace people, companies, and pipeline deals',
                          },
                          {
                            key: 'gohighlevel',
                            title: 'GoHighLevel CRM',
                            desc: 'Sync leads, sub-account pipelines, and booked calls',
                          },
                        ].map((crm) => {
                          const item = catalog.find(
                            (c) => c.provider.toLowerCase() === crm.key
                          );
                          return (
                            <div
                              key={crm.key}
                              className="rounded-xl border border-[#E5E7EB] bg-white px-4 py-3.5 flex items-center justify-between gap-3"
                            >
                              <div className="flex items-center gap-3 min-w-0">
                                <span className="h-9 w-9 rounded-xl bg-[#FAFAFB] border border-[#F1F3F6] flex items-center justify-center shrink-0">
                                  <ProviderIcon provider={crm.key} size={22} />
                                </span>
                                <div className="min-w-0">
                                  <p className="text-sm font-semibold text-[#111827] truncate">
                                    {crm.title}
                                  </p>
                                  <p className="text-xs text-[#6B7280] truncate">{crm.desc}</p>
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={() => {
                                  if (item) handleStartConnect(item);
                                }}
                                className="h-8 px-4 rounded-full border border-[#E5E7EB] bg-white hover:bg-[#111827] hover:text-white hover:border-[#111827] text-xs font-medium text-[#111827] shrink-0 transition-colors"
                              >
                                Connect
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {tabCatalog.map((item) => (
                        <button
                          key={item.provider}
                          type="button"
                          onClick={() => handleStartConnect(item)}
                          className="flex items-center justify-between gap-2 p-3.5 rounded-xl border border-[#E5E7EB] hover:border-[#111827] bg-white transition-all text-left"
                        >
                          <span className="flex items-center gap-3 min-w-0">
                            <span className="h-9 w-9 rounded-lg border border-[#E5E7EB] bg-[#FAFAFB] flex items-center justify-center shrink-0">
                              <ProviderIcon provider={item.provider} size={19} />
                            </span>
                            <span className="min-w-0">
                              <span className="block text-xs font-semibold text-[#111827] truncate">
                                {item.name}
                              </span>
                              <span className="block text-[10px] text-[#6B7280]">
                                {connectHint(item, false)}
                              </span>
                            </span>
                          </span>
                          <ExternalLink className="h-3.5 w-3.5 text-[#9CA3AF] shrink-0" />
                        </button>
                      ))}
                    </div>
                  )}
                </>
              ) : (
                <div className="space-y-5">
                  {configTarget.credentialFields && (
                    <form
                      className="space-y-3"
                      onSubmit={(e) => {
                        e.preventDefault();
                        saveCredsMutation.mutate(configTarget);
                      }}
                    >
                      <p className="text-xs text-[#4B5563]">
                        {configTarget.setupInstructions}{' '}
                        {configTarget.keyUrl && (
                          <a
                            href={configTarget.keyUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 font-semibold text-[#111827] hover:underline"
                          >
                            Get your key <ExternalLink className="h-3 w-3" />
                          </a>
                        )}
                      </p>
                      {configTarget.credentialFields.map((field) => (
                        <Input
                          key={field.key}
                          id={`credential-${field.key}`}
                          label={field.label}
                          type={field.secret ? 'password' : 'text'}
                          autoComplete="off"
                          value={credentials[field.key] ?? ''}
                          onChange={(e) =>
                            setCredentials((prev) => ({ ...prev, [field.key]: e.target.value }))
                          }
                          placeholder={field.placeholder}
                        />
                      ))}
                      <div className="flex items-center justify-between gap-3 pt-1">
                        <p className="text-[11px] text-[#6B7280] flex items-center gap-1.5">
                          <ShieldCheck className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                          Stored encrypted. We check it works before saving.
                        </p>
                        <Button
                          type="submit"
                          size="sm"
                          loading={saveCredsMutation.isPending}
                          disabled={configTarget.credentialFields.some(
                            (f) => !credentials[f.key]?.trim()
                          )}
                        >
                          Connect
                        </Button>
                      </div>
                    </form>
                  )}

                  {configTarget.oauth && !configTarget.oauth.ready && (
                    <details
                      open={!configTarget.credentialFields}
                      className="rounded-xl border border-[#E5E7EB] bg-[#FAFAFB] p-4 text-xs text-[#4B5563]"
                    >
                      <summary className="cursor-pointer font-semibold text-[#111827]">
                        Turn on one-click sign-in (one-time setup)
                      </summary>
                      <ol className="mt-3 space-y-3 list-decimal pl-4">
                        <li>
                          <a
                            href={configTarget.oauth.consoleUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 font-semibold text-[#111827] hover:underline"
                          >
                            Create an app with {configTarget.name}{' '}
                            <ExternalLink className="h-3 w-3" />
                          </a>
                          {configTarget.oauth.setupNote && (
                            <span className="block mt-0.5">{configTarget.oauth.setupNote}</span>
                          )}
                        </li>
                        <li>
                          Paste this as its callback (redirect) address:
                          <span className="mt-1.5 flex items-center gap-2">
                            <code className="flex-1 min-w-0 break-all rounded-lg border border-[#E5E7EB] bg-white px-2.5 py-2 text-[11px]">
                              {configTarget.oauth.redirectUri}
                            </code>
                            <button
                              type="button"
                              aria-label="Copy callback address"
                              onClick={() => {
                                navigator.clipboard.writeText(configTarget.oauth!.redirectUri);
                                setCopiedRedirect(true);
                                setTimeout(() => setCopiedRedirect(false), 2000);
                              }}
                              className="h-8 w-8 rounded-lg border border-[#E5E7EB] bg-white flex items-center justify-center shrink-0"
                            >
                              {copiedRedirect ? (
                                <Check className="h-3.5 w-3.5 text-emerald-600" />
                              ) : (
                                <Copy className="h-3.5 w-3.5" />
                              )}
                            </button>
                          </span>
                        </li>
                        <li>
                          Put the app&apos;s ID and secret in the server&apos;s <code>.env</code> file as{' '}
                          <code>{configTarget.oauth.envVars[0]}</code> and{' '}
                          <code>{configTarget.oauth.envVars[1]}</code>, then restart the server.
                        </li>
                      </ol>
                      <p className="mt-3">After that, everyone connects with one click.</p>
                    </details>
                  )}
                  {configTarget.limitations && (
                    <p className="text-[11px] text-[#6B7280]">{configTarget.limitations}</p>
                  )}
                </div>
              )}
            </div>
          </div>
        </DialogOverlay>
      )}

      {/* ==================== ADD WEBHOOK MODAL ==================== */}
      {whModalOpen && (
        <DialogOverlay onClose={() => setWhModalOpen(false)} className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <Card className="w-full max-w-md p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[#111827]">Add Signed Webhook</h3>
              <button
                type="button"
                onClick={() => setWhModalOpen(false)}
                className="text-[#6B7280] hover:text-[#111827]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-3">
              <Input
                label="Endpoint URL"
                value={whUrl}
                onChange={(e) => setWhUrl(e.target.value)}
                placeholder="https://your-app.com/webhooks/neqtra"
              />
              <Input
                label="Description (optional)"
                value={whDesc}
                onChange={(e) => setWhDesc(e.target.value)}
                placeholder="CRM sync receiver"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button size="sm" variant="secondary" onClick={() => setWhModalOpen(false)}>
                Cancel
              </Button>
              <Button
                size="sm"
                disabled={!whUrl.trim() || createWebhookMutation.isPending}
                onClick={() => createWebhookMutation.mutate()}
              >
                {createWebhookMutation.isPending ? 'Creating...' : 'Create Webhook'}
              </Button>
            </div>
          </Card>
        </DialogOverlay>
      )}
    </div>
  );
}
