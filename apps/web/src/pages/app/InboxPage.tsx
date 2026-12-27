import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  keepPreviousData,
  useInfiniteQuery,
  useIsMutating,
  useMutation,
  useQuery,
  useQueryClient,
  type InfiniteData,
} from '@tanstack/react-query';
import {
  INBOX_FOLDERS,
  describeInboxTerm,
  formatInboxQuery,
  parseInboxQuery,
  type InboxFolder,
} from '@neqtra/types';
import {
  Inbox,
  Mail,
  Clock,
  Hand,
  AlertTriangle,
  FileText,
  Send,
  Archive,
  Tag,
  Megaphone,
  MailWarning,
  Trash2,
  Plus,
  Search,
  SlidersHorizontal,
  Calendar,
  ChevronDown,
  History,
  Maximize2,
  Columns2,
  Keyboard,
  RefreshCw,
  MoreHorizontal,
  MessageSquare,
  StickyNote,
  CheckCheck,
  Bot,
  ArrowLeft,
  Linkedin,
  Mails,
  RotateCcw,
  Sparkles,
  X,
} from 'lucide-react';
import { api, ApiClientError } from '../../lib/api';
import { useAuthStore } from '../../store/auth';
import { useToastStore } from '../../store/toast';
import { proposalTime, type MeetingProposal } from '../../lib/bookings';
import { BookMeetingDialog } from '../../components/bookings/BookMeetingDialog';
import { SavedViews } from '../../components/inbox/SavedViews';
import { SlashSnippetsMenu } from '../../components/inbox/SlashSnippetsMenu';
import { AllowSending, LiveStatus, useMailboxes } from '../../components/inbox/LiveStatus';
import { Button } from '../../components/ui/Button';
import { DialogOverlay } from '../../components/ui/Modal';
import { ToggleSwitchGlass } from '../../components/ui/toggle-switch-glass';
import { Badge, Card, Skeleton } from '../../components/ui/Primitives';
import {
  ActivityTimeline,
  ContactAvatar,
  StatusBadge,
  TagSelector,
  UserAssignmentDropdown,
  type ActivityEventDTO,
} from '../../components/sales/SalesPrimitives';

const REPLY_GROUPS = [
  { value: 'positive', label: 'Good replies' },
  { value: 'other', label: 'Other' },
  { value: 'negative', label: 'Not interested' },
  { value: 'automated', label: 'Out of office' },
];

const UNDO_SECONDS = 5;

/** Everything needed to send, fixed when the button is pressed. */
interface OutgoingMessage {
  conversationId: string;
  text: string;
  mode: 'reply' | 'note' | 'inbound';
  idempotencyKey: string;
  approvalId?: string;
}

const PRIMARY_FOLDERS: Array<{ id: InboxFolder; label: string; icon: typeof Inbox }> = [
  { id: 'inbox', label: 'Inbox', icon: Inbox },
  { id: 'all', label: 'All mails', icon: Mails },
  { id: 'pending_approvals', label: 'Pending approvals', icon: Clock },
  { id: 'escalated', label: 'Escalated', icon: Hand },
  { id: 'failed_sends', label: 'Failed sends', icon: AlertTriangle },
  { id: 'drafts', label: 'Drafts', icon: FileText },
];

const SECONDARY_FOLDERS: Array<{ id: InboxFolder; label: string; icon: typeof Inbox }> = [
  { id: 'sent', label: 'Sent', icon: Send },
  { id: 'archived', label: 'Archive', icon: Archive },
  { id: 'promotions', label: 'Promotions', icon: Tag },
  { id: 'marketing', label: 'Marketing', icon: Megaphone },
  { id: 'spam', label: 'Spam', icon: MailWarning },
  { id: 'trash', label: 'Trash', icon: Trash2 },
];

type MailFolder = 'INBOX' | 'PROMOTIONS' | 'MARKETING' | 'SPAM' | 'TRASH';

const MAIL_FOLDER_LABELS: Record<MailFolder, string> = {
  INBOX: 'Inbox',
  PROMOTIONS: 'Promotions',
  MARKETING: 'Marketing',
  SPAM: 'Spam',
  TRASH: 'Trash',
};

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ');
}

/** Splits an email reply into the fresh message and any quoted thread history. */
function splitQuotedReply(raw: string): { main: string; quoted: string | null } {
  const text = decodeHtmlEntities(raw).trim();
  const lines = text.split('\n');
  const idx = lines.findIndex(
    (line, i) =>
      i > 0 &&
      (/^>\s?/.test(line.trim()) ||
        /^On .+wrote:\s*$/i.test(line.trim()) ||
        /^-{3,}\s*Original Message\s*-{3,}$/i.test(line.trim()))
  );
  if (idx === -1) return { main: text, quoted: null };
  const main = lines.slice(0, idx).join('\n').trim();
  const quoted = lines.slice(idx).join('\n').trim();
  if (!main) return { main: text, quoted: null };
  return { main, quoted };
}

const PAGE_SIZE = 30;

interface AutoReplyStatus {
  mode: 'OFF' | 'DRAFT' | 'SEND';
  mailbox: string | null;
  mailboxMaySend: boolean;
  agent: string | null;
  agentMaySend: boolean;
  aiReady: boolean;
}

/** Permanent deletion waiting for confirmation: specific conversations, or a whole folder. */
type PendingDelete = { ids: string[] } | { all: 'TRASH' | 'SPAM' };

const plural = (n: number) => `${n} conversation${n === 1 ? '' : 's'}`;

interface FolderRule {
  id: string;
  matchType: 'SENDER' | 'DOMAIN';
  value: string;
  folder: MailFolder;
}

const LIFECYCLE_STATUSES = [
  'OPEN',
  'PENDING',
  'WAITING_FOR_CUSTOMER',
  'WAITING_FOR_TEAM',
  'RESOLVED',
  'ARCHIVED',
];

interface ConversationListItem {
  id: string;
  channel: string;
  subject: string | null;
  status: string;
  priority: string;
  unreadCount: number;
  lastMessageAt: string | null;
  folder: MailFolder;
  contact: {
    id: string;
    firstName: string;
    lastName: string | null;
    email: string | null;
    company: string | null;
  };
  assignedTo: { id: string; fullName: string; email: string } | null;
  latestMessage: { bodyText: string; sentAt: string; direction: string } | null;
  lead: { id: string; status: string; score: number } | null;
}

interface ConversationDetail {
  id: string;
  channel: string;
  subject: string | null;
  status: string;
  priority: string;
  unreadCount: number;
  tags: string[];
  folder: MailFolder;
  folderReason: string | null;
  assignedToId: string | null;
  contact: {
    id: string;
    firstName: string;
    lastName: string | null;
    linkedinUrl: string | null;
    email: string | null;
    phone: string | null;
    company: string | null;
    jobTitle: string | null;
    leads: Array<{ id: string; status: string; score: number; stage?: { name: string } | null }>;
  };
  messages: Array<{
    id: string;
    direction: string;
    senderType: string;
    bodyText: string;
    deliveryStatus: string;
    sentAt: string;
    senderUser?: { fullName: string } | null;
    metadata?: { error?: string } | null;
  }>;
  internalNotes: Array<{
    id: string;
    content: string;
    createdAt: string;
    author: { fullName: string };
  }>;
  activityEvents: ActivityEventDTO[];
  channelConnection: { connected: boolean; message: string; provider?: string };
  aiPreview: { enabled: boolean; stage: string; message: string };
}

export function InboxPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { activeOrgId, activeWorkspaceId } = useAuthStore();
  const pushToast = useToastStore((s) => s.push);
  const searchRef = useRef<HTMLInputElement>(null);

  const [searchParams, setSearchParams] = useSearchParams();
  const [folder, setFolder] = useState<InboxFolder>(() => {
    const wanted = searchParams.get('folder') as InboxFolder | null;
    return wanted && INBOX_FOLDERS.includes(wanted) ? wanted : 'inbox';
  });
  const [replyFilter, setReplyFilter] = useState<'all' | 'needs_reply' | 'waiting_on_lead'>('all');
  const [timeFilter, setTimeFilter] = useState<'any' | '1' | '7' | '30'>('any');
  const [channelFilter, setChannelFilter] = useState<'' | 'email' | 'linkedin' | 'whatsapp'>('');
  const [layoutMode, setLayoutMode] = useState<'split' | 'focus'>('split');
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [checkedIds, setCheckedIds] = useState<Set<string>>(new Set());
  const [pendingDelete, setPendingDelete] = useState<PendingDelete | null>(null);
  const [autoReplyOpen, setAutoReplyOpen] = useState(false);
  const [moveRule, setMoveRule] = useState<'' | 'sender' | 'domain'>('');
  const [showFiltersBar, setShowFiltersBar] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);

  // Custom labels (persisted per workspace in localStorage)
  const labelsKey = `neqtra_inbox_labels_${activeWorkspaceId || activeOrgId || 'default'}`;
  const [labels, setLabels] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(labelsKey);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  });
  const [activeLabel, setActiveLabel] = useState<string | null>(null);
  const [addingLabel, setAddingLabel] = useState(false);
  const [newLabelName, setNewLabelName] = useState('');

  // Selected conversation & composer
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [composerMode, setComposerMode] = useState<'reply' | 'note' | 'inbound'>('reply');
  const [draftText, setDraftText] = useState('');
  const [snippetsOpen, setSnippetsOpen] = useState(false);
  const composerRef = useRef<HTMLTextAreaElement>(null);

  // New conversation modal
  const [newConvOpen, setNewConvOpen] = useState(false);
  const [newConvContactId, setNewConvContactId] = useState('');
  const [newConvChannel, setNewConvChannel] = useState<'email' | 'linkedin' | 'whatsapp' | 'webhook'>('email');
  const [newConvSubject, setNewConvSubject] = useState('');
  const [newConvBody, setNewConvBody] = useState('');

  // Press "/" to focus search
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.key === '/' &&
        document.activeElement?.tagName !== 'INPUT' &&
        document.activeElement?.tagName !== 'TEXTAREA'
      ) {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search.trim()), 250);
    return () => clearTimeout(timer);
  }, [search]);

  const searchTerms = useMemo(() => parseInboxQuery(debouncedSearch), [debouncedSearch]);

  const listQuery = useInfiniteQuery({
    queryKey: [
      'conversations',
      activeOrgId,
      activeWorkspaceId,
      'list',
      folder,
      activeLabel,
      debouncedSearch,
      channelFilter,
      replyFilter,
      timeFilter,
    ],
    queryFn: ({ pageParam }) => {
      // A label spans every folder, so it replaces the folder rather than narrowing it
      const params = new URLSearchParams({
        folder: activeLabel ? 'all' : folder,
        page: String(pageParam),
        limit: String(PAGE_SIZE),
      });
      if (activeLabel) params.set('label', activeLabel);
      if (debouncedSearch) params.set('search', debouncedSearch);
      if (channelFilter) params.set('channel', channelFilter);
      if (replyFilter !== 'all') {
        params.set('reply', replyFilter === 'needs_reply' ? 'needed' : 'waiting');
      }
      if (timeFilter !== 'any') params.set('within', timeFilter);
      return api.get<ConversationListItem[]>(`/conversations?${params.toString()}`);
    },
    initialPageParam: 1,
    getNextPageParam: (lastPage, pages) =>
      lastPage.length === PAGE_SIZE ? pages.length + 1 : undefined,
    placeholderData: keepPreviousData,
    enabled: Boolean(activeOrgId),
  });

  // New mail can shift page boundaries between fetches, so drop repeats
  const conversations = useMemo(
    () => [
      ...new Map((listQuery.data?.pages.flat() ?? []).map((c) => [c.id, c] as const)).values(),
    ],
    [listQuery.data]
  );

  const foldersQuery = useQuery({
    queryKey: ['conversations', activeOrgId, activeWorkspaceId, 'folders'],
    queryFn: () =>
      api.get<{
        counts: Partial<Record<InboxFolder, number>>;
        labels: Array<{ name: string; count: number }>;
      }>('/conversations/folders'),
    enabled: Boolean(activeOrgId),
  });
  const folderCounts = foldersQuery.data?.counts ?? {};
  const serverLabels = foldersQuery.data?.labels ?? [];
  const allLabels = [
    ...serverLabels,
    ...labels
      .filter((l) => !serverLabels.some((s) => s.name === l))
      .map((name) => ({ name, count: 0 })),
  ];

  const rulesQuery = useQuery({
    queryKey: ['conversations', activeOrgId, activeWorkspaceId, 'folder-rules'],
    queryFn: () => api.get<FolderRule[]>('/conversations/folder-rules'),
    enabled: Boolean(activeOrgId) && showFiltersBar,
  });

  const openFolder = (id: InboxFolder) => {
    setFolder(id);
    setActiveLabel(null);
  };

  const hasFilters =
    Boolean(search) || Boolean(channelFilter) || replyFilter !== 'all' || timeFilter !== 'any';

  const resetFilters = () => {
    setSearch('');
    setDebouncedSearch('');
    setChannelFilter('');
    setReplyFilter('all');
    setTimeFilter('any');
  };

  const openFolderLabel = activeLabel
    ? `label “${activeLabel}”`
    : ([...PRIMARY_FOLDERS, ...SECONDARY_FOLDERS].find((f) => f.id === folder)?.label ??
      'all folders');

  // An opened thread stays open even if reading it removes it from the list (e.g. is:unread)
  const activeConversationId = selectedId ?? conversations[0]?.id ?? null;
  // A phone needs its whole screen for the opened thread
  const hiddenWhileReading = selectedId ? 'max-lg:hidden' : '';

  useEffect(
    () => {
      setSelectedId(null);
      setCheckedIds(new Set());
    },
    [folder, activeLabel, debouncedSearch, channelFilter, replyFilter, timeFilter]
  );

  // "Always" must be chosen afresh for each conversation
  useEffect(() => setMoveRule(''), [activeConversationId]);

  // A live update can arrive before the delete response; don't refetch what was just deleted
  const isDeleting = useIsMutating({ mutationKey: ['delete-forever'] }) > 0;
  const detailQuery = useQuery({
    queryKey: ['conversation', activeConversationId],
    queryFn: () => api.get<ConversationDetail>(`/conversations/${activeConversationId}`),
    enabled: Boolean(activeConversationId) && !isDeleting,
  });

  const teamQuery = useQuery({
    queryKey: ['team', activeOrgId],
    queryFn: () =>
      api.get<{ members: Array<{ user: { id: string; fullName: string; email: string } }> }>('/team'),
    enabled: Boolean(activeOrgId),
  });

  const [stalledOpen, setStalledOpen] = useState(false);
  const [bumpingId, setBumpingId] = useState<string | null>(null);
  const [slaOpen, setSlaOpen] = useState(false);
  const [escalatingId, setEscalatingId] = useState<string | null>(null);

  const slaQuery = useQuery({
    queryKey: ['conversations-sla-alerts', activeOrgId, activeWorkspaceId],
    queryFn: () =>
      api.get<{
        slaMinutes: number;
        criticalCount: number;
        breachedCount: number;
        warningCount: number;
        totalAlerts: number;
        items: Array<{
          conversationId: string;
          subject: string | null;
          channel: string;
          priority: string;
          intent: string | null;
          leadScore: number | null;
          waitingMinutes: number;
          severity: 'CRITICAL' | 'BREACHED' | 'WARNING';
          snippet: string;
          contact: {
            id: string;
            firstName: string;
            lastName: string | null;
            email: string | null;
            company: string | null;
          };
        }>;
      }>('/conversations/sla-alerts?minutes=15'),
    enabled: Boolean(activeOrgId && activeWorkspaceId),
    refetchInterval: 60_000,
    staleTime: 30_000,
  });
  const slaItems = slaQuery.data?.items ?? [];
  const slaUrgentCount = (slaQuery.data?.criticalCount ?? 0) + (slaQuery.data?.breachedCount ?? 0);

  const slaEscalateMutation = useMutation({
    mutationFn: (conversationId: string) => {
      setEscalatingId(conversationId);
      return api.post(`/conversations/${conversationId}/sla-escalate`, {});
    },
    onSuccess: () => {
      setEscalatingId(null);
      pushToast({ title: 'Lead escalated to URGENT and team notified', variant: 'success' });
      queryClient.invalidateQueries({ queryKey: ['conversations-sla-alerts'] });
      queryClient.invalidateQueries({ queryKey: ['conversations'] });
    },
    onError: (err) => {
      setEscalatingId(null);
      pushToast({
        title: 'Escalation failed',
        description: err instanceof Error ? err.message : 'Unable to escalate thread',
        variant: 'error',
      });
    },
  });
  const stalledQuery = useQuery({
    queryKey: ['conversations-stalled', activeOrgId, activeWorkspaceId],
    queryFn: () =>
      api.get<{
        daysThreshold: number;
        count: number;
        items: Array<{
          id: string;
          subject: string | null;
          channel: string;
          daysSinceOutbound: number;
          lastOutboundSnippet: string;
          contact: {
            id: string;
            firstName: string;
            lastName: string | null;
            email: string | null;
            company: string | null;
          };
        }>;
      }>('/conversations/stalled?days=3'),
    enabled: Boolean(activeOrgId && activeWorkspaceId),
    staleTime: 60_000,
  });
  const stalledItems = stalledQuery.data?.items ?? [];

  const smartBumpMutation = useMutation({
    mutationFn: (conversationId: string) => {
      setBumpingId(conversationId);
      return api.post<{ conversationId: string; approvalId: string; draft: string }>(
        `/conversations/${conversationId}/smart-bump`,
        {}
      );
    },
    onSuccess: (res) => {
      setBumpingId(null);
      pushToast({ title: 'Smart Bump draft queued in Pending Approvals', variant: 'success' });
      queryClient.invalidateQueries({ queryKey: ['conversations-stalled'] });
      queryClient.invalidateQueries({ queryKey: ['conversations'] });
      queryClient.invalidateQueries({ queryKey: ['inbox-folders'] });
      queryClient.invalidateQueries({ queryKey: ['conversation', res.conversationId] });
    },
    onError: (err) => {
      setBumpingId(null);
      pushToast({
        title: 'Smart Bump failed',
        description: err instanceof Error ? err.message : 'Failed to generate Smart Bump',
        variant: 'error',
      });
    },
  });

  const contactsQuery = useQuery({
    queryKey: ['contacts', activeOrgId, activeWorkspaceId, 'inbox-modal'],
    queryFn: () =>
      api.get<Array<{ id: string; firstName: string; lastName: string | null; email: string }>>(
        '/contacts?limit=100'
      ),
    enabled: newConvOpen,
  });

  // An AI draft that says "you're booked" has to make that booking when it is sent
  const [aiBooking, setAiBooking] = useState<{
    conversationId: string;
    approvalId: string;
    meeting: MeetingProposal;
  } | null>(null);
  const draftBooking = aiBooking?.conversationId === activeConversationId ? aiBooking : null;
  useEffect(() => {
    // That text belongs to one customer and one booking, so it doesn't follow to the next thread
    if (aiBooking && aiBooking.conversationId !== activeConversationId) {
      setDraftText('');
      setAiBooking(null);
    }
  }, [aiBooking, activeConversationId]);

  const sendMessageMutation = useMutation({
    mutationFn: async (out: OutgoingMessage): Promise<{ unconfirmed?: boolean }> => {
      if (out.approvalId) {
        const res = await api.post<{
          delivered: boolean;
          deliveryNote?: string;
          outcomeUnknown?: boolean;
        }>(`/ai/approvals/${out.approvalId}/approve`, { editedReply: out.text });
        if (res.delivered || res.outcomeUnknown) return { unconfirmed: res.outcomeUnknown };
        throw new ApiClientError(
          502,
          'SEND_FAILED',
          `The meeting is booked, but the reply was not sent. ${res.deliveryNote ?? ''}`
        );
      }
      if (out.mode === 'note') {
        await api.post(`/conversations/${out.conversationId}/notes`, { content: out.text });
        return {};
      }
      const message = await api.post<{ deliveryStatus: string }>(
        `/conversations/${out.conversationId}/messages`,
        {
          bodyText: out.text,
          direction: out.mode === 'inbound' ? 'INBOUND' : 'OUTBOUND',
          idempotencyKey: out.idempotencyKey,
        }
      );
      return { unconfirmed: !['SENT', 'DELIVERED'].includes(message.deliveryStatus) };
    },
    onSuccess: ({ unconfirmed }, out) => {
      setDraftText((text) => (text === out.text ? '' : text));
      setAiBooking((b) => (b?.approvalId === out.approvalId ? null : b));
      queryClient.invalidateQueries({ queryKey: ['meetings'] });
      queryClient.invalidateQueries({ queryKey: ['conversation', out.conversationId] });
      queryClient.invalidateQueries({ queryKey: ['conversations'] });
      if (unconfirmed) {
        pushToast({
          title: 'Delivery not confirmed',
          description: 'Check your Sent mail before sending it again.',
          variant: 'warning',
        });
        return;
      }
      pushToast({
        title:
          out.mode === 'note'
            ? 'Internal note added'
            : out.mode === 'inbound'
              ? 'Inbound message recorded'
              : out.approvalId
                ? 'Meeting booked and reply sent'
                : 'Message sent',
        variant: 'success',
      });
    },
    onError: (err, out) => {
      // A failed send is still recorded, so show it in the thread
      queryClient.invalidateQueries({ queryKey: ['conversation', out.conversationId] });
      queryClient.invalidateQueries({ queryKey: ['conversations'] });
      pushToast({
        title:
          err instanceof ApiClientError && err.code === 'CHANNEL_CONNECTION_REQUIRED'
            ? 'Channel connection required'
            : 'Action failed',
        description: err instanceof ApiClientError ? err.message : 'Unable to send message',
        variant: 'warning',
      });
    },
  });

  // The same text in the same thread keeps its key, so pressing Send twice can't send two emails
  const idempotencyKey = useMemo(
    () => crypto.randomUUID(),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [activeConversationId, draftText]
  );
  const sendOut = sendMessageMutation.mutate;
  const [outgoing, setOutgoing] = useState<OutgoingMessage | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(UNDO_SECONDS);
  const outgoingRef = useRef<OutgoingMessage | null>(null);
  const holdMessage = (message: OutgoingMessage | null) => {
    outgoingRef.current = message;
    setOutgoing(message);
    setSecondsLeft(UNDO_SECONDS);
  };
  const sendHeld = useCallback(() => {
    const message = outgoingRef.current;
    if (!message) return;
    outgoingRef.current = null;
    setOutgoing(null);
    sendOut(message);
  }, [sendOut]);
  const handleSend = () => {
    const text = draftText;
    if (!activeConversationId || !text.trim()) return;
    const message: OutgoingMessage = {
      conversationId: activeConversationId,
      text,
      mode: composerMode,
      idempotencyKey,
      approvalId: composerMode === 'reply' ? draftBooking?.approvalId : undefined,
    };
    if (composerMode === 'reply') holdMessage(message);
    else sendOut(message);
  };

  useEffect(() => {
    if (!outgoing) return;
    const tick = setInterval(() => setSecondsLeft((n) => Math.max(0, n - 1)), 1000);
    const done = setTimeout(sendHeld, UNDO_SECONDS * 1000);
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => {
      clearInterval(tick);
      clearTimeout(done);
      window.removeEventListener('beforeunload', warn);
    };
  }, [outgoing, sendHeld]);
  // Opening another conversation or page means "done here", so the reply goes out straight away
  useEffect(() => {
    const held = outgoingRef.current;
    if (!held || held.conversationId === activeConversationId) return;
    setDraftText((text) => (text === held.text ? '' : text));
    sendHeld();
  }, [activeConversationId, sendHeld]);
  useEffect(() => sendHeld, [sendHeld]);

  const updateConvMutation = useMutation({
    mutationFn: (payload: Record<string, unknown>) =>
      api.patch(`/conversations/${activeConversationId}`, payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['conversation', activeConversationId] });
      queryClient.invalidateQueries({ queryKey: ['conversations'] });
    },
  });

  const markReadMutation = useMutation({
    mutationFn: (id: string) => api.patch(`/conversations/${id}`, { unreadCount: 0 }),
    meta: { quiet: true },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['conversations'] }),
  });

  const openConversation = (c: ConversationListItem) => {
    setSelectedId(c.id);
    if (c.unreadCount > 0) markReadMutation.mutate(c.id);
  };

  // Links like /app/inbox?conversation=<id> open that thread. Runs after the reset effect above.
  const linkedId = searchParams.get('conversation');
  const { mutate: markRead } = markReadMutation;
  useEffect(() => {
    if (!linkedId) return;
    setSelectedId(linkedId);
    markRead(linkedId);
    setSearchParams({}, { replace: true });
  }, [linkedId, markRead, setSearchParams]);

  const afterRemoval = (ids?: string[]) => {
    setCheckedIds(new Set());
    if (!ids || (activeConversationId && ids.includes(activeConversationId))) setSelectedId(null);
    // Drop the rows at once, so the page never asks for a conversation that is gone
    queryClient.setQueriesData<InfiniteData<ConversationListItem[]>>(
      { queryKey: ['conversations', activeOrgId, activeWorkspaceId, 'list'] },
      (data) =>
        data && {
          ...data,
          pages: data.pages.map((page) => (ids ? page.filter((c) => !ids.includes(c.id)) : [])),
        }
    );
    queryClient.invalidateQueries({ queryKey: ['conversations'] });
  };
  const removalFailed = (err: unknown) =>
    pushToast({
      title: 'Could not update conversations',
      description: err instanceof ApiClientError ? err.message : 'Request failed',
      variant: 'error',
    });

  const { data: mailboxes } = useMailboxes();
  const [booking, setBooking] = useState(false);
  const bulkMutation = useMutation({
    mutationFn: (input: { ids: string[]; action: 'trash' | 'restore' }) =>
      api.post<{ count: number }>('/conversations/bulk', input),
    onSuccess: ({ count }, { ids, action }) => {
      afterRemoval(ids);
      pushToast({
        title:
          action === 'trash'
            ? `${plural(count)} moved to Trash`
            : `${plural(count)} restored to Inbox`,
        variant: 'success',
      });
    },
    onError: removalFailed,
  });

  const deleteForeverMutation = useMutation({
    mutationKey: ['delete-forever'],
    mutationFn: (input: PendingDelete) =>
      api.post<{ count: number }>('/conversations/delete-forever', input),
    onSuccess: ({ count }, input) => {
      setPendingDelete(null);
      afterRemoval('ids' in input ? input.ids : undefined);
      pushToast({ title: `${plural(count)} deleted forever`, variant: 'success' });
    },
    onError: (err) => {
      setPendingDelete(null);
      removalFailed(err);
    },
  });

  const autoReplyQuery = useQuery({
    queryKey: ['auto-reply', activeOrgId, activeWorkspaceId],
    queryFn: () => api.get<AutoReplyStatus>('/conversations/auto-reply'),
    enabled: Boolean(activeOrgId),
  });
  const autoReply = autoReplyQuery.data;

  const autoReplyMutation = useMutation({
    mutationFn: (mode: AutoReplyStatus['mode']) =>
      api.put<AutoReplyStatus>('/conversations/auto-reply', { mode }),
    onSuccess: (status) => {
      queryClient.setQueryData(['auto-reply', activeOrgId, activeWorkspaceId], status);
      setAutoReplyOpen(false);
      pushToast({
        title:
          status.mode === 'OFF'
            ? 'Auto-reply is off'
            : status.mode === 'SEND'
              ? 'Auto-reply is on: replies send automatically'
              : 'Auto-reply is on: replies wait for your approval',
        variant: 'success',
      });
    },
    onError: (err) =>
      pushToast({
        title: 'Could not change auto-reply',
        description: err instanceof ApiClientError ? err.message : 'Request failed',
        variant: 'error',
      }),
  });

  const moveMutation = useMutation({
    mutationFn: (input: { id: string; folder: MailFolder; always?: 'sender' | 'domain' }) =>
      api.post<{ alsoMoved: number }>(`/conversations/${input.id}/move`, {
        folder: input.folder,
        always: input.always,
      }),
    onSuccess: (res, input) => {
      setMoveRule('');
      setSelectedId(null);
      queryClient.invalidateQueries({ queryKey: ['conversation', input.id] });
      queryClient.invalidateQueries({ queryKey: ['conversations'] });
      pushToast({
        title: `Moved to ${MAIL_FOLDER_LABELS[input.folder]}`,
        description: input.always
          ? `Future emails from this ${input.always} will go there too.${
              res.alsoMoved ? ` ${res.alsoMoved} more moved now.` : ''
            }`
          : undefined,
        variant: 'success',
      });
    },
    onError: (err) => {
      pushToast({
        title: 'Could not move conversation',
        description: err instanceof ApiClientError ? err.message : 'Request failed',
        variant: 'error',
      });
    },
  });

  const deleteRuleMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/conversations/folder-rules/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['conversations'] });
      pushToast({ title: 'Folder rule removed', variant: 'success' });
    },
    onError: () => pushToast({ title: 'Could not remove rule', variant: 'error' }),
  });

  const assignMutation = useMutation({
    mutationFn: (assignedToId: string | null) =>
      api.post(`/conversations/${activeConversationId}/assign`, { assignedToId }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['conversation', activeConversationId] });
      queryClient.invalidateQueries({ queryKey: ['conversations'] });
      pushToast({ title: 'Conversation assignment updated', variant: 'success' });
    },
  });

  const createConvMutation = useMutation({
    mutationFn: () =>
      api.post<{ id: string }>('/conversations', {
        contactId: newConvContactId,
        channel: newConvChannel,
        subject: newConvSubject || undefined,
        initialMessage: newConvBody.trim()
          ? { bodyText: newConvBody.trim(), direction: 'INBOUND' }
          : undefined,
      }),
    onSuccess: (created) => {
      setNewConvOpen(false);
      setNewConvSubject('');
      setNewConvBody('');
      setSelectedId(created.id);
      queryClient.invalidateQueries({ queryKey: ['conversations'] });
      pushToast({ title: 'Conversation created', variant: 'success' });
    },
    onError: (err) => {
      pushToast({
        title: 'Could not create conversation',
        description: err instanceof ApiClientError ? err.message : 'Request failed',
        variant: 'error',
      });
    },
  });

  const generateAiReplyMutation = useMutation({
    mutationFn: () =>
      api.post<{
        draft: { draftText: string };
        autonomousOutcome: string;
        approvalRequest: { id: string; proposedMeeting: MeetingProposal | null } | null;
      }>('/ai/replies/generate', { conversationId: activeConversationId }),
    onSuccess: (res) => {
      const sent = res.autonomousOutcome === 'SENT_AUTONOMOUSLY';
      if (!sent) {
        setDraftText(res.draft.draftText);
        const { approvalRequest } = res;
        setAiBooking(
          approvalRequest?.proposedMeeting && activeConversationId
            ? {
                conversationId: activeConversationId,
                approvalId: approvalRequest.id,
                meeting: approvalRequest.proposedMeeting,
              }
            : null
        );
        setComposerMode('reply');
      }
      queryClient.invalidateQueries({ queryKey: ['conversation', activeConversationId] });
      queryClient.invalidateQueries({ queryKey: ['conversations'] });
      pushToast({
        title: sent ? 'AI reply sent' : 'AI draft ready. Check it, then send',
        variant: 'success',
      });
    },
    onError: (err) => {
      pushToast({
        title: 'AI reply generation failed',
        description:
          err instanceof ApiClientError
            ? err.message
            : 'Configure an AI provider in AI Agents first',
        variant: 'warning',
      });
    },
  });

  const handleSaveNewLabel = () => {
    const clean = newLabelName.trim();
    if (!clean) return;
    if (!labels.includes(clean)) {
      const updated = [...labels, clean];
      setLabels(updated);
      try {
        localStorage.setItem(labelsKey, JSON.stringify(updated));
      } catch {
        // ignore storage errors
      }
    }
    setNewLabelName('');
    setAddingLabel(false);
  };

  const detail = detailQuery.data;
  const teamMembers = teamQuery.data?.members ?? [];

  // Power-user keyboard triage (j/k navigate, r reply, g AI draft, e archive, ? help, Esc close)
  useEffect(() => {
    const onTriageKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const tag = (document.activeElement as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
        if (e.key === 'Escape') {
          setSnippetsOpen(false);
          (document.activeElement as HTMLElement)?.blur();
        }
        return;
      }
      if (e.key === 'Escape') {
        setShortcutsOpen(false);
        setSnippetsOpen(false);
        setAutoReplyOpen(false);
        setNewConvOpen(false);
        return;
      }
      if (e.key === '?') {
        e.preventDefault();
        setShortcutsOpen((v) => !v);
        return;
      }
      if ((e.key === 'j' || e.key === 'k') && conversations.length > 0) {
        e.preventDefault();
        const idx = conversations.findIndex((c) => c.id === activeConversationId);
        const nextIdx =
          e.key === 'j'
            ? idx < 0
              ? 0
              : Math.min(conversations.length - 1, idx + 1)
            : idx <= 0
              ? 0
              : idx - 1;
        const target = conversations[nextIdx];
        if (target) openConversation(target);
        return;
      }
      if (e.key === 'r' && detail) {
        e.preventDefault();
        setComposerMode('reply');
        composerRef.current?.focus();
        return;
      }
      if (e.key === 'g' && detail && !generateAiReplyMutation.isPending) {
        e.preventDefault();
        generateAiReplyMutation.mutate();
        return;
      }
      if (e.key === 'e' && detail && !updateConvMutation.isPending) {
        e.preventDefault();
        updateConvMutation.mutate({
          status: detail.status === 'ARCHIVED' ? 'OPEN' : 'ARCHIVED',
        });
      }
    };
    window.addEventListener('keydown', onTriageKey);
    return () => window.removeEventListener('keydown', onTriageKey);
  }, [
    conversations,
    activeConversationId,
    detail,
    openConversation,
    generateAiReplyMutation,
    updateConvMutation,
  ]);

  return (
    <div className="h-full flex bg-transparent overflow-hidden">
      <h1 className="sr-only">Inbox</h1>
      {/* ==================== LEFT INBOX FOLDER RAIL ==================== */}
      <aside className="hidden md:flex flex-col w-[212px] shrink-0 border-r border-[var(--cb-line,rgba(20,32,42,0.09))] bg-surface/55 backdrop-blur-md">
        {/* Primary Folders */}
        <div className="p-2.5 space-y-0.5">
          {PRIMARY_FOLDERS.map((item) => {
            const Icon = item.icon;
            const active = folder === item.id && !activeLabel;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => openFolder(item.id)}
                className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-full text-[13px] transition-all ${
                  active
                    ? 'bg-[var(--cb-pill,#14202a)] text-[var(--cb-on-pill,#f3f7f8)] font-semibold shadow-sm'
                    : 'text-[var(--cb-muted,#4c5a65)] font-medium hover:bg-surface/70 hover:text-[var(--cb-text,#14202a)]'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span className="truncate">{item.label}</span>
                {Boolean(folderCounts[item.id]) && (
                  <span
                    className={`ml-auto text-[11px] font-semibold tabular-nums ${
                      active ? 'opacity-80' : 'text-[var(--cb-faint,#64748b)]'
                    }`}
                  >
                    {folderCounts[item.id]}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Labels Section */}
        <div className="px-3.5 pt-4 pb-3 flex-1 overflow-y-auto">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[11px] font-semibold text-[var(--cb-muted,#4c5a65)]">Labels</span>
            <button
              type="button"
              onClick={() => setAddingLabel((v) => !v)}
              aria-label="Add label"
              className="text-[var(--cb-faint,#64748b)] hover:text-[var(--cb-text,#14202a)] p-0.5 rounded-full transition-colors"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </div>

          {addingLabel && (
            <div className="flex items-center gap-1 mb-2">
              <input
                type="text"
                autoFocus
                value={newLabelName}
                onChange={(e) => setNewLabelName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleSaveNewLabel();
                  if (e.key === 'Escape') setAddingLabel(false);
                }}
                placeholder="Label name"
                className="flex-1 min-w-0 h-7 rounded-full border border-[var(--cb-line-2,rgba(20,32,42,0.14))] bg-surface/85 px-2.5 text-xs text-[var(--cb-text,#14202a)] focus:outline-none"
              />
              <button
                type="button"
                onClick={handleSaveNewLabel}
                className="h-7 px-2.5 rounded-full bg-[var(--cb-pill,#14202a)] text-[var(--cb-on-pill,#f3f7f8)] text-[11px] font-semibold"
              >
                Add
              </button>
            </div>
          )}

          {allLabels.length > 0 && (
            <div className="space-y-0.5 mb-2">
              {allLabels.map(({ name: lbl, count }) => (
                <button
                  key={lbl}
                  type="button"
                  onClick={() => setActiveLabel(activeLabel === lbl ? null : lbl)}
                  className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-full text-xs transition-colors ${
                    activeLabel === lbl
                      ? 'bg-[var(--cb-primary-soft,#d6e8f5)] text-[var(--cb-primary-ink,#1d5578)] font-semibold'
                      : 'text-[var(--cb-muted,#4c5a65)] hover:bg-surface/70 hover:text-[var(--cb-text,#14202a)]'
                  }`}
                >
                  <Tag className="h-3.5 w-3.5 opacity-70" />
                  <span className="truncate">{lbl}</span>
                  {count > 0 && (
                    <span className="ml-auto text-[11px] opacity-70 tabular-nums">{count}</span>
                  )}
                </button>
              ))}
            </div>
          )}

          <button
            type="button"
            onClick={() => setAddingLabel(true)}
            className="flex items-center gap-2 px-1 py-1.5 text-xs text-[var(--cb-faint,#64748b)] hover:text-[var(--cb-text,#14202a)] transition-colors"
          >
            <span className="h-4 w-4 rounded-full border border-dashed border-[var(--cb-line-2,rgba(20,32,42,0.22))] flex items-center justify-center">
              <Plus className="h-2.5 w-2.5" />
            </span>
            New label
          </button>
        </div>

        {/* Secondary Bottom Folders */}
        <div className="border-t border-[var(--cb-line,rgba(20,32,42,0.09))] p-2.5 space-y-0.5">
          {SECONDARY_FOLDERS.map((item) => {
            const Icon = item.icon;
            const active = folder === item.id && !activeLabel;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => openFolder(item.id)}
                className={`w-full flex items-center gap-2.5 px-3 py-1.5 rounded-full text-[13px] transition-colors ${
                  active
                    ? 'bg-[var(--cb-pill,#14202a)] text-[var(--cb-on-pill,#f3f7f8)] font-semibold'
                    : 'text-[var(--cb-muted,#4c5a65)] font-medium hover:bg-surface/70 hover:text-[var(--cb-text,#14202a)]'
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{item.label}</span>
                {Boolean(folderCounts[item.id]) && (
                  <span className="ml-auto text-[11px] font-semibold opacity-75 tabular-nums">
                    {folderCounts[item.id]}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </aside>

      {/* ==================== RIGHT MAIN INBOX AREA ==================== */}
      <div className="flex-1 flex flex-col min-w-0 bg-surface/40 backdrop-blur-sm">
        {/* Top Action Toolbar — clean 2-row alignment on desktop, 3-row stack on mobile */}
        <div
          className={`px-3.5 sm:px-4 py-2.5 border-b border-[var(--cb-line,rgba(20,32,42,0.09))] space-y-2 bg-surface/70 backdrop-blur-md ${hiddenWhileReading}`}
        >
          {/* Row 1: Search & Live status on left | Auto-reply, Focus/Split & Icons on right */}
          <div className="flex flex-col xl:flex-row xl:items-center xl:justify-between gap-2">
            {/* Compact top sub-row on mobile & tablet (< xl): Folder + Live + Quick controls */}
            <div className="flex items-center justify-between gap-2 w-full xl:hidden">
              <div className="flex items-center gap-1.5 min-w-0">
                <select
                  aria-label="Folder"
                  value={folder}
                  onChange={(e) => openFolder(e.target.value as InboxFolder)}
                  className="md:hidden min-w-0 h-8 rounded-full border border-[var(--cb-line-2,rgba(20,32,42,0.14))] bg-surface/85 px-3 text-xs font-semibold text-[var(--cb-text,#14202a)] max-w-[140px] truncate"
                >
                  {[...PRIMARY_FOLDERS, ...SECONDARY_FOLDERS].map(({ id, label }) => (
                    <option key={id} value={id}>
                      {label}
                      {folderCounts[id] ? ` (${folderCounts[id]})` : ''}
                    </option>
                  ))}
                </select>
                <LiveStatus />
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  role="switch"
                  aria-label="Auto-reply"
                  aria-checked={Boolean(autoReply && autoReply.mode !== 'OFF')}
                  disabled={!autoReply || autoReplyMutation.isPending}
                  onClick={() =>
                    autoReply?.mode === 'OFF' ? setAutoReplyOpen(true) : autoReplyMutation.mutate('OFF')
                  }
                  className="inline-flex items-center gap-1.5 h-8 px-3 rounded-full border border-[var(--cb-line-2,rgba(20,32,42,0.14))] bg-surface/85 text-xs font-medium text-[var(--cb-text,#14202a)] disabled:opacity-60 whitespace-nowrap"
                >
                  <Bot className="h-3.5 w-3.5 text-emerald-600" />
                  <span className="hidden sm:inline">Auto-reply</span>
                  <ToggleSwitchGlass
                    isActive={Boolean(autoReply && autoReply.mode !== 'OFF')}
                    decorative
                    size="xs"
                  />
                </button>
                <button
                  type="button"
                  onClick={() => listQuery.refetch()}
                  title="Refresh inbox"
                  className="h-8 w-8 rounded-lg text-ink2 hover:bg-well2 flex items-center justify-center"
                >
                  <RefreshCw className={`h-4 w-4 ${listQuery.isFetching ? 'animate-spin' : ''}`} />
                </button>
                <button
                  type="button"
                  onClick={() => navigate('/app/integrations')}
                  title="Channel settings"
                  className="h-8 w-8 rounded-lg text-ink2 hover:bg-well2 flex items-center justify-center"
                >
                  <MoreHorizontal className="h-4 w-4" />
                </button>
              </div>
            </div>
            <AllowSending className="flex sm:hidden justify-center" />

            {/* Left side on xl+ (full width on < xl): Search + Live pills */}
            <div className="flex items-center gap-2 flex-1 min-w-0">
              <div className="flex items-center h-9 w-full xl:flex-1 xl:max-w-[440px] rounded-full border border-[var(--cb-line-2,rgba(20,32,42,0.14))] bg-surface/80 px-3.5 gap-2 focus-within:bg-surface transition-all">
                <Search className="h-4 w-4 text-[var(--cb-faint,#64748b)] shrink-0" />
                <input
                  ref={searchRef}
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Try: unread from acme last 7 days"
                  aria-label="Search conversations"
                  className="flex-1 min-w-0 bg-transparent text-xs text-[var(--cb-text,#14202a)] placeholder:text-[var(--cb-faint,#64748b)] focus:outline-none"
                />
                <kbd className="hidden sm:inline-flex items-center justify-center h-5 w-5 rounded-full border border-[var(--cb-line,rgba(20,32,42,0.1))] bg-surface/90 text-[10px] font-mono text-[var(--cb-muted,#4c5a65)]">
                  /
                </kbd>
                <button
                  type="button"
                  onClick={() => setShowFiltersBar((v) => !v)}
                  className={`inline-flex items-center gap-1 text-xs font-semibold pl-2 border-l border-[var(--cb-line,rgba(20,32,42,0.1))] shrink-0 transition-colors ${
                    showFiltersBar
                      ? 'text-[var(--cb-primary-ink,#1d5578)]'
                      : 'text-[var(--cb-muted,#4c5a65)] hover:text-[var(--cb-text,#14202a)]'
                  }`}
                >
                  <span>Filters</span>
                  <SlidersHorizontal className="h-3.5 w-3.5" />
                </button>
              </div>

              <div className="hidden xl:flex items-center gap-1.5 shrink-0">
                <LiveStatus />
              </div>
            </div>

            {/* Right side on xl+: Auto-reply + Focus/Split + Utility Icons */}
            <div className="hidden xl:flex items-center gap-2 shrink-0">
              <button
                type="button"
                role="switch"
                aria-checked={Boolean(autoReply && autoReply.mode !== 'OFF')}
                disabled={!autoReply || autoReplyMutation.isPending}
                onClick={() =>
                  autoReply?.mode === 'OFF' ? setAutoReplyOpen(true) : autoReplyMutation.mutate('OFF')
                }
                className="inline-flex items-center gap-2 h-9 px-3.5 rounded-full border border-[var(--cb-line-2,rgba(20,32,42,0.14))] bg-surface/80 hover:bg-surface text-xs font-medium text-[var(--cb-text,#14202a)] transition-colors disabled:opacity-60 whitespace-nowrap"
              >
                <Bot className="h-3.5 w-3.5 text-emerald-600" />
                <span>Auto-reply</span>
                {autoReply?.mode === 'DRAFT' && (
                  <span className="text-[var(--cb-faint,#64748b)] font-normal">needs approval</span>
                )}
                <ToggleSwitchGlass
                  isActive={Boolean(autoReply && autoReply.mode !== 'OFF')}
                  decorative
                  size="xs"
                />
              </button>

              <div className="inline-flex items-center rounded-full bg-[var(--cb-well,rgba(20,32,42,0.06))] p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setLayoutMode('focus')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full font-semibold transition-colors ${
                    layoutMode === 'focus'
                      ? 'bg-[var(--cb-pill,#14202a)] text-[var(--cb-on-pill,#f3f7f8)] shadow-sm'
                      : 'text-[var(--cb-muted,#4c5a65)] hover:text-[var(--cb-text,#14202a)]'
                  }`}
                >
                  <Maximize2 className="h-3 w-3" />
                  Focus
                </button>
                <button
                  type="button"
                  onClick={() => setLayoutMode('split')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full font-semibold transition-colors ${
                    layoutMode === 'split'
                      ? 'bg-[var(--cb-pill,#14202a)] text-[var(--cb-on-pill,#f3f7f8)] shadow-sm'
                      : 'text-[var(--cb-muted,#4c5a65)] hover:text-[var(--cb-text,#14202a)]'
                  }`}
                >
                  <Columns2 className="h-3 w-3" />
                  Split
                </button>
              </div>

              <div className="flex items-center gap-0.5 pl-1 border-l border-[var(--cb-line,rgba(20,32,42,0.1))]">
                <button
                  type="button"
                  onClick={() => setShortcutsOpen((v) => !v)}
                  title="Keyboard shortcuts"
                  className="h-8 w-8 rounded-full text-[var(--cb-muted,#4c5a65)] hover:bg-surface/80 hover:text-[var(--cb-text,#14202a)] flex items-center justify-center transition-colors"
                >
                  <Keyboard className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => listQuery.refetch()}
                  title="Refresh inbox"
                  className="h-8 w-8 rounded-full text-[var(--cb-muted,#4c5a65)] hover:bg-surface/80 hover:text-[var(--cb-text,#14202a)] flex items-center justify-center transition-colors"
                >
                  <RefreshCw className={`h-4 w-4 ${listQuery.isFetching ? 'animate-spin' : ''}`} />
                </button>
                <button
                  type="button"
                  onClick={() => navigate('/app/integrations')}
                  title="Channel settings"
                  className="h-8 w-8 rounded-full text-[var(--cb-muted,#4c5a65)] hover:bg-surface/80 hover:text-[var(--cb-text,#14202a)] flex items-center justify-center transition-colors"
                >
                  <MoreHorizontal className="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>

          {/* Row 2: Reply Filters + Custom Time Select + New Thread */}
          <div className="flex items-center justify-between gap-2 overflow-x-auto pb-0.5 -mx-0.5 px-0.5">
            <div className="flex items-center gap-2 shrink-0">
              {/* Segmented Reply Filter */}
              <div className="inline-flex items-center rounded-full bg-[var(--cb-well,rgba(20,32,42,0.06))] p-0.5 text-xs shrink-0">
                {[
                  { id: 'all' as const, label: 'All' },
                  { id: 'needs_reply' as const, label: 'Needs reply' },
                  { id: 'waiting_on_lead' as const, label: 'Waiting on lead' },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setReplyFilter(opt.id)}
                    className={`px-3 py-1 rounded-full font-semibold transition-colors whitespace-nowrap ${
                      replyFilter === opt.id
                        ? 'bg-surface text-[var(--cb-text,#14202a)] shadow-sm'
                        : 'text-[var(--cb-muted,#4c5a65)] hover:text-[var(--cb-text,#14202a)]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              {/* Clean Custom Date Filter (no native grey box) */}
              <div className="relative inline-flex items-center h-8 rounded-full border border-[var(--cb-line-2,rgba(20,32,42,0.14))] bg-surface/80 hover:bg-surface px-3 gap-1.5 shrink-0 transition-colors">
                <Calendar className="h-3.5 w-3.5 text-[var(--cb-muted,#4c5a65)] pointer-events-none shrink-0" />
                <select
                  aria-label="Time filter"
                  value={timeFilter}
                  onChange={(e) => setTimeFilter(e.target.value as typeof timeFilter)}
                  className="appearance-none bg-transparent text-xs font-medium text-[var(--cb-text,#14202a)] focus:outline-none pr-4 cursor-pointer"
                >
                  <option value="any">Any time</option>
                  <option value="1">Last 24 hours</option>
                  <option value="7">Last 7 days</option>
                  <option value="30">Last 30 days</option>
                </select>
                <ChevronDown className="h-3.5 w-3.5 text-[var(--cb-muted,#4c5a65)] pointer-events-none absolute right-2.5" />
              </div>

              {stalledItems.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setStalledOpen((v) => !v);
                    setSlaOpen(false);
                  }}
                  className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-full border text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                    stalledOpen
                      ? 'border-amber-400 bg-amber-100 text-amber-900'
                      : 'border-amber-200 bg-amber-50/90 text-amber-800 hover:bg-amber-100/80'
                  }`}
                  title="Outbound threads with no reply for 3+ days"
                >
                  <Sparkles className="h-3.5 w-3.5 text-amber-600" />
                  <span>Ghosted ({stalledItems.length})</span>
                </button>
              )}

              {slaItems.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setSlaOpen((v) => !v);
                    setStalledOpen(false);
                  }}
                  className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-full border text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                    slaOpen
                      ? 'border-rose-400 bg-rose-100 text-rose-900'
                      : slaUrgentCount > 0
                        ? 'border-rose-200 bg-rose-50/95 text-rose-800 hover:bg-rose-100/80'
                        : 'border-orange-200 bg-orange-50/90 text-orange-800 hover:bg-orange-100/80'
                  }`}
                  title="Speed-to-Lead SLA: inbound leads waiting past the 15-minute response target"
                >
                  <AlertTriangle className="h-3.5 w-3.5 text-rose-600" />
                  <span>SLA Alerts ({slaItems.length})</span>
                </button>
              )}
            </div>

            {/* New Thread Action */}
            <button
              type="button"
              onClick={() => setNewConvOpen(true)}
              className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-full bg-[var(--cb-pill,#14202a)] hover:opacity-90 text-xs font-semibold text-[var(--cb-on-pill,#f3f7f8)] whitespace-nowrap shrink-0 shadow-sm transition-opacity"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>New thread</span>
            </button>
          </div>
        </div>

        {/* How the search was understood; each part can be removed */}
        {stalledOpen && stalledItems.length > 0 && (
          <div className={`px-4 py-3 border-b border-amber-200/80 bg-amber-50/60 space-y-2 ${hiddenWhileReading}`}>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-amber-950">
                <Sparkles className="h-3.5 w-3.5 text-amber-600" />
                <span>Ghosted Leads — No reply for 3+ days</span>
                <span className="text-[11px] font-normal text-amber-800">
                  Generate a contextual AI Smart Bump into Pending Approvals
                </span>
              </div>
              <button
                type="button"
                onClick={() => setStalledOpen(false)}
                aria-label="Close ghosted leads panel"
                className="text-amber-700 hover:text-amber-950 p-1 rounded"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2 max-h-48 overflow-y-auto pr-1">
              {stalledItems.map((item) => {
                const name = `${item.contact.firstName} ${item.contact.lastName ?? ''}`.trim() || item.contact.email;
                const isBumping = smartBumpMutation.isPending && bumpingId === item.id;
                return (
                  <div
                    key={item.id}
                    className="flex items-center justify-between gap-2 rounded-xl border border-amber-200/90 bg-surface/95 px-3 py-2 shadow-xs"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedId(item.id);
                        setStalledOpen(false);
                      }}
                      className="min-w-0 text-left flex-1"
                    >
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-semibold text-gray-900 truncate">{name}</span>
                        <span className="shrink-0 rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                          {item.daysSinceOutbound}d silent
                        </span>
                      </div>
                      <p className="text-[11px] text-gray-500 truncate mt-0.5">
                        {item.subject || item.contact.company || item.lastOutboundSnippet || item.contact.email}
                      </p>
                    </button>
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={smartBumpMutation.isPending}
                      onClick={() => smartBumpMutation.mutate(item.id)}
                      className="shrink-0 h-7 px-2.5 text-[11px]"
                    >
                      <Sparkles className="h-3 w-3 mr-1 text-amber-600" />
                      {isBumping ? 'Drafting…' : 'Smart Bump'}
                    </Button>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {slaOpen && slaItems.length > 0 && (
          <div className={`px-4 py-3 border-b border-rose-200/80 bg-rose-50/60 space-y-2 ${hiddenWhileReading}`}>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-rose-950">
                <AlertTriangle className="h-3.5 w-3.5 text-rose-600" />
                <span>Speed-to-Lead SLA Tracker (15m target)</span>
                <span className="text-[11px] font-normal text-rose-800">
                  {slaQuery.data?.criticalCount ?? 0} hot critical · {slaQuery.data?.breachedCount ?? 0} breached · {slaQuery.data?.warningCount ?? 0} approaching
                </span>
              </div>
              <button
                type="button"
                onClick={() => setSlaOpen(false)}
                aria-label="Close SLA alerts panel"
                className="text-rose-700 hover:text-rose-950 p-1 rounded"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2 max-h-48 overflow-y-auto pr-1">
              {slaItems.map((item) => {
                const name = `${item.contact.firstName} ${item.contact.lastName ?? ''}`.trim() || item.contact.email;
                const waitLabel =
                  item.waitingMinutes >= 60
                    ? `${Math.floor(item.waitingMinutes / 60)}h ${item.waitingMinutes % 60}m waiting`
                    : `${item.waitingMinutes}m waiting`;
                const isEscalating = slaEscalateMutation.isPending && escalatingId === item.conversationId;
                return (
                  <div
                    key={item.conversationId}
                    className="flex items-center justify-between gap-2 rounded-xl border border-rose-200/90 bg-surface/95 px-3 py-2 shadow-xs"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedId(item.conversationId);
                        setSlaOpen(false);
                      }}
                      className="min-w-0 text-left flex-1"
                    >
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-xs font-semibold text-gray-900 truncate">{name}</span>
                        <span
                          className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${
                            item.severity === 'CRITICAL'
                              ? 'bg-rose-600 text-white'
                              : item.severity === 'BREACHED'
                                ? 'bg-rose-100 text-rose-800'
                                : 'bg-orange-100 text-orange-800'
                          }`}
                        >
                          {waitLabel}
                        </span>
                      </div>
                      <p className="text-[11px] text-gray-500 truncate mt-0.5">
                        {item.subject || item.snippet || item.contact.email}
                      </p>
                    </button>
                    {item.priority === 'URGENT' ? (
                      <Badge variant="danger">URGENT</Badge>
                    ) : (
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={slaEscalateMutation.isPending}
                        onClick={() => slaEscalateMutation.mutate(item.conversationId)}
                        className="shrink-0 h-7 px-2.5 text-[11px]"
                      >
                        {isEscalating ? 'Escalating…' : 'Escalate'}
                      </Button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {searchTerms.length > 0 && (
          <div className="px-4 py-2 border-b border-line flex flex-wrap items-center gap-1.5 text-xs">
            {searchTerms.map((term, i) => (
              <span
                key={`${i}-${term.kind}-${term.value}`}
                className="inline-flex items-center gap-1 pl-2.5 pr-1.5 py-0.5 rounded-full bg-well2 border border-line text-ink2"
              >
                {describeInboxTerm(term)}
                <button
                  type="button"
                  onClick={() => {
                    const next = formatInboxQuery(searchTerms.filter((_, j) => j !== i));
                    setSearch(next);
                    setDebouncedSearch(next);
                  }}
                  aria-label={`Remove filter ${describeInboxTerm(term)}`}
                  className="text-ink4 hover:text-ink"
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
            ))}
          </div>
        )}

        {/* Optional Expanded Filter Strip */}
        {showFiltersBar && (
          <div className="px-4 py-2.5 border-b border-[var(--cb-line,rgba(20,32,42,0.09))] bg-[var(--cb-well,rgba(20,32,42,0.04))] space-y-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[var(--cb-muted,#4c5a65)] font-medium">Folders:</span>
              {[...PRIMARY_FOLDERS, ...SECONDARY_FOLDERS].map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => openFolder(f.id)}
                  className={`px-3 py-1 rounded-full border transition-colors font-medium ${
                    folder === f.id && !activeLabel
                      ? 'bg-[var(--cb-pill,#14202a)] text-[var(--cb-on-pill,#f3f7f8)] border-transparent'
                      : 'bg-surface/80 text-[var(--cb-muted,#4c5a65)] border-[var(--cb-line,rgba(20,32,42,0.1))] hover:bg-surface'
                  }`}
                >
                  {f.label}
                </button>
              ))}
              {hasFilters && (
                <button
                  type="button"
                  onClick={resetFilters}
                  className="ml-auto text-xs font-semibold text-[var(--cb-primary-ink,#1d5578)] hover:underline"
                >
                  Reset filters
                </button>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[var(--cb-muted,#4c5a65)] font-medium">Replies:</span>
              {REPLY_GROUPS.map(({ value, label }) => {
                const isGroup = (t: { kind: string; value: string }) =>
                  t.kind === 'intent' && REPLY_GROUPS.some((g) => g.value === t.value);
                const active = searchTerms.some((t) => isGroup(t) && t.value === value && !t.negate);
                return (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      const rest = parseInboxQuery(search).filter((t) => !isGroup(t));
                      const next = formatInboxQuery(
                        active ? rest : [...rest, { kind: 'intent', value, negate: false }]
                      );
                      setSearch(next);
                      setDebouncedSearch(next);
                    }}
                    className={`px-3 py-1 rounded-full border transition-colors font-medium ${
                      active
                        ? 'bg-[var(--cb-pill,#14202a)] text-[var(--cb-on-pill,#f3f7f8)] border-transparent'
                        : 'bg-surface/80 text-[var(--cb-muted,#4c5a65)] border-[var(--cb-line,rgba(20,32,42,0.1))] hover:bg-surface'
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
            <SavedViews
              current={{
                folder,
                label: activeLabel,
                search: search.trim(),
                channel: channelFilter,
                reply: replyFilter,
                within: timeFilter,
              }}
              onOpen={(view) => {
                setFolder(view.folder);
                setActiveLabel(view.label);
                setSearch(view.search);
                setDebouncedSearch(view.search);
                setChannelFilter(view.channel);
                setReplyFilter(view.reply);
                setTimeFilter(view.within);
              }}
            />
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-ink3 font-medium">Add to search:</span>
              {[
                'is:unread',
                'has:attachment',
                'from:',
                'subject:',
                'newer_than:7d',
                'intent:pricing',
                'priority:high',
                'assigned:me',
                '-in:promotions',
              ].map((op) => (
                <button
                  key={op}
                  type="button"
                  onClick={() => {
                    setSearch((prev) => `${prev.trim()} ${op}`.trim());
                    searchRef.current?.focus();
                  }}
                  className="px-2 py-0.5 rounded-md border border-line bg-surface font-mono text-[11px] text-ink2 hover:border-line2"
                >
                  {op}
                </button>
              ))}
            </div>
            {(rulesQuery.data?.length ?? 0) > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-ink3 font-medium">Your folder rules:</span>
                {rulesQuery.data!.map((rule) => (
                  <span
                    key={rule.id}
                    className="inline-flex items-center gap-1 pl-2.5 pr-1.5 py-0.5 rounded-full bg-surface border border-line text-ink2"
                  >
                    {rule.matchType === 'DOMAIN' ? `@${rule.value}` : rule.value} →{' '}
                    {MAIL_FOLDER_LABELS[rule.folder]}
                    <button
                      type="button"
                      disabled={deleteRuleMutation.isPending}
                      onClick={() => deleteRuleMutation.mutate(rule.id)}
                      aria-label={`Remove rule for ${rule.value}`}
                      className="text-ink4 hover:text-ink"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Channel Tab Bar */}
        <div
          className={`px-3 sm:px-4 border-b border-[var(--cb-line,rgba(20,32,42,0.09))] flex items-center justify-between gap-3 bg-surface/60 backdrop-blur-md overflow-x-auto ${hiddenWhileReading}`}
        >
          <div className="flex items-center shrink-0">
            {[
              { id: '' as const, label: 'All', icon: 'all' },
              { id: 'email' as const, label: 'Email', icon: 'email' },
              { id: 'linkedin' as const, label: 'LinkedIn', icon: 'linkedin' },
              { id: 'whatsapp' as const, label: 'WhatsApp', icon: 'whatsapp' },
            ].map((tab) => {
              const active = channelFilter === tab.id;
              return (
                <button
                  key={tab.id || 'all'}
                  type="button"
                  onClick={() => setChannelFilter(tab.id)}
                  className={`relative px-3 sm:px-4 py-2.5 text-xs font-medium flex items-center gap-1.5 border-r border-[var(--cb-line,rgba(20,32,42,0.07))] whitespace-nowrap shrink-0 transition-colors ${
                    active
                      ? 'text-[var(--cb-text,#14202a)] font-semibold bg-surface/75'
                      : 'text-[var(--cb-muted,#4c5a65)] hover:text-[var(--cb-text,#14202a)] hover:bg-surface/45'
                  }`}
                >
                  {active && (
                    <span
                      className="absolute top-0 inset-x-0 h-[2.5px]"
                      style={{ backgroundColor: 'var(--cb-primary, #2a6f9a)' }}
                    />
                  )}
                  {tab.icon === 'all' && (
                    <span className="inline-flex items-center gap-1">
                      <Mail className="h-3.5 w-3.5 text-[var(--cb-text,#14202a)]" />
                      <Linkedin className="h-3.5 w-3.5 text-[#0A66C2]" />
                    </span>
                  )}
                  {tab.icon === 'email' && <Mail className="h-3.5 w-3.5" />}
                  {tab.icon === 'linkedin' && <Linkedin className="h-3.5 w-3.5 text-[#0A66C2]" />}
                  {tab.icon === 'whatsapp' && (
                    <MessageSquare className="h-3.5 w-3.5 text-emerald-600" />
                  )}
                  <span>{tab.label}</span>
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => navigate('/app/integrations')}
              title="Connect another channel"
              className="px-3 py-2.5 text-[var(--cb-muted,#4c5a65)] hover:text-[var(--cb-text,#14202a)] hover:bg-surface/50 transition-colors"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* Right Quick Filter Pills */}
          <div className="hidden xl:flex items-center gap-2 py-1.5 shrink-0 whitespace-nowrap">
            <button
              type="button"
              onClick={() =>
                openFolder(folder === 'pending_approvals' ? 'inbox' : 'pending_approvals')
              }
              className={`inline-flex items-center gap-1.5 h-7 px-3 rounded-full border text-xs font-semibold transition-colors ${
                folder === 'pending_approvals'
                  ? 'border-transparent bg-[var(--cb-pill,#14202a)] text-[var(--cb-on-pill,#f3f7f8)]'
                  : 'border-[var(--cb-line,rgba(20,32,42,0.1))] bg-surface/80 text-[var(--cb-muted,#4c5a65)] hover:bg-surface hover:text-[var(--cb-text,#14202a)]'
              }`}
            >
              <Clock className="h-3 w-3" />
              Pending approval
            </button>
            <button
              type="button"
              onClick={() => openFolder(folder === 'escalated' ? 'inbox' : 'escalated')}
              className={`inline-flex items-center gap-1.5 h-7 px-3 rounded-full border text-xs font-semibold transition-colors ${
                folder === 'escalated'
                  ? 'border-transparent bg-[var(--cb-pill,#14202a)] text-[var(--cb-on-pill,#f3f7f8)]'
                  : 'border-[var(--cb-line,rgba(20,32,42,0.1))] bg-surface/80 text-[var(--cb-muted,#4c5a65)] hover:bg-surface hover:text-[var(--cb-text,#14202a)]'
              }`}
            >
              <Hand className="h-3 w-3" />
              Escalated
            </button>
          </div>
        </div>

        {(checkedIds.size > 0 ||
          (conversations.length > 0 && !activeLabel && (folder === 'trash' || folder === 'spam'))) && (
          <div className="px-4 py-2 border-b border-line bg-well flex flex-wrap items-center gap-2 text-xs">
            {checkedIds.size > 0 ? (
              <>
                <span className="font-medium text-ink">{checkedIds.size} selected</span>
                <button
                  type="button"
                  onClick={() => setCheckedIds(new Set(conversations.map((c) => c.id).slice(0, 200)))}
                  className="text-ink2 hover:text-ink hover:underline"
                >
                  Select all shown
                </button>
                <button
                  type="button"
                  onClick={() => setCheckedIds(new Set())}
                  className="text-ink2 hover:text-ink hover:underline"
                >
                  Clear
                </button>
                <div className="ml-auto flex items-center gap-2">
                  {folder === 'trash' || folder === 'spam' ? (
                    <>
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={bulkMutation.isPending}
                        onClick={() =>
                          bulkMutation.mutate({ ids: [...checkedIds], action: 'restore' })
                        }
                      >
                        <RotateCcw className="h-3.5 w-3.5" /> Move to Inbox
                      </Button>
                      <Button
                        size="sm"
                        variant="danger"
                        onClick={() => setPendingDelete({ ids: [...checkedIds] })}
                      >
                        <Trash2 className="h-3.5 w-3.5" /> Delete forever
                      </Button>
                    </>
                  ) : (
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={bulkMutation.isPending}
                      onClick={() => bulkMutation.mutate({ ids: [...checkedIds], action: 'trash' })}
                    >
                      <Trash2 className="h-3.5 w-3.5" /> Delete
                    </Button>
                  )}
                </div>
              </>
            ) : (
              <button
                type="button"
                onClick={() => setPendingDelete({ all: folder === 'spam' ? 'SPAM' : 'TRASH' })}
                className="ml-auto inline-flex items-center gap-1 font-medium text-ink2 hover:text-ink"
              >
                <Trash2 className="h-3.5 w-3.5" /> Empty {folder === 'spam' ? 'Spam' : 'Trash'}
              </button>
            )}
          </div>
        )}

        {/* ==================== MAIN CONVERSATION BODY ==================== */}
        {listQuery.isLoading ? (
          <div className="flex-1 p-6 space-y-3">
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-16 w-full" />
          </div>
        ) : listQuery.isError ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
            <AlertTriangle className="h-10 w-10 text-ink4 stroke-[1.5] mb-3" />
            <p className="text-sm font-medium text-ink3">Could not load conversations</p>
            <Button size="sm" variant="secondary" onClick={() => listQuery.refetch()} className="mt-3">
              Try again
            </Button>
          </div>
        ) : conversations.length === 0 && !selectedId ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
            <Mail className="h-10 w-10 text-ink4 stroke-[1.5] mb-3" />
            <p className="text-sm font-medium text-ink3">
              {hasFilters ? `No matches in ${openFolderLabel}` : `Nothing in ${openFolderLabel}`}
            </p>
            {hasFilters && (
              <div className="flex items-center gap-2 mt-3">
                {folder !== 'anywhere' && !searchTerms.some((t) => t.kind === 'folder') && (
                  <Button size="sm" variant="secondary" onClick={() => openFolder('anywhere')}>
                    Search all folders
                  </Button>
                )}
                <Button size="sm" variant="secondary" onClick={resetFilters}>
                  Reset filters
                </Button>
              </div>
            )}
          </div>
        ) : (
          <div className="flex-1 flex min-h-0 overflow-hidden">
            {/* Thread List Pane */}
            <div
              className={`${
                !selectedId ? 'flex' : layoutMode === 'focus' ? 'hidden' : 'hidden xl:flex'
              } flex-col ${
                layoutMode === 'split'
                  ? 'w-full xl:w-[340px] border-r border-[var(--cb-line,rgba(20,32,42,0.09))]'
                  : 'w-full'
              } bg-surface/55 backdrop-blur-sm overflow-y-auto shrink-0`}
            >
              {conversations.map((c) => {
                const isSelected = c.id === activeConversationId;
                const fullName = `${c.contact.firstName} ${c.contact.lastName ?? ''}`.trim();
                return (
                  <div
                    key={c.id}
                    className={`flex items-start border-b border-[var(--cb-line,rgba(20,32,42,0.07))] border-l-[3px] transition-colors ${
                      isSelected
                        ? 'bg-[var(--cb-primary-soft,#d6e8f5)]/55'
                        : checkedIds.has(c.id)
                          ? 'border-l-transparent bg-surface/65'
                          : 'border-l-transparent hover:bg-surface/65'
                    }`}
                    style={
                      isSelected
                        ? { borderLeftColor: 'var(--cb-primary, #2a6f9a)' }
                        : undefined
                    }
                  >
                    <label className="pl-3 pr-1 pt-5 pb-5 cursor-pointer">
                      <input
                        type="checkbox"
                        aria-label={`Select conversation with ${fullName}`}
                        checked={checkedIds.has(c.id)}
                        onChange={() =>
                          setCheckedIds((prev) => {
                            const next = new Set(prev);
                            if (!next.delete(c.id) && next.size < 200) next.add(c.id);
                            return next;
                          })
                        }
                        className="block h-3.5 w-3.5 accent-strong"
                      />
                    </label>
                  <button
                    type="button"
                    onClick={() => openConversation(c)}
                    className="flex-1 min-w-0 text-left pl-1.5 pr-4 py-3.5"
                  >
                    <div className="flex items-start gap-2.5">
                      <ContactAvatar
                        firstName={c.contact.firstName}
                        lastName={c.contact.lastName}
                        size="sm"
                      />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`text-xs truncate ${
                              c.unreadCount > 0
                                ? 'font-bold text-ink'
                                : 'font-semibold text-ink'
                            }`}
                          >
                            {fullName}
                          </span>
                          <span className="text-[10px] text-ink4 shrink-0">
                            {c.lastMessageAt
                              ? new Date(c.lastMessageAt).toLocaleDateString()
                              : ''}
                          </span>
                        </div>
                        <p className="text-[11px] text-ink3 truncate">
                          {c.contact.company ?? c.contact.email}
                        </p>
                        <p className="text-xs text-ink2 line-clamp-1 mt-1">
                          {decodeHtmlEntities(
                            c.latestMessage?.bodyText ?? c.subject ?? 'No messages yet'
                          )}
                        </p>
                        <div className="flex items-center justify-between gap-2 mt-2">
                          <span className="inline-flex items-center gap-1 text-[10px] uppercase tracking-wider text-ink3">
                            <Mail className="h-3 w-3" /> {c.channel}
                          </span>
                          <div className="flex items-center gap-1.5">
                            {c.folder !== 'INBOX' && c.folder.toLowerCase() !== folder && (
                              <span className="px-1.5 py-0.5 rounded bg-well2 text-[10px] text-ink3">
                                {MAIL_FOLDER_LABELS[c.folder]}
                              </span>
                            )}
                            {c.unreadCount > 0 && (
                              <span className="h-2 w-2 rounded-full bg-emerald-500" />
                            )}
                            <StatusBadge status={c.status} />
                          </div>
                        </div>
                      </div>
                    </div>
                  </button>
                  </div>
                );
              })}
              {listQuery.hasNextPage && (
                <button
                  type="button"
                  disabled={listQuery.isFetchingNextPage}
                  onClick={() => listQuery.fetchNextPage()}
                  className="py-3 text-xs font-medium text-ink2 hover:text-ink"
                >
                  {listQuery.isFetchingNextPage ? 'Loading...' : 'Load more'}
                </button>
              )}
            </div>

            {/* Reading & Reply Pane */}
            {detail && (layoutMode === 'split' || selectedId) && (
              <div
                className={`flex-1 flex-col min-w-0 overflow-hidden bg-surface/50 backdrop-blur-sm ${
                  // Phones & narrow tablets show either the list or the opened thread
                  selectedId ? 'flex' : 'hidden xl:flex'
                }`}
              >
                {/* Thread Header */}
                <div className="border-b border-[var(--cb-line,rgba(20,32,42,0.09))] bg-surface/80 backdrop-blur-md">
                  {/* Primary Row: Subject + Primary Actions */}
                  <div className="px-4 sm:px-5 py-3 flex items-start justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <button
                        type="button"
                        aria-label="Back to the list"
                        onClick={() => setSelectedId(null)}
                        className={`p-1.5 rounded-lg text-ink3 hover:bg-well2 shrink-0 ${
                          layoutMode === 'focus' ? '' : 'lg:hidden'
                        }`}
                      >
                        <ArrowLeft className="h-4 w-4" />
                      </button>
                      <ContactAvatar
                        firstName={detail.contact.firstName}
                        lastName={detail.contact.lastName}
                        size="sm"
                      />
                      <div className="min-w-0">
                        <h2 className="text-sm font-display font-bold text-ink truncate">
                          {decodeHtmlEntities(
                            detail.subject ??
                              `${detail.contact.firstName} ${detail.contact.lastName ?? ''}`
                          )}
                        </h2>
                        <p className="text-[11px] text-ink3 truncate mt-0.5">
                          {detail.contact.email ?? detail.contact.phone ?? (detail.channel === 'linkedin' ? (detail.contact.company ?? '') : 'No email')} · {detail.channel.toUpperCase()}
                          {detail.folderReason ? ` · ${detail.folderReason}` : ''}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => setBooking(true)}
                        className="h-8 rounded-lg border-line hover:border-emerald-500/50"
                      >
                        <Calendar className="h-3.5 w-3.5 text-emerald-600" />
                        <span className="hidden sm:inline">Book meeting</span>
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        title={detail.status === 'ARCHIVED' ? 'Unarchive' : 'Archive'}
                        className="h-8 w-8 px-0 rounded-lg border-line"
                        onClick={() =>
                          updateConvMutation.mutate({
                            status: detail.status === 'ARCHIVED' ? 'OPEN' : 'ARCHIVED',
                          })
                        }
                      >
                        <Archive className="h-3.5 w-3.5 text-ink2" />
                      </Button>
                      {detail.folder === 'TRASH' && (
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={bulkMutation.isPending}
                          onClick={() => bulkMutation.mutate({ ids: [detail.id], action: 'restore' })}
                        >
                          <RotateCcw className="h-3.5 w-3.5" /> Restore
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="secondary"
                        aria-label={detail.folder === 'TRASH' ? 'Delete forever' : 'Delete conversation'}
                        title={detail.folder === 'TRASH' ? 'Delete forever' : 'Delete'}
                        disabled={bulkMutation.isPending}
                        className="h-8 w-8 px-0 rounded-lg border-line hover:border-red-200 hover:bg-red-50 hover:text-red-600"
                        onClick={() =>
                          detail.folder === 'TRASH'
                            ? setPendingDelete({ ids: [detail.id] })
                            : bulkMutation.mutate({ ids: [detail.id], action: 'trash' })
                        }
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>

                  {/* Secondary Metadata Bar: Single scrollable row on mobile, wraps cleanly on sm+ */}
                  <div className="px-3.5 sm:px-5 py-2 bg-[var(--cb-well,rgba(20,32,42,0.035))] border-t border-[var(--cb-line,rgba(20,32,42,0.07))] flex items-center gap-2 flex-nowrap overflow-x-auto sm:flex-wrap">
                    <select
                      aria-label="Conversation status"
                      value={detail.status}
                      onChange={(e) => updateConvMutation.mutate({ status: e.target.value })}
                      className="h-7 shrink-0 rounded-lg border border-line bg-surface px-2 text-[11px] font-medium text-ink2 focus:outline-none focus:border-emerald-500"
                    >
                      {LIFECYCLE_STATUSES.map((s) => (
                        <option key={s} value={s}>
                          {s.replace(/_/g, ' ')}
                        </option>
                      ))}
                    </select>
                    <div className="inline-flex items-center h-7 shrink-0 rounded-lg border border-line bg-surface text-[11px] font-medium text-ink2">
                      {detail.channel === 'email' && (
                        <select
                          aria-label="Apply move to"
                          value={moveRule}
                          onChange={(e) => setMoveRule(e.target.value as typeof moveRule)}
                          className="h-full bg-transparent px-2 border-r border-line focus:outline-none"
                        >
                          <option value="">Just this one</option>
                          {detail.contact.email && (
                            <>
                              <option value="sender">Always for this sender</option>
                              <option value="domain">
                                Always for @{detail.contact.email.split('@').pop()}
                              </option>
                            </>
                          )}
                        </select>
                      )}
                      <select
                        aria-label="Move to folder"
                        value={detail.folder}
                        disabled={moveMutation.isPending}
                        onChange={(e) =>
                          moveMutation.mutate({
                            id: detail.id,
                            folder: e.target.value as MailFolder,
                            always: moveRule || undefined,
                          })
                        }
                        className="h-full bg-transparent px-2 focus:outline-none"
                      >
                        {Object.entries(MAIL_FOLDER_LABELS).map(([id, label]) => (
                          <option key={id} value={id}>
                            {id === detail.folder ? label : `Move to ${label}`}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="shrink-0">
                      <UserAssignmentDropdown
                        members={teamMembers}
                        value={detail.assignedToId}
                        onChange={(uid) => assignMutation.mutate(uid)}
                      />
                    </div>
                  </div>
                </div>

                {/* Messages + Right Details Split */}
                <div className="flex-1 flex min-h-0 overflow-hidden">
                  {/* Message Stream + Composer */}
                  <div className="flex-1 flex flex-col min-w-0 bg-transparent">
                    <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-3">
                      {!detail.channelConnection.connected && (
                        <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs text-amber-900">
                          <span className="flex items-center gap-2">
                            <AlertTriangle className="h-4 w-4 shrink-0" />
                            {detail.channelConnection.message}
                          </span>
                          <Link
                            to="/app/integrations"
                            className="font-semibold underline shrink-0"
                          >
                            Connect
                          </Link>
                        </div>
                      )}

                      {detail.messages.map((m) => {
                        const isOutbound = m.direction === 'OUTBOUND';
                        const isAi = m.senderType === 'AI_AGENT';
                        const contactLabel =
                          `${detail.contact.firstName} ${detail.contact.lastName ?? ''}`.trim() ||
                          detail.contact.email;
                        const senderLabel = isOutbound
                          ? isAi
                            ? 'Neqtra AI'
                            : m.senderUser?.fullName || 'You'
                          : contactLabel;
                        const { main, quoted } = splitQuotedReply(m.bodyText);

                        return (
                          <div
                            key={m.id}
                            className={`flex flex-col ${isOutbound ? 'items-end' : 'items-start'}`}
                          >
                            {/* Clear Sender / Receiver Identification Label */}
                            <div
                              className={`flex items-center gap-1.5 mb-1 px-1 text-[10px] font-semibold ${
                                isOutbound ? 'flex-row-reverse' : 'flex-row'
                              }`}
                            >
                              {isOutbound ? (
                                isAi ? (
                                  <span className="inline-flex items-center gap-1 text-emerald-600">
                                    <Bot className="h-3 w-3" />
                                    {senderLabel}
                                  </span>
                                ) : (
                                  <span className="text-ink2">{senderLabel}</span>
                                )
                              ) : (
                                <>
                                  <span className="text-blue-800">{senderLabel}</span>
                                  <span className="rounded-full bg-blue-50 border border-blue-200 px-1.5 py-0.2 text-[9px] font-semibold text-blue-700">
                                    Lead
                                  </span>
                                </>
                              )}
                            </div>

                            {/* Color-Coded Message Bubble (Sender vs Receiver vs AI) */}
                            <div
                              className={`max-w-[85%] sm:max-w-[80%] px-3.5 sm:px-4 py-2.5 sm:py-3 text-xs leading-relaxed ${
                                isOutbound
                                  ? isAi
                                    ? 'rounded-2xl rounded-tr-sm bg-emerald-600 text-white shadow-[0_6px_18px_-6px_rgba(5,150,105,0.45)]'
                                    : 'rounded-2xl rounded-tr-sm bg-[var(--cb-pill,#14202a)] text-[var(--cb-on-pill,#f3f7f8)] shadow-sm'
                                  : 'rounded-2xl rounded-tl-sm bg-blue-50 text-ink border border-blue-200 shadow-[0_1px_3px_rgba(37,99,235,0.06)]'
                              }`}
                            >
                              <p className="whitespace-pre-wrap">{main}</p>
                              {quoted && (
                                <details className="mt-2">
                                  <summary
                                    className={`cursor-pointer select-none text-[10px] font-medium list-none inline-flex items-center gap-1 px-2 py-0.5 rounded-md ${
                                      isOutbound
                                        ? 'bg-white/15 text-white/85 hover:bg-white/20'
                                        : 'bg-surface/80 text-blue-500 hover:bg-surface'
                                    }`}
                                  >
                                    ··· Quoted text
                                  </summary>
                                  <p
                                    className={`mt-2 pt-2 border-t whitespace-pre-wrap text-[11px] ${
                                      isOutbound
                                        ? 'border-white/20 text-white/75'
                                        : 'border-blue-200 text-ink2'
                                    }`}
                                  >
                                    {quoted}
                                  </p>
                                </details>
                              )}
                              <div
                                className={`mt-2 flex items-center gap-2 text-[10px] ${
                                  isOutbound ? 'text-white/75' : 'text-ink3'
                                }`}
                              >
                                <span>{new Date(m.sentAt).toLocaleString()}</span>
                                {isOutbound && (
                                  <span className="inline-flex items-center gap-0.5">
                                    {m.deliveryStatus === 'FAILED' ? (
                                      <AlertTriangle className="h-3 w-3 text-amber-300" />
                                    ) : (
                                      <CheckCheck
                                        className={`h-3 w-3 ${
                                          isAi ? 'text-emerald-200' : 'text-emerald-400'
                                        }`}
                                      />
                                    )}{' '}
                                    {m.deliveryStatus}
                                  </span>
                                )}
                                {isAi && (
                                  <span className="inline-flex items-center gap-0.5 text-emerald-100 font-semibold">
                                    <Bot className="h-3 w-3" /> AI
                                  </span>
                                )}
                              </div>
                              {m.deliveryStatus === 'FAILED' && m.metadata?.error && (
                                <p className="mt-1 text-[10px] text-amber-200">
                                  Not sent: {m.metadata.error}
                                </p>
                              )}
                            </div>
                          </div>
                        );
                      })}

                      {detail.internalNotes.map((n) => (
                        <div
                          key={n.id}
                          className="rounded-xl border border-amber-200 bg-amber-50/80 px-3.5 py-2.5 text-xs"
                        >
                          <div className="flex items-center justify-between text-[10px] text-amber-800 mb-1">
                            <span className="font-semibold inline-flex items-center gap-1">
                              <StickyNote className="h-3 w-3" /> Internal note · {n.author.fullName}
                            </span>
                            <span>{new Date(n.createdAt).toLocaleString()}</span>
                          </div>
                          <p className="text-ink2 whitespace-pre-wrap">{n.content}</p>
                        </div>
                      ))}
                    </div>

                    {/* Composer */}
                    <div className="border-t border-[var(--cb-line,rgba(20,32,42,0.09))] p-2.5 sm:p-4 space-y-2 bg-surface/80 backdrop-blur-md">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div className="inline-flex items-center gap-0.5 bg-[var(--cb-well,rgba(20,32,42,0.06))] p-0.5 rounded-full text-[11px] sm:text-xs">
                          {(
                            [
                              { id: 'reply', label: 'Reply' },
                              { id: 'note', label: 'Note' },
                              { id: 'inbound', label: 'Inbound' },
                            ] as const
                          ).map((mode) => (
                            <button
                              key={mode.id}
                              type="button"
                              onClick={() => setComposerMode(mode.id)}
                              className={`px-3 py-1 rounded-full font-semibold transition-colors ${
                                composerMode === mode.id
                                  ? 'bg-[var(--cb-pill,#14202a)] text-[var(--cb-on-pill,#f3f7f8)] shadow-sm'
                                  : 'text-[var(--cb-muted,#4c5a65)] hover:text-[var(--cb-text,#14202a)]'
                              }`}
                            >
                              {mode.label}
                            </button>
                          ))}
                        </div>

                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setSnippetsOpen((v) => !v)}
                            className="inline-flex items-center gap-1 h-7 sm:h-8 px-2.5 rounded-full border border-[var(--cb-line-2,rgba(20,32,42,0.14))] bg-surface/80 hover:bg-surface text-[11px] font-semibold text-[var(--cb-muted,#4c5a65)] hover:text-[var(--cb-text,#14202a)] transition-colors"
                            title="Insert quick snippet (or type /)"
                          >
                            <span className="font-mono text-[10px] opacity-75">/</span> Snippets
                          </button>
                          <Button
                            size="sm"
                            variant="secondary"
                            loading={generateAiReplyMutation.isPending}
                            onClick={() => generateAiReplyMutation.mutate()}
                            className="h-7 sm:h-8 px-3 text-[11px] sm:text-xs rounded-full bg-emerald-50 border-emerald-200 text-emerald-700 hover:bg-emerald-100"
                          >
                            <Bot className="h-3.5 w-3.5 text-emerald-600" /> Draft AI Reply
                          </Button>
                        </div>
                      </div>

                      {(snippetsOpen || /^\/[a-z0-9-_]*$/i.test(draftText.trim())) && (
                        <SlashSnippetsMenu
                          workspaceKey={activeWorkspaceId || activeOrgId || 'default'}
                          query={
                            draftText.trim().startsWith('/')
                              ? draftText.trim().slice(1)
                              : ''
                          }
                          contact={detail.contact}
                          onSelect={(resolved) => {
                            setDraftText(resolved);
                            setSnippetsOpen(false);
                            composerRef.current?.focus();
                          }}
                          onClose={() => setSnippetsOpen(false)}
                        />
                      )}

                      {draftBooking && composerMode === 'reply' && (
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
                          <span>
                            Sending also books <strong>{draftBooking.meeting.title}</strong> on{' '}
                            {proposalTime(draftBooking.meeting)}. The video link and contact person are
                            added below your reply.
                          </span>
                          <button
                            type="button"
                            className="font-semibold underline"
                            onClick={() => setAiBooking(null)}
                          >
                            Don’t book
                          </button>
                        </div>
                      )}
                      <div className="flex items-end gap-2">
                        <textarea
                          ref={composerRef}
                          rows={2}
                          value={draftText}
                          readOnly={Boolean(outgoing)}
                          onChange={(e) => setDraftText(e.target.value)}
                          placeholder={
                            composerMode === 'note'
                              ? 'Add an internal note visible only to your team...'
                              : composerMode === 'inbound'
                                ? 'Paste or log an inbound customer message...'
                                : 'Write your reply... (type / for quick snippets)'
                          }
                          className="flex-1 rounded-2xl border border-[var(--cb-line-2,rgba(20,32,42,0.14))] bg-surface/85 focus:bg-surface px-3.5 py-2 text-xs text-[var(--cb-text,#14202a)] placeholder:text-[var(--cb-faint,#64748b)] focus:outline-none resize-none transition-all"
                        />
                        {outgoing ? (
                          <div className="flex flex-col gap-1.5">
                            <Button size="sm" variant="secondary" onClick={() => holdMessage(null)} className="rounded-full">
                              Undo ({secondsLeft})
                            </Button>
                            <Button size="sm" onClick={sendHeld} className="rounded-full">
                              Send now
                            </Button>
                          </div>
                        ) : (
                          <Button
                            size="sm"
                            disabled={!draftText.trim() || sendMessageMutation.isPending}
                            onClick={handleSend}
                            aria-label="Send"
                            className="h-9 w-9 px-0 rounded-full bg-[var(--cb-pill,#14202a)] hover:opacity-90 text-[var(--cb-on-pill,#f3f7f8)] shadow-sm"
                          >
                            <Send className="h-3.5 w-3.5" />
                          </Button>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Contact & Activity Side Panel (desktop xl) */}
                  <div className="hidden xl:flex flex-col w-[280px] border-l border-[var(--cb-line,rgba(20,32,42,0.09))] p-4 overflow-y-auto space-y-5 bg-surface/55 backdrop-blur-md">
                    <div>
                      <h3 className="text-[11px] font-semibold uppercase tracking-wider text-ink3 mb-2">
                        Contact
                      </h3>
                      <p className="text-xs font-semibold text-ink">
                        {detail.contact.firstName} {detail.contact.lastName ?? ''}
                      </p>
                      <p className="text-[11px] text-ink3">{detail.contact.email ?? detail.contact.phone ?? '—'}</p>
                      {detail.contact.linkedinUrl?.startsWith('https://') && (
                        <a
                          href={detail.contact.linkedinUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="text-[11px] font-medium text-[#0A66C2] hover:underline"
                        >
                          LinkedIn profile
                        </a>
                      )}
                      {detail.contact.company && (
                        <p className="text-[11px] text-ink2 mt-1">
                          {detail.contact.jobTitle ? `${detail.contact.jobTitle} · ` : ''}
                          {detail.contact.company}
                        </p>
                      )}
                      {detail.contact.leads[0] && (
                        <Link
                          to={`/app/leads/${detail.contact.leads[0].id}`}
                          className="inline-flex items-center gap-1 mt-2 text-xs font-medium text-ink hover:underline"
                        >
                          Open Lead Profile (Score {detail.contact.leads[0].score})
                        </Link>
                      )}
                    </div>

                    <div>
                      <h3 className="text-[11px] font-semibold uppercase tracking-wider text-ink3 mb-2">
                        Tags
                      </h3>
                      <TagSelector
                        tags={detail.tags}
                        onChange={(tags) => updateConvMutation.mutate({ tags })}
                      />
                    </div>

                    <div>
                      <h3 className="text-[11px] font-semibold uppercase tracking-wider text-ink3 mb-2">
                        Activity
                      </h3>
                      <ActivityTimeline events={detail.activityEvents} />
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Permanent delete confirmation */}
      {booking && detail && (
        <BookMeetingDialog
          onClose={() => setBooking(false)}
          conversationId={detail.id}
          guest={{
            name: `${detail.contact.firstName} ${detail.contact.lastName ?? ''}`.trim(),
            email: detail.contact.email ?? '',
          }}
        />
      )}
      {pendingDelete && (
        <DialogOverlay
          onClose={() => setPendingDelete(null)}
          className="fixed inset-0 z-50 bg-[#060814]/40 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <Card className="w-full max-w-sm rounded-[22px] p-6 bg-surface/95 shadow-2xl space-y-3">
            <h3 className="text-sm font-semibold text-ink">
              {'ids' in pendingDelete
                ? `Delete ${plural(pendingDelete.ids.length)} forever?`
                : `Empty ${pendingDelete.all === 'SPAM' ? 'Spam' : 'Trash'}?`}
            </h3>
            <p className="text-xs text-ink2">
              All messages, notes and history in {'ids' in pendingDelete ? 'them' : 'this folder'}{' '}
              will be removed from Neqtra. This can&apos;t be undone.{' '}
              {mailboxes?.some((m) => m.twoWay)
                ? 'In Gmail they move to Trash, where you can restore them for 30 days.'
                : 'The originals in your mailbox are not affected.'}
            </p>
            <div className="flex items-center justify-end gap-2 pt-1">
              <Button size="sm" variant="secondary" autoFocus onClick={() => setPendingDelete(null)}>
                Cancel
              </Button>
              <Button
                size="sm"
                variant="danger"
                loading={deleteForeverMutation.isPending}
                onClick={() => deleteForeverMutation.mutate(pendingDelete)}
              >
                Delete forever
              </Button>
            </div>
          </Card>
        </DialogOverlay>
      )}

      {/* Switch on auto-reply */}
      {autoReplyOpen && autoReply && (
        <DialogOverlay
          onClose={() => setAutoReplyOpen(false)}
          className="fixed inset-0 z-50 bg-[#060814]/40 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <Card className="w-full max-w-md rounded-[22px] p-6 bg-surface/95 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-ink">Turn on auto-reply</h3>
              <button
                type="button"
                onClick={() => setAutoReplyOpen(false)}
                aria-label="Close"
                className="text-ink3 hover:text-ink"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <ul className="space-y-1.5 text-xs">
              {[
                {
                  ok: Boolean(autoReply.mailbox),
                  done: `Connected: ${autoReply.mailbox}`,
                  todo: 'Connect Gmail, Outlook or HeyReach',
                  to: '/app/integrations',
                },
                {
                  ok: autoReply.aiReady,
                  done: 'AI provider ready',
                  todo: 'Add an AI provider key',
                  to: '/app/agents?tab=providers',
                },
                {
                  ok: Boolean(autoReply.agent),
                  done: `Agent: ${autoReply.agent}`,
                  todo: 'Activate an AI agent (needed to send automatically)',
                  to: '/app/agents',
                },
              ].map((item) => (
                <li key={item.todo} className="flex items-center gap-2">
                  {item.ok ? (
                    <CheckCheck className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                  ) : (
                    <AlertTriangle className="h-3.5 w-3.5 text-amber-600 shrink-0" />
                  )}
                  {item.ok ? (
                    <span className="text-ink2">{item.done}</span>
                  ) : (
                    <Link to={item.to} className="font-medium text-ink underline">
                      {item.todo}
                    </Link>
                  )}
                </li>
              ))}
            </ul>
            {autoReply.mailbox && !autoReply.mailboxMaySend && (
              <p className="text-xs text-amber-800">
                {autoReply.mailbox} is connected for reading only. Close this window and click
                &ldquo;Allow sending&rdquo; at the top of the inbox first.
              </p>
            )}
            {autoReply.agent && !autoReply.agentMaySend && (
              <p className="text-xs text-amber-800">
                {autoReply.agent} is set to wait for your review. To send automatically,{' '}
                <Link to="/app/agents" className="font-medium underline">
                  edit the agent
                </Link>{' '}
                and choose &ldquo;Send automatically&rdquo;.
              </p>
            )}
            <div className="space-y-2">
              {(
                [
                  {
                    mode: 'DRAFT',
                    title: 'Write replies for my approval',
                    text: 'Each reply waits in Pending approvals until you send it.',
                    ready: Boolean(autoReply.mailbox) && autoReply.aiReady,
                  },
                  {
                    mode: 'SEND',
                    title: 'Send replies automatically',
                    text: 'Customers get a reply without you checking it first. Complaints, unclear messages and the types you chose for the agent still wait for you.',
                    ready: Boolean(autoReply.mailbox && autoReply.mailboxMaySend && autoReply.agentMaySend) && autoReply.aiReady,
                  },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.mode}
                  type="button"
                  disabled={!opt.ready || autoReplyMutation.isPending}
                  onClick={() => autoReplyMutation.mutate(opt.mode)}
                  className="w-full text-left rounded-xl border border-line px-3.5 py-3 hover:border-strong transition-colors disabled:opacity-50 disabled:hover:border-line disabled:cursor-not-allowed"
                >
                  <span className="block text-xs font-semibold text-ink">{opt.title}</span>
                  <span className="block text-[11px] text-ink3 mt-0.5">{opt.text}</span>
                </button>
              ))}
            </div>
            <p className="text-[11px] text-ink3">
              Only new messages in your Inbox folder are answered. Newsletters, no-reply addresses, other
              auto-replies and people who opted out are skipped.
            </p>
          </Card>
        </DialogOverlay>
      )}

      {/* Keyboard Shortcuts Modal */}
      {shortcutsOpen && (
        <DialogOverlay
          onClose={() => setShortcutsOpen(false)}
          className="fixed inset-0 z-50 bg-[#060814]/40 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <Card className="w-full max-w-sm rounded-[22px] p-6 bg-surface/95 shadow-2xl space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-ink">Inbox Shortcuts</h3>
              <button
                type="button"
                onClick={() => setShortcutsOpen(false)}
                className="text-ink3 hover:text-ink"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-2 text-xs">
              {[
                ['Focus search', '/'],
                ['Next / previous thread', 'J / K'],
                ['Focus reply composer', 'R'],
                ['Draft AI reply', 'G'],
                ['Archive / unarchive thread', 'E'],
                ['Insert reply snippet', '/ in composer'],
                ['Command palette', '⌘K'],
                ['Close popovers', 'Esc'],
              ].map(([label, key]) => (
                <div key={label} className="flex items-center justify-between">
                  <span className="text-[var(--cb-muted,#4c5a65)]">{label}</span>
                  <kbd className="px-2 py-0.5 rounded-md border border-[var(--cb-line-2,rgba(20,32,42,0.14))] bg-[var(--cb-well,rgba(20,32,42,0.04))] font-mono text-[11px] text-[var(--cb-text,#14202a)]">
                    {key}
                  </kbd>
                </div>
              ))}
            </div>
          </Card>
        </DialogOverlay>
      )}

      {/* New Conversation Modal */}
      {newConvOpen && (
        <DialogOverlay
          onClose={() => setNewConvOpen(false)}
          className="fixed inset-0 z-50 bg-[#060814]/40 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <Card className="w-full max-w-md rounded-[22px] p-6 bg-surface/95 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-ink">New Conversation</h3>
              <button
                type="button"
                onClick={() => setNewConvOpen(false)}
                className="text-ink3 hover:text-ink"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-ink2 mb-1">Contact</label>
                <select
                  value={newConvContactId}
                  onChange={(e) => setNewConvContactId(e.target.value)}
                  className="w-full h-9 rounded-lg border border-line bg-surface px-2.5 text-xs"
                >
                  <option value="">Select a contact...</option>
                  {(contactsQuery.data ?? []).map((ct) => (
                    <option key={ct.id} value={ct.id}>
                      {ct.firstName} {ct.lastName ?? ''} ({ct.email})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-ink2 mb-1">Channel</label>
                <select
                  value={newConvChannel}
                  onChange={(e) =>
                    setNewConvChannel(e.target.value as typeof newConvChannel)
                  }
                  className="w-full h-9 rounded-lg border border-line bg-surface px-2.5 text-xs"
                >
                  <option value="email">Email</option>
                  <option value="linkedin">LinkedIn</option>
                  <option value="whatsapp">WhatsApp</option>
                  <option value="webhook">Webhook</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-ink2 mb-1">Subject</label>
                <input
                  type="text"
                  value={newConvSubject}
                  onChange={(e) => setNewConvSubject(e.target.value)}
                  placeholder="Re: Demo request"
                  className="w-full h-9 rounded-lg border border-line bg-surface px-2.5 text-xs"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-ink2 mb-1">
                  Initial Message (optional)
                </label>
                <textarea
                  rows={3}
                  value={newConvBody}
                  onChange={(e) => setNewConvBody(e.target.value)}
                  placeholder="Enter message text..."
                  className="w-full rounded-lg border border-line bg-surface px-2.5 py-2 text-xs"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <Button size="sm" variant="secondary" onClick={() => setNewConvOpen(false)}>
                Cancel
              </Button>
              <Button
                size="sm"
                disabled={!newConvContactId || createConvMutation.isPending}
                onClick={() => createConvMutation.mutate()}
              >
                {createConvMutation.isPending ? 'Creating...' : 'Create'}
              </Button>
            </div>
          </Card>
        </DialogOverlay>
      )}
    </div>
  );
}
