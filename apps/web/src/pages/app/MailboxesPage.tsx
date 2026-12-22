import { useEffect, useState } from 'react';
import { DialogOverlay } from '../../components/ui/Modal';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Mail,
  Inbox,
  Linkedin,
  Settings,
  Plus,
  X,
  ArrowUpRight,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  Trash2,
  Loader2,
  Copy,
  Check,
  ExternalLink,
  Plug,
  ShieldCheck,
} from 'lucide-react';
import { api, ApiClientError } from '../../lib/api';
import { startOneClickConnect } from '../../lib/integrations';
import { useAuthStore } from '../../store/auth';
import { useToastStore } from '../../store/toast';
import { Badge, Skeleton } from '../../components/ui/Primitives';
import { Button } from '../../components/ui/Button';
import { ProviderIcon } from '../../components/ui/ProviderIcon';

type MailboxTab = 'direct' | 'outbound' | 'linkedin';
type DirectProvider = 'gmail' | 'outlook';
type AccountType = 'work' | 'personal';

interface IntegrationConnectionDTO {
  id: string;
  provider: string;
  displayName: string;
  status: string;
  lastSyncedAt?: string | null;
  lastError?: string | null;
  accounts?: Array<{ accountEmail: string | null; accountName: string | null }>;
}

const GRID_BG_STYLE = {
  backgroundImage:
    'linear-gradient(to right, rgba(16,185,129,0.05) 1px, transparent 1px), linear-gradient(to bottom, rgba(16,185,129,0.05) 1px, transparent 1px)',
  backgroundSize: '20px 20px',
};

interface DeliverabilityDTO {
  checkedAt: string;
  outbound30d: {
    sent: number;
    failed: number;
    bounced: number;
    deliveryRatePct: number;
  };
  domains: Array<{
    domain: string;
    mailboxes: string[];
    score: number;
    mx: { status: 'pass' | 'warn' | 'fail'; detail: string };
    spf: { status: 'pass' | 'warn' | 'fail'; record: string | null; detail: string };
    dmarc: { status: 'pass' | 'warn' | 'fail'; record: string | null; detail: string };
    dkim: { status: 'pass' | 'warn' | 'fail'; selector: string | null; detail: string };
    recommendations: string[];
  }>;
}

const DIRECT_PROVIDERS = ['gmail', 'outlook', 'smtp', 'imap'];
const OUTBOUND_PROVIDERS = ['smartlead', 'instantly', 'lemlist'];
const LINKEDIN_PROVIDERS = ['linkedin'];

const OAUTH_ERROR_TEXT: Record<string, string> = {
  OAUTH_DENIED: 'Access was not granted in the provider window.',
  INVALID_CALLBACK: 'The sign-in response was incomplete. Try connecting again.',
  INVALID_STATE: 'This sign-in link expired or was already used. Try connecting again.',
  SESSION_MISMATCH: 'Finish the connection in the same browser you started it in.',
  TOKEN_EXCHANGE_FAILED: 'The provider did not accept the sign-in. Try connecting again.',
  IDENTITY_CHECK_FAILED: 'The mailbox could not be verified, so nothing was saved.',
  UNSUPPORTED_PROVIDER: 'This provider cannot be connected this way.',
  INTERNAL_ERROR: 'Something went wrong while connecting. Try again.',
};

export function MailboxesPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { activeOrgId, activeWorkspaceId } = useAuthStore();
  const pushToast = useToastStore((s) => s.push);

  const [tab, setTab] = useState<MailboxTab>('direct');
  const [addOpen, setAddOpen] = useState(false);
  const [directProvider, setDirectProvider] = useState<DirectProvider>('gmail');
  const [accountType, setAccountType] = useState<AccountType>('work');
  const [copiedField, setCopiedField] = useState<'google' | 'ms' | null>(null);
  const [searchParams, setSearchParams] = useSearchParams();

  // Result of the OAuth round trip: the API redirects here with a fixed code, never provider text.
  useEffect(() => {
    const result = searchParams.get('oauth');
    if (!result) return;
    const code = searchParams.get('code') ?? '';
    if (result === 'connected') {
      pushToast({ title: 'Mailbox connected', variant: 'success' });
      queryClient.invalidateQueries({ queryKey: ['integrations-list'] });
    } else {
      pushToast({ title: 'Mailbox not connected', description: OAUTH_ERROR_TEXT[code] ?? OAUTH_ERROR_TEXT.INTERNAL_ERROR, variant: 'error' });
    }
    const next = new URLSearchParams(searchParams);
    for (const key of ['oauth', 'code', 'provider']) next.delete(key);
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams, pushToast, queryClient]);

  const dismissKey = `neqtra_mailboxes_banner_dismissed_${activeWorkspaceId || activeOrgId || 'default'}`;
  const [bannerDismissed, setBannerDismissed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(dismissKey) === '1';
    } catch {
      return false;
    }
  });

  const integrationsQuery = useQuery({
    queryKey: ['integrations-list', activeOrgId, activeWorkspaceId],
    queryFn: () => api.get<IntegrationConnectionDTO[]>('/integrations'),
    enabled: Boolean(activeOrgId),
  });

  const deliverabilityQuery = useQuery({
    queryKey: ['mailbox-deliverability', activeOrgId, activeWorkspaceId],
    queryFn: () => api.get<DeliverabilityDTO>('/conversations/mailboxes/deliverability'),
    enabled: Boolean(activeOrgId),
    staleTime: 60_000,
  });

  const rotationPoolQuery = useQuery({
    queryKey: ['outbound-mailbox-pool', activeOrgId, activeWorkspaceId],
    queryFn: () =>
      api.get<{
        totalMailboxes: number;
        activeMailboxes: number;
        totalDailyCapacity: number;
        totalSentToday: number;
        totalRemainingToday: number;
        mailboxes: Array<{
          id: string;
          displayName: string;
          provider: string;
          dailySendLimit: number;
          sentToday: number;
          remainingToday: number;
          utilizationPct: number;
          healthStatus: 'READY' | 'NEAR_CAP' | 'CAPPED' | 'PAUSED_BOUNCE';
          pauseReason?: string | null;
        }>;
      }>('/workflows/outbound/mailbox-pool'),
    enabled: Boolean(activeOrgId),
    staleTime: 30_000,
  });

  const resumeBounceMutation = useMutation({
    mutationFn: (id: string) => api.post(`/workflows/outbound/mailbox-pool/${id}/resume`, {}),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['outbound-mailbox-pool'] });
      pushToast({ title: 'Mailbox resumed for outbound rotation', variant: 'success' });
    },
    onError: (err) => {
      pushToast({
        title: 'Could not resume mailbox',
        description: err instanceof ApiClientError ? err.message : 'Try again',
        variant: 'error',
      });
    },
  });

  const updateCapMutation = useMutation({
    mutationFn: ({ id, dailySendLimit }: { id: string; dailySendLimit: number }) =>
      api.patch(`/workflows/outbound/mailbox-pool/${id}`, { dailySendLimit }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['outbound-mailbox-pool'] });
      pushToast({ title: 'Daily send cap updated', variant: 'success' });
    },
    onError: (err) => {
      pushToast({
        title: 'Could not update cap',
        description: err instanceof ApiClientError ? err.message : 'Try again',
        variant: 'error',
      });
    },
  });

  const startOAuthMutation = useMutation({
    mutationFn: ({ providerKey }: { providerKey: DirectProvider; accountKind: AccountType }) =>
      startOneClickConnect(providerKey),
    onError: (err) => {
      pushToast({
        title: 'Could not start sign-in',
        description: err instanceof ApiClientError ? err.message : 'Please try again.',
        variant: 'warning',
      });
    },
  });

  const syncMutation = useMutation({
    mutationFn: (id: string) => api.post(`/integrations/${id}/sync`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['integrations-list'] });
      pushToast({ title: 'Mailbox synchronization triggered', variant: 'success' });
    },
    onError: (err) => {
      pushToast({
        title: 'Sync failed',
        description: err instanceof ApiClientError ? err.message : 'Unable to sync mailbox',
        variant: 'error',
      });
    },
  });

  const disconnectMutation = useMutation({
    mutationFn: (id: string) => api.delete<{ warning?: string }>(`/integrations/${id}`),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['integrations-list'] });
      pushToast(
        res?.warning
          ? { title: 'Mailbox disconnected', description: res.warning, variant: 'warning' }
          : { title: 'Mailbox disconnected', variant: 'default' }
      );
    },
  });

  const handleDismissBanner = () => {
    try {
      localStorage.setItem(dismissKey, '1');
    } catch {
      // ignore storage errors
    }
    setBannerDismissed(true);
  };

  const handleRefreshFromTools = async () => {
    await integrationsQuery.refetch();
    pushToast({ title: 'Refreshed mailboxes from connected tools', variant: 'default' });
  };

  const handleCopy = async (text: string, field: 'google' | 'ms') => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(field);
      setTimeout(() => setCopiedField(null), 2000);
      pushToast({ title: 'Copied to clipboard', variant: 'success' });
    } catch {
      pushToast({ title: 'Could not copy to clipboard', variant: 'warning' });
    }
  };

  const outboundSet = new Set([
    ...OUTBOUND_PROVIDERS,
    'smartlead',
    'instantly',
    'email_bison',
    'emailbison',
    'plusvibe',
    'lemlist',
  ]);
  const linkedinSet = new Set([
    ...LINKEDIN_PROVIDERS,
    'heyreach',
    'expandi',
    'aimfox',
    'getsales',
  ]);
  const allConnections = integrationsQuery.data ?? [];
  const directConnections = allConnections.filter((c) =>
    DIRECT_PROVIDERS.includes((c.provider ?? '').toLowerCase())
  );
  const outboundConnections = allConnections.filter((c) =>
    outboundSet.has((c.provider ?? '').toLowerCase())
  );
  const linkedinConnections = allConnections.filter((c) =>
    linkedinSet.has((c.provider ?? '').toLowerCase())
  );

  const googleClientId =
    import.meta.env.VITE_GOOGLE_OAUTH_CLIENT_ID ||
    'Configure VITE_GOOGLE_OAUTH_CLIENT_ID / GOOGLE_CLIENT_ID in .env';
  const msClientId = import.meta.env.VITE_MICROSOFT_CLIENT_ID || 'YOUR_MICROSOFT_CLIENT_ID';
  const msRedirectUri = encodeURIComponent(
    `${window.location.origin}/api/v1/integrations/outlook/oauth/callback`
  );
  const msAdminConsentUrl = `https://login.microsoftonline.com/YOUR_TENANT_ID/adminconsent?client_id=${msClientId}&redirect_uri=${msRedirectUri}`;

  const renderConnectionRows = (items: IntegrationConnectionDTO[]) => (
    <div className="divide-y divide-[#F1F3F6]">
      {items.map((conn) => (
        <div
          key={conn.id}
          className="py-3.5 flex flex-wrap items-center justify-between gap-4"
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="h-9 w-9 rounded-lg bg-[#F8F9FB] border border-[#E5E7EB] flex items-center justify-center text-xs font-bold uppercase text-[#374151] shrink-0">
              {(conn.provider ?? '').slice(0, 2)}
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
                      <AlertTriangle className="h-3 w-3" /> {conn.status}
                    </span>
                  )}
                </Badge>
              </div>
              <p className="text-xs text-[#6B7280] truncate mt-0.5">
                {conn.accounts?.[0]?.accountEmail || conn.provider}
                {conn.lastSyncedAt
                  ? ` · Synced ${new Date(conn.lastSyncedAt).toLocaleString()}`
                  : ''}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="secondary"
              disabled={syncMutation.isPending}
              onClick={() => syncMutation.mutate(conn.id)}
            >
              <RefreshCw className="h-3.5 w-3.5" /> Sync
            </Button>
            <button
              type="button"
              onClick={() => disconnectMutation.mutate(conn.id)}
              className="h-8 w-8 rounded-lg border border-[#E5E7EB] hover:border-red-200 hover:bg-red-50 text-[#6B7280] hover:text-red-600 flex items-center justify-center transition-colors"
              title="Disconnect mailbox"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      ))}
    </div>
  );

  return (
    <div className="space-y-5">
      {/* Page Header */}
      <div>
        <h1 className="text-2xl font-display font-bold text-[#111827]">Mailboxes</h1>
        <p className="text-xs text-[#6B7280] mt-1">
          Every inbox your agents reply from, wherever it is connected.
        </p>
      </div>

      {/* Sub-Tabs */}
      <div className="flex items-center gap-5 border-b border-[#E5E7EB]">
        <button
          type="button"
          onClick={() => setTab('direct')}
          className={`relative pb-3 text-xs font-medium flex items-center gap-2 transition-colors ${
            tab === 'direct'
              ? 'text-[#111827] font-semibold'
              : 'text-[#6B7280] hover:text-[#111827]'
          }`}
        >
          <span className="inline-flex items-center gap-1">
            <ProviderIcon provider="gmail" size={14} />
            <ProviderIcon provider="outlook" size={14} />
          </span>
          Connected directly
          {directConnections.length > 0 && (
            <span className="rounded-full bg-[#F3F4F6] px-1.5 py-0.5 text-[10px] text-[#4B5563]">
              {directConnections.length}
            </span>
          )}
          {tab === 'direct' && (
            <span className="absolute bottom-0 inset-x-0 h-[2px] bg-[#111827] rounded-full" />
          )}
        </button>

        <button
          type="button"
          onClick={() => setTab('outbound')}
          className={`relative pb-3 text-xs font-medium flex items-center gap-2 transition-colors ${
            tab === 'outbound'
              ? 'text-[#111827] font-semibold'
              : 'text-[#6B7280] hover:text-[#111827]'
          }`}
        >
          <Inbox className="h-3.5 w-3.5 text-[#4B5563]" />
          From outbound tools
          {outboundConnections.length > 0 && (
            <span className="rounded-full bg-[#F3F4F6] px-1.5 py-0.5 text-[10px] text-[#4B5563]">
              {outboundConnections.length}
            </span>
          )}
          {tab === 'outbound' && (
            <span className="absolute bottom-0 inset-x-0 h-[2px] bg-[#111827] rounded-full" />
          )}
        </button>

        <button
          type="button"
          onClick={() => setTab('linkedin')}
          className={`relative pb-3 text-xs font-medium flex items-center gap-2 transition-colors ${
            tab === 'linkedin'
              ? 'text-[#111827] font-semibold'
              : 'text-[#6B7280] hover:text-[#111827]'
          }`}
        >
          <ProviderIcon provider="linkedin" size={14} />
          LinkedIn
          {tab === 'linkedin' && (
            <span className="absolute bottom-0 inset-x-0 h-[2px] bg-[#111827] rounded-full" />
          )}
        </button>
      </div>

      {/* ==================== TAB 1: CONNECTED DIRECTLY ==================== */}
      {tab === 'direct' && (
        <>
          {/* Live DNS Deliverability & Sender Health Card */}
          {deliverabilityQuery.data && deliverabilityQuery.data.domains.length > 0 && (
            <div className="cb-pane p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <span
                    className="h-9 w-9 rounded-xl flex items-center justify-center shrink-0"
                    style={{
                      background: 'var(--cb-primary-soft, #d6e8f5)',
                      color: 'var(--cb-primary-ink, #1d5578)',
                    }}
                  >
                    <ShieldCheck className="h-4 w-4" />
                  </span>
                  <div>
                    <h2 className="text-sm font-semibold text-[var(--cb-text,#14202a)]">
                      Deliverability &amp; DNS Health
                    </h2>
                    <p className="text-[11px] text-[var(--cb-muted,#4c5a65)]">
                      Live SPF, DKIM, DMARC &amp; MX verification · 30-day delivery rate:{' '}
                      <strong className="text-[var(--cb-text,#14202a)] tabular-nums">
                        {deliverabilityQuery.data.outbound30d.deliveryRatePct}%
                      </strong>{' '}
                      ({deliverabilityQuery.data.outbound30d.sent} sent
                      {deliverabilityQuery.data.outbound30d.failed +
                        deliverabilityQuery.data.outbound30d.bounced >
                      0
                        ? `, ${deliverabilityQuery.data.outbound30d.failed + deliverabilityQuery.data.outbound30d.bounced} failed/bounced`
                        : ''}
                      )
                    </p>
                  </div>
                </div>
                <Button
                  size="sm"
                  variant="secondary"
                  loading={deliverabilityQuery.isFetching}
                  onClick={() => void deliverabilityQuery.refetch()}
                >
                  <RefreshCw className="h-3.5 w-3.5" /> Re-check DNS
                </Button>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                {deliverabilityQuery.data.domains.map((d) => {
                  const pillVariant = (s: 'pass' | 'warn' | 'fail') =>
                    s === 'pass' ? 'success' : s === 'warn' ? 'warning' : 'danger';
                  return (
                    <div
                      key={d.domain}
                      className="rounded-2xl border border-[var(--cb-line,rgba(20,32,42,0.09))] bg-white/80 p-4 space-y-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-[var(--cb-text,#14202a)] truncate">
                            {d.domain}
                          </p>
                          <p className="text-[11px] text-[var(--cb-faint,#64748b)] truncate">
                            {d.mailboxes.join(', ')}
                          </p>
                        </div>
                        <Badge
                          variant={
                            d.score >= 85 ? 'success' : d.score >= 60 ? 'warning' : 'danger'
                          }
                        >
                          Score {d.score}/100
                        </Badge>
                      </div>

                      <div className="flex flex-wrap gap-1.5">
                        <Badge variant={pillVariant(d.mx.status)} title={d.mx.detail}>
                          MX: {d.mx.status.toUpperCase()}
                        </Badge>
                        <Badge variant={pillVariant(d.spf.status)} title={d.spf.detail}>
                          SPF: {d.spf.status.toUpperCase()}
                        </Badge>
                        <Badge variant={pillVariant(d.dkim.status)} title={d.dkim.detail}>
                          DKIM: {d.dkim.status.toUpperCase()}
                        </Badge>
                        <Badge variant={pillVariant(d.dmarc.status)} title={d.dmarc.detail}>
                          DMARC: {d.dmarc.status.toUpperCase()}
                        </Badge>
                      </div>

                      {d.recommendations.length > 0 && (
                        <ul className="space-y-1 text-[11px] text-[var(--cb-muted,#4c5a65)] list-disc pl-4">
                          {d.recommendations.map((rec, idx) => (
                            <li key={idx}>{rec}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Outbound Mailbox Rotation & Daily Send Caps */}
          {rotationPoolQuery.data && rotationPoolQuery.data.mailboxes.length > 0 && (
            <div className="rounded-2xl border border-[var(--cb-line,rgba(20,32,42,0.1))] bg-white/85 backdrop-blur-md p-5 space-y-4 shadow-[0_1px_2px_rgba(16,24,40,0.03)]">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-semibold text-[var(--cb-text,#14202a)]">
                    Outbound Mailbox Rotation &amp; Daily Send Caps
                  </h2>
                  <p className="text-xs text-[var(--cb-muted,#4c5a65)] mt-0.5">
                    Sequences automatically load-balance across connected mailboxes and stop when daily caps are reached.
                  </p>
                </div>
                <div className="flex items-center gap-2 text-xs">
                  <Badge variant="brand">
                    {rotationPoolQuery.data.totalSentToday} / {rotationPoolQuery.data.totalDailyCapacity} sent today
                  </Badge>
                  <Badge variant="success">
                    {rotationPoolQuery.data.totalRemainingToday} remaining
                  </Badge>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {rotationPoolQuery.data.mailboxes.map((mb) => (
                  <div
                    key={mb.id}
                    className="rounded-xl border border-[var(--cb-line,rgba(20,32,42,0.1))] bg-[var(--cb-surface,#fbfcfd)] p-3.5 space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-[var(--cb-text,#14202a)] truncate">
                          {mb.displayName}
                        </p>
                        <p className="text-[11px] text-[var(--cb-muted,#4c5a65)]">
                          {mb.provider} · {mb.sentToday} sent / {mb.remainingToday} left today
                        </p>
                      </div>
                      <Badge
                        variant={
                          mb.healthStatus === 'PAUSED_BOUNCE' || mb.healthStatus === 'CAPPED'
                            ? 'danger'
                            : mb.healthStatus === 'NEAR_CAP'
                              ? 'warning'
                              : 'success'
                        }
                        title={mb.pauseReason ?? undefined}
                      >
                        {mb.healthStatus === 'PAUSED_BOUNCE'
                          ? 'Paused (Bounce Guard)'
                          : mb.healthStatus === 'CAPPED'
                            ? 'Capped'
                            : mb.healthStatus === 'NEAR_CAP'
                              ? 'Near Cap'
                              : 'Ready'}
                      </Badge>
                    </div>
                    {mb.healthStatus === 'PAUSED_BOUNCE' && (
                      <div className="flex items-center justify-between gap-2 rounded-lg bg-rose-50 border border-rose-200 px-2.5 py-1.5 text-[11px] text-rose-800">
                        <span className="truncate">{mb.pauseReason || 'Paused due to >3% bounce rate'}</span>
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={resumeBounceMutation.isPending}
                          onClick={() => resumeBounceMutation.mutate(mb.id)}
                          className="h-6 px-2 text-[10px] shrink-0"
                        >
                          Resume
                        </Button>
                      </div>
                    )}
                    <div className="h-1.5 w-full rounded-full bg-gray-200 overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all ${
                          mb.healthStatus === 'CAPPED'
                            ? 'bg-rose-500'
                            : mb.healthStatus === 'NEAR_CAP'
                              ? 'bg-amber-500'
                              : 'bg-emerald-500'
                        }`}
                        style={{ width: `${mb.utilizationPct}%` }}
                      />
                    </div>
                    <div className="flex items-center justify-between gap-2 pt-0.5">
                      <span className="text-[11px] text-[var(--cb-muted,#4c5a65)]">Daily send cap:</span>
                      <div className="flex items-center gap-1.5">
                        {[25, 50, 100, 200].map((cap) => (
                          <button
                            key={cap}
                            type="button"
                            disabled={updateCapMutation.isPending}
                            onClick={() => updateCapMutation.mutate({ id: mb.id, dailySendLimit: cap })}
                            className={`px-2 py-0.5 rounded-md text-[11px] font-medium border transition-colors ${
                              mb.dailySendLimit === cap
                                ? 'bg-[var(--cb-pill,#14202a)] text-[var(--cb-on-pill,#f3f7f8)] border-transparent'
                                : 'bg-white text-[var(--cb-muted,#4c5a65)] border-[var(--cb-line-2,rgba(20,32,42,0.14))] hover:bg-gray-50'
                            }`}
                          >
                            {cap}/day
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {!bannerDismissed && (
            <div
              className="relative rounded-2xl border border-emerald-200/80 bg-white p-5 sm:p-6 shadow-[0_1px_2px_rgba(16,24,40,0.03)]"
              style={GRID_BG_STYLE}
            >
              <button
                type="button"
                onClick={handleDismissBanner}
                aria-label="Dismiss banner"
                className="absolute top-4 right-4 p-1 rounded-lg text-[#9CA3AF] hover:text-[#111827] hover:bg-white/80 transition-colors"
              >
                <X className="h-4 w-4" />
              </button>

              <div className="flex items-start gap-4 pr-8">
                <div className="h-10 w-10 rounded-xl bg-emerald-50 border border-emerald-200/80 flex items-center justify-center text-emerald-700 shrink-0">
                  <Inbox className="h-5 w-5" />
                </div>

                <div className="space-y-3">
                  <div>
                    <h2 className="text-sm font-semibold text-[#111827]">
                      Reply from your own mailboxes. Connect them directly.
                    </h2>
                    <p className="text-xs text-[#4B5563] mt-1 max-w-2xl leading-relaxed">
                      Instead of replying through your sequencer&apos;s API, your agents can read
                      and reply straight from your Gmail, Google Workspace, or Microsoft 365
                      mailboxes with full thread preservation.
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {['Google Workspace', 'Microsoft 365', 'Gmail', 'Outlook', 'SMTP / IMAP'].map(
                      (name) => (
                        <span
                          key={name}
                          className="rounded-full bg-white border border-[#E5E7EB] px-2.5 py-0.5 text-[11px] font-medium text-[#374151]"
                        >
                          {name}
                        </span>
                      )
                    )}
                    <span className="text-[11px] text-[#9CA3AF]">and more</span>
                  </div>

                  <div className="flex items-center gap-4 pt-1">
                    <button
                      type="button"
                      onClick={() => setAddOpen(true)}
                      className="inline-flex items-center gap-1.5 h-9 px-4 rounded-full bg-[#111827] hover:bg-[#1F2937] text-white text-xs font-medium transition-colors"
                    >
                      Connect a mailbox <ArrowUpRight className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={handleDismissBanner}
                      className="text-xs font-medium text-[#6B7280] hover:text-[#111827] transition-colors"
                    >
                      Not now
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          <div className="rounded-2xl border border-[#E5E7EB] bg-white overflow-hidden">
            <div className="px-5 py-4 border-b border-[#F1F3F6] flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="h-9 px-2 rounded-xl bg-[#F8F9FB] border border-[#E5E7EB] flex items-center justify-center gap-1.5 shrink-0">
                  <ProviderIcon provider="gmail" size={16} />
                  <ProviderIcon provider="outlook" size={16} />
                </div>
                <div>
                  <h2 className="text-sm font-semibold text-[#111827]">Connected directly</h2>
                  <p className="text-xs text-[#6B7280] mt-0.5">
                    Gmail and Outlook accounts signed in to Neqtra AI. Replies are read and sent
                    from here.
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => navigate('/app/integrations')}
                  className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-full border border-[#E5E7EB] bg-white hover:bg-[#F8F9FB] text-xs font-medium text-[#374151] transition-colors"
                >
                  <Settings className="h-3.5 w-3.5" />
                  Settings
                </button>
                <button
                  type="button"
                  onClick={() => setAddOpen(true)}
                  className="inline-flex items-center gap-1.5 h-9 px-4 rounded-full bg-[#111827] hover:bg-[#1F2937] text-white text-xs font-medium transition-colors"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add mailbox
                </button>
              </div>
            </div>

            <div className="p-6">
              {integrationsQuery.isLoading ? (
                <div className="space-y-3">
                  <Skeleton className="h-16 w-full" />
                  <Skeleton className="h-16 w-full" />
                </div>
              ) : directConnections.length === 0 ? (
                <div className="py-16 flex flex-col items-center justify-center text-center">
                  <Mail className="h-10 w-10 text-[#9CA3AF] stroke-[1.5] mb-3.5" />
                  <h3 className="text-sm font-semibold text-[#111827]">No mailboxes connected</h3>
                  <p className="text-xs text-[#6B7280] mt-1.5 max-w-sm leading-relaxed">
                    Connect a Gmail or Outlook account directly to start receiving emails here.
                  </p>
                  <button
                    type="button"
                    onClick={() => setAddOpen(true)}
                    className="mt-5 inline-flex items-center gap-1.5 h-9 px-5 rounded-full bg-[#111827] hover:bg-[#1F2937] text-white text-xs font-medium transition-colors"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add mailbox
                  </button>
                </div>
              ) : (
                renderConnectionRows(directConnections)
              )}
            </div>
          </div>
        </>
      )}

      {/* ==================== TAB 2: FROM OUTBOUND TOOLS ==================== */}
      {tab === 'outbound' && (
        <div className="rounded-2xl border border-[#E5E7EB] bg-white overflow-hidden">
          <div className="px-5 py-4 border-b border-[#F1F3F6] flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="h-9 w-9 rounded-xl bg-violet-50 border border-violet-100 flex items-center justify-center shrink-0">
                <Plug className="h-4 w-4 text-violet-600" />
              </div>
              <div>
                <h2 className="text-sm font-semibold text-[#111827]">Sending mailboxes</h2>
                <p className="text-xs text-[#6B7280] mt-0.5">
                  Pulled from your outbound tools. Edit them in the tool; Neqtra AI only reads
                  this list.
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={handleRefreshFromTools}
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-full border border-[#E5E7EB] bg-white hover:bg-[#F8F9FB] text-xs font-medium text-[#111827] transition-colors"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${integrationsQuery.isFetching ? 'animate-spin' : ''}`}
              />
              Refresh from tools
            </button>
          </div>

          <div className="p-6">
            {integrationsQuery.isLoading ? (
              <Skeleton className="h-24 w-full" />
            ) : outboundConnections.length === 0 ? (
              <div className="py-16 flex flex-col items-center justify-center text-center">
                <Plug className="h-9 w-9 text-[#9CA3AF] stroke-[1.5] mb-3.5" />
                <h3 className="text-sm font-semibold text-[#111827]">No sending mailboxes yet</h3>
                <p className="text-xs text-[#6B7280] mt-1.5 max-w-sm leading-relaxed">
                  Connect an outbound tool under Integrations, Apps, then refresh to pull its
                  mailboxes.
                </p>
                <div className="mt-5 flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => navigate('/app/integrations')}
                    className="h-9 px-4 rounded-full border border-[#E5E7EB] bg-white hover:bg-[#F8F9FB] text-xs font-medium text-[#111827] transition-colors"
                  >
                    Go to integrations
                  </button>
                  <button
                    type="button"
                    onClick={handleRefreshFromTools}
                    className="h-9 px-4 rounded-full border border-[#E5E7EB] bg-white hover:bg-[#F8F9FB] text-xs font-medium text-[#111827] transition-colors"
                  >
                    Refresh from tools
                  </button>
                </div>
              </div>
            ) : (
              renderConnectionRows(outboundConnections)
            )}
          </div>
        </div>
      )}

      {/* ==================== TAB 3: LINKEDIN ==================== */}
      {tab === 'linkedin' && (
        <div className="rounded-2xl border border-[#E5E7EB] bg-white overflow-hidden">
          <div className="px-5 py-4 border-b border-[#F1F3F6] flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="h-9 w-9 rounded-xl bg-sky-50 border border-sky-100 flex items-center justify-center shrink-0">
                <Linkedin className="h-4 w-4 text-[#0A66C2]" />
              </div>
              <div>
                <h2 className="text-sm font-semibold text-[#111827]">LinkedIn senders</h2>
                <p className="text-xs text-[#6B7280] mt-0.5">
                  Profiles pulled from authorized LinkedIn partner integrations. Edit them in the
                  tool; Neqtra AI only reads this list.
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={handleRefreshFromTools}
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-full border border-[#E5E7EB] bg-white hover:bg-[#F8F9FB] text-xs font-medium text-[#111827] transition-colors"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${integrationsQuery.isFetching ? 'animate-spin' : ''}`}
              />
              Refresh from tools
            </button>
          </div>

          <div className="p-6">
            {integrationsQuery.isLoading ? (
              <Skeleton className="h-24 w-full" />
            ) : linkedinConnections.length === 0 ? (
              <div className="py-16 flex flex-col items-center justify-center text-center">
                <Linkedin className="h-8 w-8 text-[#0A66C2] mb-3.5" />
                <h3 className="text-sm font-semibold text-[#111827]">
                  No LinkedIn integration senders yet
                </h3>
                <p className="text-xs text-[#6B7280] mt-1.5 max-w-sm leading-relaxed">
                  Connect an authorized LinkedIn tool under Integrations, or refresh to pull
                  sender profiles from the API.
                </p>
                <div className="mt-5 flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => navigate('/app/integrations')}
                    className="h-9 px-4 rounded-full border border-[#E5E7EB] bg-white hover:bg-[#F8F9FB] text-xs font-medium text-[#111827] transition-colors"
                  >
                    Go to integrations
                  </button>
                  <button
                    type="button"
                    onClick={handleRefreshFromTools}
                    className="h-9 px-4 rounded-full border border-[#E5E7EB] bg-white hover:bg-[#F8F9FB] text-xs font-medium text-[#111827] transition-colors"
                  >
                    Refresh from tools
                  </button>
                </div>
              </div>
            ) : (
              renderConnectionRows(linkedinConnections)
            )}
          </div>
        </div>
      )}

      {/* ==================== ADD MAILBOX MODAL (GMAIL + OUTLOOK DIRECT) ==================== */}
      {addOpen && (
        <DialogOverlay onClose={() => setAddOpen(false)} className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4 overflow-y-auto">
          <div className="w-full max-w-[520px] rounded-2xl bg-white border border-[#E5E7EB] shadow-[0_24px_60px_rgba(16,24,40,0.2)] p-6 space-y-5 my-auto">
            {/* Modal Header */}
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="text-lg font-display font-bold text-[#111827]">Add mailbox</h2>
                <p className="text-xs text-[#6B7280] mt-1 leading-relaxed">
                  Mailboxes are added without an inbox agent. Link one later from this list using
                  Edit, or from the agent&apos;s Mailboxes tab.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAddOpen(false)}
                aria-label="Close modal"
                className="p-1 rounded-lg text-[#6B7280] hover:text-[#111827] hover:bg-[#F3F4F6] transition-colors"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Provider Radio Selector */}
            <div className="space-y-2">
              <p className="text-xs font-semibold text-[#111827]">Provider</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setDirectProvider('gmail');
                    setAccountType('work');
                  }}
                  className={`flex items-center gap-3 p-3.5 rounded-xl border text-left transition-all ${
                    directProvider === 'gmail'
                      ? 'border-[#111827] bg-[#F8F9FB] ring-1 ring-[#111827]'
                      : 'border-[#E5E7EB] bg-white hover:border-[#D1D5DB]'
                  }`}
                >
                  <span
                    className={`h-4 w-4 rounded-full border flex items-center justify-center shrink-0 ${
                      directProvider === 'gmail' ? 'border-[#111827]' : 'border-[#9CA3AF]'
                    }`}
                  >
                    {directProvider === 'gmail' && (
                      <span className="h-2 w-2 rounded-full bg-[#111827]" />
                    )}
                  </span>
                  <ProviderIcon provider="gmail" size={20} />
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-[#111827]">Gmail</p>
                    <p className="text-[11px] text-[#6B7280]">Gmail API / OAuth</p>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setDirectProvider('outlook');
                    setAccountType('work');
                  }}
                  className={`flex items-center gap-3 p-3.5 rounded-xl border text-left transition-all ${
                    directProvider === 'outlook'
                      ? 'border-[#111827] bg-[#F8F9FB] ring-1 ring-[#111827]'
                      : 'border-[#E5E7EB] bg-white hover:border-[#D1D5DB]'
                  }`}
                >
                  <span
                    className={`h-4 w-4 rounded-full border flex items-center justify-center shrink-0 ${
                      directProvider === 'outlook' ? 'border-[#111827]' : 'border-[#9CA3AF]'
                    }`}
                  >
                    {directProvider === 'outlook' && (
                      <span className="h-2 w-2 rounded-full bg-[#111827]" />
                    )}
                  </span>
                  <ProviderIcon provider="outlook" size={20} />
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-[#111827]">Outlook Direct</p>
                    <p className="text-[11px] text-[#6B7280]">Microsoft Graph / OAuth</p>
                  </div>
                </button>
              </div>
            </div>

            {/* Provider Details Panel */}
            <div className="rounded-2xl border border-[#E5E7EB] bg-white p-4 space-y-4">
              {directProvider === 'gmail' ? (
                <>
                  <div className="flex items-center gap-2 text-xs font-semibold text-[#111827]">
                    <ProviderIcon provider="gmail" size={16} />
                    Gmail
                  </div>

                  {/* Segmented Toggle: Google Workspace vs Personal Gmail */}
                  <div className="grid grid-cols-2 rounded-xl border border-[#E5E7EB] overflow-hidden text-xs font-medium">
                    <button
                      type="button"
                      onClick={() => setAccountType('work')}
                      className={`py-2.5 px-3 text-center transition-colors ${
                        accountType === 'work'
                          ? 'bg-[#111827] text-white'
                          : 'bg-white text-[#374151] hover:bg-[#F8F9FB]'
                      }`}
                    >
                      Google Workspace (@company.com)
                    </button>
                    <button
                      type="button"
                      onClick={() => setAccountType('personal')}
                      className={`py-2.5 px-3 text-center transition-colors ${
                        accountType === 'personal'
                          ? 'bg-[#111827] text-white'
                          : 'bg-white text-[#374151] hover:bg-[#F8F9FB]'
                      }`}
                    >
                      Personal Gmail (@gmail.com)
                    </button>
                  </div>

                  {accountType === 'work' ? (
                    <div className="space-y-3.5 text-xs text-[#374151]">
                      <p className="leading-relaxed">
                        For <strong className="text-[#111827]">@company.com</strong> accounts,
                        Google blocks third-party sign-in until your Workspace admin adds our
                        OAuth client. Then each user signs in with Google like personal Gmail.
                      </p>

                      <ol className="space-y-2 list-decimal list-inside leading-relaxed">
                        <li>
                          Open{' '}
                          <a
                            href="https://admin.google.com/ac/owl/list?tab=configuredApps"
                            target="_blank"
                            rel="noreferrer"
                            className="underline font-medium text-[#111827] inline-flex items-center gap-0.5"
                          >
                            Google Admin → API controls → Configured apps
                            <ExternalLink className="h-3 w-3" />
                          </a>
                          .
                        </li>
                        <li>
                          Add a new OAuth client using the{' '}
                          <strong className="text-[#111827]">Client ID</strong> below (OAuth Web
                          application type). Choose{' '}
                          <strong className="text-[#111827]">Trusted</strong> so users can
                          authorize Gmail scopes.
                        </li>
                        <li>
                          Ask each mailbox user to click{' '}
                          <strong className="text-[#111827]">Connect</strong> here and sign in
                          with their work Google account.
                        </li>
                      </ol>

                      <div className="rounded-xl border border-[#E5E7EB] bg-[#FAFAFB] p-3 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-[#111827]">
                            OAuth 2.0 Client ID
                          </span>
                          <button
                            type="button"
                            onClick={() => handleCopy(googleClientId, 'google')}
                            className="inline-flex items-center gap-1 text-xs font-medium text-[#374151] hover:text-[#111827]"
                          >
                            {copiedField === 'google' ? (
                              <Check className="h-3.5 w-3.5 text-emerald-600" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" />
                            )}
                            {copiedField === 'google' ? 'Copied' : 'Copy'}
                          </button>
                        </div>
                        <div className="rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 font-mono text-[11px] text-[#374151] break-all">
                          {googleClientId}
                        </div>
                      </div>

                      <p className="text-[11px] text-[#6B7280]">
                        Docs:{' '}
                        <a
                          href="https://support.google.com/a/answer/7281227"
                          target="_blank"
                          rel="noreferrer"
                          className="underline text-[#111827] inline-flex items-center gap-0.5"
                        >
                          Manage third-party OAuth app access (Google Workspace)
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      </p>

                      <button
                        type="button"
                        disabled={startOAuthMutation.isPending}
                        onClick={() =>
                          startOAuthMutation.mutate({
                            providerKey: 'gmail',
                            accountKind: 'work',
                          })
                        }
                        className="w-full h-11 rounded-full bg-[#111827] hover:bg-[#1F2937] disabled:opacity-60 text-white text-xs font-semibold flex items-center justify-center gap-2 transition-colors"
                      >
                        {startOAuthMutation.isPending ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <Mail className="h-4 w-4" />
                        )}
                        Connect Google Workspace mailbox
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-4">
                      <p className="text-xs text-[#4B5563]">
                        Connects your personal <strong className="text-[#111827]">@gmail.com</strong>{' '}
                        inbox directly via OAuth.
                      </p>
                      <button
                        type="button"
                        disabled={startOAuthMutation.isPending}
                        onClick={() =>
                          startOAuthMutation.mutate({
                            providerKey: 'gmail',
                            accountKind: 'personal',
                          })
                        }
                        className="w-full h-11 rounded-full bg-[#111827] hover:bg-[#1F2937] disabled:opacity-60 text-white text-xs font-semibold flex items-center justify-center gap-2 transition-colors"
                      >
                        {startOAuthMutation.isPending ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <Mail className="h-4 w-4" />
                        )}
                        Connect Gmail (Personal)
                      </button>
                    </div>
                  )}
                </>
              ) : (
                <>
                  <div className="flex items-center gap-2 text-xs font-semibold text-[#111827]">
                    <ProviderIcon provider="outlook" size={16} />
                    Outlook Direct · Microsoft OAuth
                  </div>

                  {/* Segmented Toggle: Microsoft 365 vs Personal Outlook */}
                  <div className="grid grid-cols-2 rounded-xl border border-[#E5E7EB] overflow-hidden text-xs font-medium">
                    <button
                      type="button"
                      onClick={() => setAccountType('work')}
                      className={`py-2.5 px-3 text-center transition-colors ${
                        accountType === 'work'
                          ? 'bg-[#111827] text-white'
                          : 'bg-white text-[#374151] hover:bg-[#F8F9FB]'
                      }`}
                    >
                      Microsoft 365 / Work account
                    </button>
                    <button
                      type="button"
                      onClick={() => setAccountType('personal')}
                      className={`py-2.5 px-3 text-center transition-colors ${
                        accountType === 'personal'
                          ? 'bg-[#111827] text-white'
                          : 'bg-white text-[#374151] hover:bg-[#F8F9FB]'
                      }`}
                    >
                      Personal (@outlook.com / @hotmail.com)
                    </button>
                  </div>

                  {accountType === 'work' ? (
                    <div className="space-y-3.5 text-xs text-[#374151]">
                      <p className="leading-relaxed">
                        For <strong className="text-[#111827]">@company.com</strong> Microsoft 365
                        or Exchange Online accounts. Your IT admin may need to grant consent
                        first.
                      </p>

                      <div className="rounded-xl border border-[#E5E7EB] bg-[#FAFAFB] p-3.5 space-y-2.5">
                        <p className="text-xs font-semibold text-[#111827]">
                          If connection fails with &ldquo;Admin approval required&rdquo;
                        </p>
                        <p className="text-[11px] text-[#6B7280]">
                          Send this admin consent URL to your Microsoft 365 tenant admin:
                        </p>
                        <div className="flex items-start gap-2">
                          <div className="flex-1 rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 font-mono text-[11px] text-[#374151] break-all">
                            {msAdminConsentUrl}
                          </div>
                          <button
                            type="button"
                            onClick={() => handleCopy(msAdminConsentUrl, 'ms')}
                            className="shrink-0 inline-flex items-center gap-1 h-8 px-2.5 rounded-lg border border-[#E5E7EB] bg-white hover:bg-[#F3F4F6] text-xs font-medium text-[#111827]"
                          >
                            {copiedField === 'ms' ? (
                              <Check className="h-3.5 w-3.5 text-emerald-600" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" />
                            )}
                            {copiedField === 'ms' ? 'Copied' : 'Copy'}
                          </button>
                        </div>
                      </div>

                      <button
                        type="button"
                        disabled={startOAuthMutation.isPending}
                        onClick={() =>
                          startOAuthMutation.mutate({
                            providerKey: 'outlook',
                            accountKind: 'work',
                          })
                        }
                        className="w-full h-11 rounded-full bg-[#111827] hover:bg-[#1F2937] disabled:opacity-60 text-white text-xs font-semibold flex items-center justify-center gap-2 transition-colors"
                      >
                        {startOAuthMutation.isPending ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <Mail className="h-4 w-4" />
                        )}
                        Connect Microsoft 365 Account
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-4">
                      <p className="text-xs text-[#4B5563]">
                        Connects your personal <strong className="text-[#111827]">@outlook.com</strong>
                        , <strong className="text-[#111827]">@hotmail.com</strong>, or{' '}
                        <strong className="text-[#111827]">@live.com</strong> inbox directly via
                        Microsoft Graph OAuth.
                      </p>
                      <button
                        type="button"
                        disabled={startOAuthMutation.isPending}
                        onClick={() =>
                          startOAuthMutation.mutate({
                            providerKey: 'outlook',
                            accountKind: 'personal',
                          })
                        }
                        className="w-full h-11 rounded-full bg-[#111827] hover:bg-[#1F2937] disabled:opacity-60 text-white text-xs font-semibold flex items-center justify-center gap-2 transition-colors"
                      >
                        {startOAuthMutation.isPending ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <Mail className="h-4 w-4" />
                        )}
                        Connect Outlook (Personal)
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>

            {/* Footer Cancel */}
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setAddOpen(false)}
                className="h-9 px-5 rounded-full border border-[#E5E7EB] bg-white hover:bg-[#F8F9FB] text-xs font-medium text-[#374151] transition-colors"
              >
                Cancel
              </button>
            </div>
          </div>
        </DialogOverlay>
      )}
    </div>
  );
}
