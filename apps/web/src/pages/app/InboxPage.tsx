import { useEffect, useMemo, useRef, useState } from 'react';
import { DialogOverlay } from '../../components/ui/Modal';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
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
  X,
} from 'lucide-react';
import { api, ApiClientError } from '../../lib/api';
import { useAuthStore } from '../../store/auth';
import { useToastStore } from '../../store/toast';
import { Button } from '../../components/ui/Button';
import { Badge, Card, Skeleton } from '../../components/ui/Primitives';
import {
  ActivityTimeline,
  ContactAvatar,
  StatusBadge,
  TagSelector,
  UserAssignmentDropdown,
  type ActivityEventDTO,
} from '../../components/sales/SalesPrimitives';

type PrimaryFolder =
  | 'all'
  | 'pending_approvals'
  | 'escalated'
  | 'failed_sends'
  | 'drafts'
  | 'sent'
  | 'archived'
  | 'promotions'
  | 'marketing'
  | 'spam'
  | 'trash';

const PRIMARY_FOLDERS: Array<{ id: PrimaryFolder; label: string; icon: typeof Inbox }> = [
  { id: 'all', label: 'All mails', icon: Inbox },
  { id: 'pending_approvals', label: 'Pending approvals', icon: Clock },
  { id: 'escalated', label: 'Escalated', icon: Hand },
  { id: 'failed_sends', label: 'Failed sends', icon: AlertTriangle },
  { id: 'drafts', label: 'Drafts', icon: FileText },
];

const SECONDARY_FOLDERS: Array<{ id: PrimaryFolder; label: string; icon: typeof Inbox }> = [
  { id: 'sent', label: 'Sent', icon: Send },
  { id: 'archived', label: 'Archive', icon: Archive },
  { id: 'promotions', label: 'Promotions', icon: Tag },
  { id: 'marketing', label: 'Marketing', icon: Megaphone },
  { id: 'spam', label: 'Spam', icon: MailWarning },
  { id: 'trash', label: 'Trash', icon: Trash2 },
];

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
  intent?: string | null;
  unreadCount: number;
  lastMessageAt: string | null;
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
  intent?: string | null;
  unreadCount: number;
  tags: string[];
  assignedToId: string | null;
  contact: {
    id: string;
    firstName: string;
    lastName: string | null;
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

interface SavedInboxView {
  id: string;
  name: string;
  channel: '' | 'email' | 'linkedin' | 'whatsapp';
  replyFilter: 'all' | 'needs_reply' | 'waiting_on_lead';
  categoryGroup: 'all' | 'positive' | 'other' | 'negative' | 'automated';
}

export function InboxPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const agentFilterId = searchParams.get('agent');
  const queryClient = useQueryClient();
  const { activeOrgId, activeWorkspaceId } = useAuthStore();
  const pushToast = useToastStore((s) => s.push);
  const searchRef = useRef<HTMLInputElement>(null);

  const [folder, setFolder] = useState<PrimaryFolder>('all');
  const [replyFilter, setReplyFilter] = useState<'all' | 'needs_reply' | 'waiting_on_lead'>('all');
  const [categoryGroup, setCategoryGroup] = useState<'all' | 'positive' | 'other' | 'negative' | 'automated'>('all');
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [timeFilter, setTimeFilter] = useState<'any' | 'today' | '7d' | '30d'>('any');
  const [channelFilter, setChannelFilter] = useState<'' | 'email' | 'linkedin' | 'whatsapp'>('');
  const [layoutMode, setLayoutMode] = useState<'split' | 'focus'>('split');
  const [search, setSearch] = useState('');
  const [showFiltersBar, setShowFiltersBar] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [importsOpen, setImportsOpen] = useState(false);
  const [createViewOpen, setCreateViewOpen] = useState(false);
  const [newViewName, setNewViewName] = useState('');
  const [activeSavedViewId, setActiveSavedViewId] = useState<string | null>(null);
  const [pendingSendSeconds, setPendingSendSeconds] = useState<number | null>(null);
  const sendTimerRef = useRef<number | null>(null);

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
  const [aiDraftError, setAiDraftError] = useState<string | null>(null);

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

  // Map UI folder to backend `view` query param
  const apiView = useMemo(() => {
    if (folder === 'archived') return 'archived';
    if (folder === 'pending_approvals' || folder === 'drafts') return 'follow_up';
    if (folder === 'escalated') return 'unread';
    return 'all';
  }, [folder]);

  const aiAvailabilityQuery = useQuery({
    queryKey: ['ai-availability', activeOrgId],
    queryFn: () => api.get<{ configured: boolean; reason?: string }>('/ai/availability'),
    enabled: Boolean(activeOrgId),
    staleTime: 30_000,
  });

  const workspacesQuery = useQuery({
    queryKey: ['inbox-workspaces', activeOrgId],
    queryFn: () =>
      api.get<Array<{ id: string; name: string; companyProfile: Record<string, unknown> | null }>>(
        '/workspaces'
      ),
    enabled: Boolean(activeOrgId),
  });

  const activeWorkspaceObj =
    workspacesQuery.data?.find((w) => w.id === activeWorkspaceId) ?? workspacesQuery.data?.[0];
  const savedViews = ((activeWorkspaceObj?.companyProfile?.inboxViews as SavedInboxView[] | undefined) ?? []);

  const saveViewsMutation = useMutation({
    mutationFn: (views: SavedInboxView[]) => {
      if (!activeWorkspaceObj) throw new Error('No workspace');
      return api.patch(`/workspaces/${activeWorkspaceObj.id}`, {
        companyProfile: { ...(activeWorkspaceObj.companyProfile ?? {}), inboxViews: views },
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['inbox-workspaces', activeOrgId] });
      setCreateViewOpen(false);
      setNewViewName('');
      pushToast({ title: 'Saved inbox view', variant: 'success' });
    },
  });

  const listQuery = useQuery({
    queryKey: ['conversations', activeOrgId, activeWorkspaceId, apiView, search, channelFilter],
    queryFn: () => {
      const params = new URLSearchParams({ view: apiView });
      if (search.trim()) params.set('search', search.trim());
      if (channelFilter) params.set('channel', channelFilter);
      return api.get<ConversationListItem[]>(`/conversations?${params.toString()}`);
    },
    enabled: Boolean(activeOrgId),
  });

  // Client-side refinement for segmented pills, date range, and secondary folders
  const filteredConversations = useMemo(() => {
    const items = listQuery.data ?? [];
    const now = Date.now();
    return items.filter((c) => {
      if (folder === 'failed_sends' || folder === 'promotions' || folder === 'marketing' || folder === 'spam' || folder === 'trash') {
        return false;
      }
      if (folder === 'sent' && c.latestMessage?.direction !== 'OUTBOUND') {
        return false;
      }
      if (folder === 'escalated' && c.priority !== 'HIGH' && c.priority !== 'URGENT') {
        return false;
      }
      if (unreadOnly && c.unreadCount === 0) {
        return false;
      }
      if (categoryGroup !== 'all') {
        const intent = c.intent ?? 'UNKNOWN';
        const isPos = ['INTERESTED', 'MEETING_REQUEST', 'REQUESTING_PRICING', 'REQUESTING_INFO', 'TECHNICAL_QUESTION', 'PARTNERSHIP_INQUIRY', 'EXISTING_CUSTOMER'].includes(intent);
        const isNeg = ['NOT_INTERESTED', 'UNSUBSCRIBE', 'COMPLAINT'].includes(intent);
        const isAuto = intent === 'OUT_OF_OFFICE';
        if (categoryGroup === 'positive' && !isPos) return false;
        if (categoryGroup === 'negative' && !isNeg) return false;
        if (categoryGroup === 'automated' && !isAuto) return false;
        if (categoryGroup === 'other' && (isPos || isNeg || isAuto)) return false;
      }
      if (replyFilter === 'needs_reply') {
        const needs =
          c.unreadCount > 0 ||
          c.status === 'WAITING_FOR_TEAM' ||
          c.latestMessage?.direction === 'INBOUND';
        if (!needs) return false;
      }
      if (replyFilter === 'waiting_on_lead') {
        const waiting =
          c.status === 'WAITING_FOR_CUSTOMER' || c.latestMessage?.direction === 'OUTBOUND';
        if (!waiting) return false;
      }
      if (timeFilter !== 'any' && c.lastMessageAt) {
        const ageMs = now - new Date(c.lastMessageAt).getTime();
        if (timeFilter === 'today' && ageMs > 24 * 60 * 60 * 1000) return false;
        if (timeFilter === '7d' && ageMs > 7 * 24 * 60 * 60 * 1000) return false;
        if (timeFilter === '30d' && ageMs > 30 * 24 * 60 * 60 * 1000) return false;
      }
      return true;
    });
  }, [listQuery.data, folder, replyFilter, timeFilter, unreadOnly, categoryGroup]);

  const activeConversationId =
    selectedId && filteredConversations.some((c) => c.id === selectedId)
      ? selectedId
      : filteredConversations[0]?.id ?? null;

  const detailQuery = useQuery({
    queryKey: ['conversation', activeConversationId],
    queryFn: () => api.get<ConversationDetail>(`/conversations/${activeConversationId}`),
    enabled: Boolean(activeConversationId),
  });

  const approvalsQuery = useQuery({
    queryKey: ['inbox-pending-approvals', activeOrgId, activeWorkspaceId],
    queryFn: () =>
      api.get<Array<{ id: string; proposedReply: string; conversation: { id: string }; agent: { name: string } | null }>>(
        '/ai/approvals?status=PENDING'
      ),
    enabled: Boolean(activeOrgId),
  });

  const activePendingApproval = (approvalsQuery.data ?? []).find(
    (a) => a.conversation.id === activeConversationId
  );

  const approveReplyMutation = useMutation({
    mutationFn: ({ id, action, editedReply }: { id: string; action: 'approve' | 'reject'; editedReply?: string }) =>
      api.post(`/ai/approvals/${id}/${action}`, editedReply ? { editedReply } : { reason: 'Rejected in Inbox' }),
    onSuccess: (_res, vars) => {
      queryClient.invalidateQueries({ queryKey: ['inbox-pending-approvals'] });
      queryClient.invalidateQueries({ queryKey: ['conversation', activeConversationId] });
      queryClient.invalidateQueries({ queryKey: ['conversations'] });
      pushToast({
        title: vars.action === 'approve' ? 'AI draft approved' : 'AI draft rejected',
        variant: vars.action === 'approve' ? 'success' : 'default',
      });
    },
  });

  const teamQuery = useQuery({
    queryKey: ['team', activeOrgId],
    queryFn: () =>
      api.get<{ members: Array<{ user: { id: string; fullName: string; email: string } }> }>('/team'),
    enabled: Boolean(activeOrgId),
  });

  const contactsQuery = useQuery({
    queryKey: ['contacts', activeOrgId, activeWorkspaceId, 'inbox-modal'],
    queryFn: () =>
      api.get<Array<{ id: string; firstName: string; lastName: string | null; email: string }>>(
        '/contacts?limit=100'
      ),
    enabled: newConvOpen,
  });

  // One key per draft: a double-click or a retry of the same text never sends twice.
  const sendKey = useMemo(() => crypto.randomUUID(), [activeConversationId, draftText]);
  const sendMessageMutation = useMutation({
    mutationFn: () => {
      if (composerMode === 'note') {
        return api.post<{ deliveryStatus?: string }>(`/conversations/${activeConversationId}/notes`, { content: draftText });
      }
      return api.post<{ deliveryStatus?: string }>(`/conversations/${activeConversationId}/messages`, {
        bodyText: draftText,
        direction: composerMode === 'inbound' ? 'INBOUND' : 'OUTBOUND',
        idempotencyKey: sendKey,
      });
    },
    onSuccess: (data) => {
      setDraftText('');
      queryClient.invalidateQueries({ queryKey: ['conversation', activeConversationId] });
      queryClient.invalidateQueries({ queryKey: ['conversations'] });
      const unconfirmed = composerMode === 'reply' && data?.deliveryStatus !== 'SENT' && data?.deliveryStatus !== 'DELIVERED';
      pushToast(
        unconfirmed
          ? {
              title: 'Delivery not confirmed',
              description: 'The provider may have sent it. Check the Sent folder before sending again.',
              variant: 'warning',
            }
          : {
              title:
                composerMode === 'note'
                  ? 'Internal note added'
                  : composerMode === 'inbound'
                    ? 'Inbound message recorded'
                    : 'Message sent',
              variant: 'success',
            }
      );
    },
    onError: (err) => {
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

  const updateConvMutation = useMutation({
    mutationFn: (payload: Record<string, unknown>) =>
      api.patch(`/conversations/${activeConversationId}`, payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['conversation', activeConversationId] });
      queryClient.invalidateQueries({ queryKey: ['conversations'] });
    },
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
      }>('/ai/replies/generate', { conversationId: activeConversationId }),
    onSuccess: (res) => {
      setAiDraftError(null);
      setDraftText(res.draft.draftText);
      setComposerMode('reply');
      queryClient.invalidateQueries({ queryKey: ['conversation', activeConversationId] });
      queryClient.invalidateQueries({ queryKey: ['conversations'] });
      pushToast({
        title: `AI Reply generated (${res.autonomousOutcome.replace(/_/g, ' ')})`,
        variant: 'success',
      });
    },
    onError: (err) => {
      const msg =
        err instanceof ApiClientError
          ? err.message
          : 'Configure an AI provider in Settings -> BYOK / AI first.';
      setAiDraftError(msg);
      pushToast({
        title: 'AI reply generation failed',
        description: msg,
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

  return (
    <div className="h-[calc(100vh-3.5rem)] flex bg-white overflow-hidden">
      {/* ==================== LEFT INBOX FOLDER RAIL ==================== */}
      <aside className="hidden xl:flex flex-col w-[212px] shrink-0 border-r border-[#E5E7EB] bg-[#FAFAFA]">
        {/* Primary Folders */}
        <div className="p-2.5 space-y-0.5">
          {PRIMARY_FOLDERS.map((item) => {
            const Icon = item.icon;
            const active = folder === item.id && !activeLabel;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setFolder(item.id);
                  setActiveLabel(null);
                }}
                className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-[13px] transition-colors ${
                  active
                    ? 'bg-white text-[#111827] font-semibold border border-[#E5E7EB] shadow-[0_1px_2px_rgba(16,24,40,0.03)]'
                    : 'text-[#4B5563] font-medium hover:bg-[#F1F3F6] hover:text-[#111827] border border-transparent'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0 text-[#4B5563]" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </div>

        {/* Labels Section */}
        <div className="px-3.5 pt-4 pb-3 flex-1 overflow-y-auto">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[11px] font-semibold text-[#6B7280]">Labels</span>
            <button
              type="button"
              onClick={() => setAddingLabel((v) => !v)}
              aria-label="Add label"
              className="text-[#6B7280] hover:text-[#111827] p-0.5 rounded transition-colors"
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
                className="flex-1 min-w-0 h-7 rounded-md border border-[#E5E7EB] bg-white px-2 text-xs text-[#111827] focus:outline-none focus:border-[#111827]"
              />
              <button
                type="button"
                onClick={handleSaveNewLabel}
                className="h-7 px-2 rounded-md bg-[#111827] text-white text-[11px] font-medium"
              >
                Add
              </button>
            </div>
          )}

          {labels.length > 0 && (
            <div className="space-y-0.5 mb-2">
              {labels.map((lbl) => (
                <button
                  key={lbl}
                  type="button"
                  onClick={() => setActiveLabel(activeLabel === lbl ? null : lbl)}
                  className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-xs transition-colors ${
                    activeLabel === lbl
                      ? 'bg-white border border-[#E5E7EB] text-[#111827] font-semibold'
                      : 'text-[#4B5563] hover:bg-[#F1F3F6]'
                  }`}
                >
                  <Tag className="h-3.5 w-3.5 text-[#6B7280]" />
                  <span className="truncate">{lbl}</span>
                </button>
              ))}
            </div>
          )}

          <button
            type="button"
            onClick={() => setAddingLabel(true)}
            className="flex items-center gap-2 px-1 py-1.5 text-xs text-[#6B7280] hover:text-[#374151] transition-colors"
          >
            <span className="h-4 w-4 rounded-full border border-dashed border-[#D1D5DB] flex items-center justify-center">
              <Plus className="h-2.5 w-2.5" />
            </span>
            New label
          </button>
        </div>

        {/* Secondary Bottom Folders */}
        <div className="border-t border-[#E5E7EB] p-2.5 space-y-0.5">
          {SECONDARY_FOLDERS.map((item) => {
            const Icon = item.icon;
            const active = folder === item.id && !activeLabel;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setFolder(item.id);
                  setActiveLabel(null);
                }}
                className={`w-full flex items-center gap-2.5 px-3 py-1.5 rounded-lg text-[13px] transition-colors ${
                  active
                    ? 'bg-white text-[#111827] font-semibold border border-[#E5E7EB]'
                    : 'text-[#6B7280] font-medium hover:bg-[#F1F3F6] hover:text-[#111827] border border-transparent'
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0 text-[#6B7280]" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </div>
      </aside>

      {/* ==================== RIGHT MAIN INBOX AREA ==================== */}
      <div className="flex-1 flex flex-col min-w-0 bg-white">
        <h1 className="sr-only">Inbox</h1>
        {/* Top Action Toolbar */}
        <div className="px-4 py-2.5 border-b border-[#EFEFF2] flex flex-wrap items-center justify-between gap-2.5 bg-white">
          <div className="flex flex-wrap items-center gap-2 flex-1 min-w-0">
            {/* D18: the folder rail is hidden below md, so folders move into a menu there. */}
            <select
              aria-label="Folder"
              value={folder}
              onChange={(e) => {
                setFolder(e.target.value as PrimaryFolder);
                setActiveLabel(null);
                setSelectedId(null);
              }}
              className="xl:hidden h-9 rounded-xl border border-[#E5E7EB] bg-white px-2 text-xs font-medium text-[#111827]"
            >
              {PRIMARY_FOLDERS.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.label}
                </option>
              ))}
            </select>
            {/* Search Input with "/" hint + Filters */}
            <div className="flex items-center h-9 w-full sm:w-auto sm:flex-1 sm:min-w-[200px] max-w-[360px] rounded-xl border border-[#E5E7EB] bg-[#FAFAFB] px-3 gap-2 focus-within:bg-white focus-within:border-[#111827] transition-colors">
              <Search className="h-4 w-4 text-[#6B7280] shrink-0" />
              <input
                ref={searchRef}
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search messages..."
                aria-label="Search messages"
                className="flex-1 min-w-0 bg-transparent text-xs text-[#111827] placeholder:text-[#6B7280] focus:outline-none"
              />
              <kbd className="hidden sm:inline-flex items-center justify-center h-5 w-5 rounded border border-[#E5E7EB] bg-white text-[10px] font-mono text-[#6B7280]">
                /
              </kbd>
              <button
                type="button"
                onClick={() => setShowFiltersBar((v) => !v)}
                className={`inline-flex items-center gap-1 text-xs font-medium pl-2 border-l border-[#E5E7EB] transition-colors ${
                  showFiltersBar ? 'text-[#111827]' : 'text-[#4B5563] hover:text-[#111827]'
                }`}
              >
                <span>Filters</span>
                <SlidersHorizontal className="h-3.5 w-3.5" />
              </button>
            </div>

            {/* Segmented Reply Filter */}
            <div className="inline-flex items-center rounded-xl bg-[#F3F4F6] p-0.5 text-xs max-w-full overflow-x-auto">
              {[
                { id: 'all' as const, label: 'All' },
                { id: 'needs_reply' as const, label: 'Needs reply' },
                { id: 'waiting_on_lead' as const, label: 'Waiting on lead' },
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setReplyFilter(opt.id)}
                  className={`px-2.5 py-1.5 rounded-lg font-medium transition-colors whitespace-nowrap ${
                    replyFilter === opt.id
                      ? 'bg-white text-[#111827] shadow-sm'
                      : 'text-[#6B7280] hover:text-[#111827]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {/* Date Filter */}
            <div className="relative inline-flex items-center h-9 rounded-xl border border-[#E5E7EB] bg-white px-2.5 gap-1.5">
              <Calendar className="h-3.5 w-3.5 text-[#6B7280]" />
              <select
                aria-label="Time filter"
                value={timeFilter}
                onChange={(e) => setTimeFilter(e.target.value as typeof timeFilter)}
                className="bg-transparent text-xs font-medium text-[#111827] focus:outline-none pr-1"
              >
                <option value="any">Any time</option>
                <option value="today">Today</option>
                <option value="7d">Last 7 days</option>
                <option value="30d">Last 30 days</option>
              </select>
            </div>

            {/* View Imports & New Thread */}
            <button
              type="button"
              onClick={() => setImportsOpen(true)}
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-xl border border-[#E5E7EB] bg-white hover:bg-[#F8F9FB] text-xs font-medium text-[#111827] transition-colors"
            >
              <History className="h-3.5 w-3.5 text-[#4B5563]" />
              <span className="sr-only sm:not-sr-only">View imports</span>
            </button>
            <button
              type="button"
              onClick={() => setNewConvOpen(true)}
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-xl border border-[#E5E7EB] bg-white hover:bg-[#F8F9FB] text-xs font-medium text-[#111827] transition-colors"
            >
              <Plus className="h-3.5 w-3.5 text-[#4B5563]" />
              <span className="sr-only sm:not-sr-only">New thread</span>
            </button>
          </div>

          {/* Right Toolbar Controls: Focus/Split + Utility Icons */}
          <div className="flex items-center gap-1.5 shrink-0">
            <div className="hidden lg:inline-flex items-center rounded-xl bg-[#F3F4F6] p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setLayoutMode('focus')}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg font-medium transition-colors ${
                  layoutMode === 'focus'
                    ? 'bg-white text-[#111827] shadow-sm'
                    : 'text-[#6B7280] hover:text-[#111827]'
                }`}
              >
                <Maximize2 className="h-3 w-3" />
                Focus
              </button>
              <button
                type="button"
                onClick={() => setLayoutMode('split')}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg font-medium transition-colors ${
                  layoutMode === 'split'
                    ? 'bg-white text-[#111827] shadow-sm'
                    : 'text-[#6B7280] hover:text-[#111827]'
                }`}
              >
                <Columns2 className="h-3 w-3" />
                Split
              </button>
            </div>

            <button
              type="button"
              onClick={() => setShortcutsOpen((v) => !v)}
              title="Keyboard shortcuts"
              className="h-8 w-8 rounded-lg text-[#4B5563] hover:bg-[#F3F4F6] hover:text-[#111827] flex items-center justify-center transition-colors"
            >
              <Keyboard className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => listQuery.refetch()}
              title="Refresh inbox"
              className="h-8 w-8 rounded-lg text-[#4B5563] hover:bg-[#F3F4F6] hover:text-[#111827] flex items-center justify-center transition-colors"
            >
              <RefreshCw
                className={`h-4 w-4 ${listQuery.isFetching ? 'animate-spin' : ''}`}
              />
            </button>
            <button
              type="button"
              onClick={() => navigate('/app/integrations')}
              title="Channel settings"
              className="h-8 w-8 rounded-lg text-[#4B5563] hover:bg-[#F3F4F6] hover:text-[#111827] flex items-center justify-center transition-colors"
            >
              <MoreHorizontal className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Optional Expanded Filter Strip */}
        {showFiltersBar && (
          <div className="px-4 py-2.5 border-b border-[#EFEFF2] bg-[#FAFAFB] flex flex-wrap items-center gap-2 text-xs">
            <span className="text-[#6B7280] font-medium">Category:</span>
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'positive', label: 'Positive' },
                { id: 'other', label: 'Other' },
                { id: 'negative', label: 'Negative' },
                { id: 'automated', label: 'Automated / OOO' },
              ] as const
            ).map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => setCategoryGroup(cat.id)}
                className={`px-2.5 py-1 rounded-full border transition-colors ${
                  categoryGroup === cat.id
                    ? 'bg-[#111827] text-white border-[#111827]'
                    : 'bg-white text-[#4B5563] border-[#E5E7EB] hover:border-[#D1D5DB]'
                }`}
              >
                {cat.label}
              </button>
            ))}
            <label className="inline-flex items-center gap-1.5 ml-2 text-xs text-[#374151] cursor-pointer">
              <input
                type="checkbox"
                checked={unreadOnly}
                onChange={(e) => setUnreadOnly(e.target.checked)}
              />
              Unread only
            </label>
            {agentFilterId && <Badge variant="brand">Agent scoped</Badge>}
            {(search || channelFilter || replyFilter !== 'all' || timeFilter !== 'any' || unreadOnly || categoryGroup !== 'all') && (
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  setChannelFilter('');
                  setReplyFilter('all');
                  setCategoryGroup('all');
                  setUnreadOnly(false);
                  setTimeFilter('any');
                  setFolder('all');
                  setActiveSavedViewId(null);
                }}
                className="ml-auto text-xs font-medium text-[#111827] hover:underline"
              >
                Reset filters
              </button>
            )}
          </div>
        )}

        {/* Channel Tab Bar */}
        <div className="px-4 border-b border-[#E5E7EB] flex items-center justify-between gap-3 bg-white">
          <div className="flex items-center">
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
                  className={`relative px-4 py-2.5 text-xs font-medium flex items-center gap-1.5 border-r border-[#F1F3F6] transition-colors ${
                    active
                      ? 'text-[#111827] font-semibold bg-white'
                      : 'text-[#6B7280] hover:text-[#111827] hover:bg-[#FAFAFB]'
                  }`}
                >
                  {active && (
                    <span className="absolute top-0 inset-x-0 h-[2px] bg-[#111827]" />
                  )}
                  {tab.icon === 'all' && (
                    <span className="inline-flex items-center gap-1">
                      <Mail className="h-3.5 w-3.5 text-[#374151]" />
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
            {savedViews.map((sv) => {
              const active = activeSavedViewId === sv.id;
              return (
                <button
                  key={sv.id}
                  type="button"
                  onClick={() => {
                    setActiveSavedViewId(sv.id);
                    setChannelFilter(sv.channel);
                    setReplyFilter(sv.replyFilter);
                    setCategoryGroup(sv.categoryGroup);
                  }}
                  className={`px-3 py-2.5 text-xs font-medium border-r border-[#F1F3F6] ${
                    active ? 'text-[#141414] font-semibold bg-[#FCFCFC]' : 'text-[#6B7280] hover:text-[#111827]'
                  }`}
                >
                  {sv.name}
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => setCreateViewOpen(true)}
              title="Save current filter as custom view"
              className="px-3 py-2.5 text-xs font-medium text-[#6B7280] hover:text-[#111827] hover:bg-[#FAFAFB] inline-flex items-center gap-1 transition-colors"
            >
              <Plus className="h-3.5 w-3.5" /> Create view
            </button>
          </div>

          {/* Right Quick Filter Pills */}
          <div className="hidden sm:flex items-center gap-2 py-1.5">
            <button
              type="button"
              onClick={() =>
                setFolder(folder === 'pending_approvals' ? 'all' : 'pending_approvals')
              }
              className={`inline-flex items-center gap-1.5 h-7 px-3 rounded-full border text-xs font-medium transition-colors ${
                folder === 'pending_approvals'
                  ? 'border-[#111827] bg-[#111827] text-white'
                  : 'border-[#E5E7EB] bg-white text-[#374151] hover:bg-[#F8F9FB]'
              }`}
            >
              <Clock className="h-3 w-3" />
              Pending approval
            </button>
            <button
              type="button"
              onClick={() => setFolder(folder === 'escalated' ? 'all' : 'escalated')}
              className={`inline-flex items-center gap-1.5 h-7 px-3 rounded-full border text-xs font-medium transition-colors ${
                folder === 'escalated'
                  ? 'border-[#111827] bg-[#111827] text-white'
                  : 'border-[#E5E7EB] bg-white text-[#374151] hover:bg-[#F8F9FB]'
              }`}
            >
              <Hand className="h-3 w-3" />
              Escalated
            </button>
          </div>
        </div>

        {/* ==================== MAIN CONVERSATION BODY ==================== */}
        {listQuery.isLoading ? (
          <div className="flex-1 p-6 space-y-3">
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-16 w-full" />
          </div>
        ) : filteredConversations.length === 0 ? (
          /* Clean Empty State matching screenshot */
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
            <Mail className="h-10 w-10 text-[#6B7280] stroke-[1.5] mb-3" />
            <p className="text-sm font-medium text-[#6B7280]">No conversations found</p>
          </div>
        ) : (
          <div className="flex-1 flex min-h-0 overflow-hidden">
            {/* Thread List Pane */}
            <div
              className={`${
                selectedId ? (layoutMode === 'focus' ? 'hidden' : 'hidden lg:flex') : 'flex'
              } flex-col ${
                layoutMode === 'split' ? 'w-full lg:w-[340px] border-r border-[#E5E7EB]' : 'w-full'
              } overflow-y-auto shrink-0`}
            >
              {filteredConversations.map((c) => {
                const isSelected = c.id === activeConversationId;
                const fullName = `${c.contact.firstName} ${c.contact.lastName ?? ''}`.trim();
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setSelectedId(c.id)}
                    className={`w-full text-left px-4 py-3.5 border-b border-[#F1F3F6] transition-colors ${
                      isSelected ? 'bg-[#F8F9FB]' : 'hover:bg-[#FAFAFB]'
                    }`}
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
                                ? 'font-bold text-[#111827]'
                                : 'font-semibold text-[#111827]'
                            }`}
                          >
                            {fullName}
                          </span>
                          <span className="text-[10px] text-[#6B7280] shrink-0">
                            {c.lastMessageAt
                              ? new Date(c.lastMessageAt).toLocaleDateString()
                              : ''}
                          </span>
                        </div>
                        <p className="text-[11px] text-[#6B7280] truncate">
                          {c.contact.company ?? c.contact.email}
                        </p>
                        <p className="text-xs text-[#4B5563] line-clamp-1 mt-1">
                          {c.latestMessage?.bodyText ?? c.subject ?? 'No messages yet'}
                        </p>
                        <div className="flex items-center justify-between gap-2 mt-2">
                          <span className="inline-flex items-center gap-1 text-[10px] uppercase tracking-wider text-[#6B7280]">
                            <Mail className="h-3 w-3" /> {c.channel}
                          </span>
                          <div className="flex items-center gap-1.5">
                            {c.unreadCount > 0 && (
                              <span className="h-2 w-2 rounded-full bg-[#111827]" />
                            )}
                            <StatusBadge status={c.status} />
                          </div>
                        </div>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Reading & Reply Pane */}
            {detail && (layoutMode === 'split' || selectedId) && (
              <div
                className={`${
                  layoutMode === 'split' && !selectedId ? 'hidden lg:flex' : 'flex'
                } flex-1 flex-col min-w-0 overflow-hidden bg-white`}
              >
                {/* Thread Header */}
                <div className="px-5 py-3 border-b border-[#E5E7EB] flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    {(layoutMode === 'focus' || selectedId) && (
                      <button
                        type="button"
                        onClick={() => setSelectedId(null)}
                        aria-label="Back to conversations"
                        className={`p-1.5 rounded-lg text-[#6B7280] hover:bg-[#F3F4F6] ${layoutMode === 'split' ? 'lg:hidden' : ''}`}
                      >
                        <ArrowLeft className="h-4 w-4" />
                      </button>
                    )}
                    <ContactAvatar
                      firstName={detail.contact.firstName}
                      lastName={detail.contact.lastName}
                      size="sm"
                    />
                    <div className="min-w-0">
                      <h2 className="text-sm font-semibold text-[#111827] truncate">
                        {detail.subject ??
                          `${detail.contact.firstName} ${detail.contact.lastName ?? ''}`}
                      </h2>
                      <p className="text-[11px] text-[#6B7280] truncate">
                        {detail.contact.email ?? detail.contact.phone ?? 'No email'} · {detail.channel.toUpperCase()}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 flex-wrap">
                    <select
                      aria-label="Conversation status"
                      value={detail.status}
                      onChange={(e) => updateConvMutation.mutate({ status: e.target.value })}
                      className="h-8 rounded-lg border border-[#E5E7EB] bg-white px-2 text-xs text-[#374151]"
                    >
                      {LIFECYCLE_STATUSES.map((s) => (
                        <option key={s} value={s}>
                          {s.replace(/_/g, ' ')}
                        </option>
                      ))}
                    </select>
                    <UserAssignmentDropdown
                      members={teamMembers}
                      value={detail.assignedToId}
                      onChange={(uid) => assignMutation.mutate(uid)}
                    />
                      <Button
                        size="sm"
                        variant="ghost"
                        title="Escalate for human takeover"
                        onClick={() => {
                          updateConvMutation.mutate({ priority: 'HIGH', status: 'WAITING_FOR_TEAM' });
                          pushToast({ title: 'Escalated to human team', variant: 'warning' });
                        }}
                      >
                        <Hand className="h-3.5 w-3.5" /> Takeover
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() =>
                          updateConvMutation.mutate({
                            status: detail.status === 'ARCHIVED' ? 'OPEN' : 'ARCHIVED',
                          })
                        }
                      >
                        <Archive className="h-3.5 w-3.5" />
                      </Button>
                  </div>
                </div>

                {/* Messages + Right Details Split */}
                <div className="flex-1 flex min-h-0 overflow-hidden">
                  {/* Message Stream + Composer */}
                  <div className="flex-1 flex flex-col min-w-0">
                    <div className="flex-1 overflow-y-auto p-5 space-y-3">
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

                      {activePendingApproval && (
                        <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5 space-y-2.5 text-xs">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-semibold text-emerald-900 flex items-center gap-1.5">
                              <Bot className="h-3.5 w-3.5" />
                              Pending AI Approval ({activePendingApproval.agent?.name ?? 'Inbox Agent'})
                            </span>
                            <div className="flex items-center gap-1.5">
                              <Button
                                size="sm"
                                onClick={() =>
                                  approveReplyMutation.mutate({
                                    id: activePendingApproval.id,
                                    action: 'approve',
                                  })
                                }
                              >
                                Approve
                              </Button>
                              <Button
                                size="sm"
                                variant="secondary"
                                onClick={() => {
                                  setDraftText(activePendingApproval.proposedReply);
                                  setComposerMode('reply');
                                }}
                              >
                                Edit in composer
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() =>
                                  approveReplyMutation.mutate({
                                    id: activePendingApproval.id,
                                    action: 'reject',
                                  })
                                }
                              >
                                Reject
                              </Button>
                            </div>
                          </div>
                          <p className="text-[#141414] whitespace-pre-wrap leading-relaxed bg-white/80 rounded-lg p-2.5 border border-emerald-100">
                            {activePendingApproval.proposedReply}
                          </p>
                        </div>
                      )}

                      {detail.messages.map((m) => {
                        const isOutbound = m.direction === 'OUTBOUND';
                        return (
                          <div
                            key={m.id}
                            className={`flex ${isOutbound ? 'justify-end' : 'justify-start'}`}
                          >
                            <div
                              className={`max-w-[78%] rounded-2xl px-4 py-3 text-xs leading-relaxed ${
                                isOutbound
                                  ? 'bg-[#111827] text-white'
                                  : 'bg-[#F3F4F6] text-[#111827]'
                              }`}
                            >
                              <p className="whitespace-pre-wrap">{m.bodyText}</p>
                              <div
                                className={`mt-1.5 flex items-center gap-2 text-[10px] ${
                                  isOutbound ? 'text-white/70' : 'text-[#6B7280]'
                                }`}
                              >
                                <span>{new Date(m.sentAt).toLocaleString()}</span>
                                {isOutbound && (
                                  <span className="inline-flex items-center gap-0.5">
                                    <CheckCheck className="h-3 w-3" /> {m.deliveryStatus}
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>
                        );
                      })}

                      {detail.internalNotes.map((n) => (
                        <div
                          key={n.id}
                          className="rounded-xl border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 text-xs"
                        >
                          <div className="flex items-center justify-between text-[10px] text-amber-800 mb-1">
                            <span className="font-semibold inline-flex items-center gap-1">
                              <StickyNote className="h-3 w-3" /> Internal note · {n.author.fullName}
                            </span>
                            <span>{new Date(n.createdAt).toLocaleString()}</span>
                          </div>
                          <p className="text-[#374151] whitespace-pre-wrap">{n.content}</p>
                        </div>
                      ))}
                    </div>

                    {/* Composer */}
                    <div className="border-t border-[#E5E7EB] p-4 space-y-2.5 bg-[#FAFAFB]">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div className="inline-flex items-center gap-1 bg-[#EFEFF2] p-0.5 rounded-lg text-xs">
                          {(
                            [
                              { id: 'reply', label: 'Reply' },
                              { id: 'note', label: 'Internal Note' },
                              { id: 'inbound', label: 'Log Inbound' },
                            ] as const
                          ).map((mode) => (
                            <button
                              key={mode.id}
                              type="button"
                              onClick={() => setComposerMode(mode.id)}
                              className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                                composerMode === mode.id
                                  ? 'bg-white text-[#111827] shadow-sm'
                                  : 'text-[#6B7280] hover:text-[#111827]'
                              }`}
                            >
                              {mode.label}
                            </button>
                          ))}
                        </div>

                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={aiAvailabilityQuery.data?.configured === false}
                          title={
                            aiAvailabilityQuery.data?.configured === false
                              ? aiAvailabilityQuery.data.reason ?? 'Configure an AI provider in Settings -> BYOK first'
                              : 'Generate an AI reply draft'
                          }
                          loading={generateAiReplyMutation.isPending}
                          onClick={() => generateAiReplyMutation.mutate()}
                        >
                          <Bot className="h-3.5 w-3.5" /> Draft AI Reply
                        </Button>
                      </div>

                      {(aiDraftError || aiAvailabilityQuery.data?.configured === false) && (
                        <div
                          role="alert"
                          className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-900 flex flex-wrap items-center justify-between gap-2"
                        >
                          <span>
                            {aiDraftError ?? aiAvailabilityQuery.data?.reason ?? 'AI drafting unavailable until an AI provider key is configured.'}
                          </span>
                          <button
                            type="button"
                            onClick={() => navigate('/app/settings?tab=byok')}
                            className="font-semibold underline hover:text-amber-950"
                          >
                            Configure AI Provider
                          </button>
                        </div>
                      )}

                      <div className="flex items-end gap-2">
                        <textarea
                          aria-label="Reply"
                          rows={3}
                          value={draftText}
                          onChange={(e) => setDraftText(e.target.value)}
                          placeholder={
                            composerMode === 'note'
                              ? 'Add an internal note visible only to your team...'
                              : composerMode === 'inbound'
                                ? 'Paste or log an inbound customer message...'
                                : 'Write your reply...'
                          }
                          className="flex-1 rounded-xl border border-[#E5E7EB] bg-white px-3 py-2 text-xs text-[#111827] placeholder:text-[#6B7280] focus:outline-none focus:border-[#111827] resize-none"
                        />
                        {pendingSendSeconds !== null ? (
                          <div className="flex items-center gap-2">
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() => {
                                if (sendTimerRef.current) window.clearInterval(sendTimerRef.current);
                                setPendingSendSeconds(null);
                              }}
                            >
                              Undo ({pendingSendSeconds}s)
                            </Button>
                            <Button
                              size="sm"
                              onClick={() => {
                                if (sendTimerRef.current) window.clearInterval(sendTimerRef.current);
                                setPendingSendSeconds(null);
                                sendMessageMutation.mutate();
                              }}
                            >
                              Send now
                            </Button>
                          </div>
                        ) : (
                          <Button
                            size="sm"
                            disabled={!draftText.trim() || sendMessageMutation.isPending}
                            onClick={() => {
                              if (composerMode !== 'reply') {
                                sendMessageMutation.mutate();
                                return;
                              }
                              setPendingSendSeconds(5);
                              let remaining = 5;
                              if (sendTimerRef.current) window.clearInterval(sendTimerRef.current);
                              sendTimerRef.current = window.setInterval(() => {
                                remaining -= 1;
                                if (remaining <= 0) {
                                  if (sendTimerRef.current) window.clearInterval(sendTimerRef.current);
                                  setPendingSendSeconds(null);
                                  sendMessageMutation.mutate();
                                } else {
                                  setPendingSendSeconds(remaining);
                                }
                              }, 1000);
                            }}
                          >
                            <Send className="h-3.5 w-3.5" />
                          </Button>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Contact & Activity Side Panel (desktop xl) */}
                  <div className="hidden xl:flex flex-col w-[280px] border-l border-[#E5E7EB] p-4 overflow-y-auto space-y-5 bg-[#FAFAFB]">
                    <div>
                      <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[#6B7280] mb-2">
                        Contact
                      </h3>
                      <p className="text-xs font-semibold text-[#111827]">
                        {detail.contact.firstName} {detail.contact.lastName ?? ''}
                      </p>
                      <p className="text-[11px] text-[#6B7280]">{detail.contact.email ?? detail.contact.phone ?? '—'}</p>
                      {detail.contact.company && (
                        <p className="text-[11px] text-[#4B5563] mt-1">
                          {detail.contact.jobTitle ? `${detail.contact.jobTitle} · ` : ''}
                          {detail.contact.company}
                        </p>
                      )}
                      {detail.contact.leads[0] && (
                        <Link
                          to={`/app/leads/${detail.contact.leads[0].id}`}
                          className="inline-flex items-center gap-1 mt-2 text-xs font-medium text-[#111827] hover:underline"
                        >
                          Open Lead Profile (Score {detail.contact.leads[0].score})
                        </Link>
                      )}
                    </div>

                    <div>
                      <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[#6B7280] mb-2">
                        Tags
                      </h3>
                      <TagSelector
                        tags={detail.tags}
                        onChange={(tags) => updateConvMutation.mutate({ tags })}
                      />
                    </div>

                    <div>
                      <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[#6B7280] mb-2">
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

      {/* Keyboard Shortcuts Modal */}
      {shortcutsOpen && (
        <DialogOverlay onClose={() => setShortcutsOpen(false)} className="fixed inset-0 z-50 bg-black/35 flex items-center justify-center p-4">
          <Card className="w-full max-w-sm p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[#111827]">Inbox Shortcuts</h3>
              <button
                type="button"
                onClick={() => setShortcutsOpen(false)}
                className="text-[#6B7280] hover:text-[#111827]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-[#4B5563]">Focus search</span>
                <kbd className="px-2 py-0.5 rounded border border-[#E5E7EB] font-mono">/</kbd>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[#4B5563]">Command palette</span>
                <kbd className="px-2 py-0.5 rounded border border-[#E5E7EB] font-mono">⌘K</kbd>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[#4B5563]">Close popovers</span>
                <kbd className="px-2 py-0.5 rounded border border-[#E5E7EB] font-mono">Esc</kbd>
              </div>
            </div>
          </Card>
        </DialogOverlay>
      )}

      {/* View Imports Modal */}
      {importsOpen && (
        <DialogOverlay onClose={() => setImportsOpen(false)} className="fixed inset-0 z-50 bg-black/35 flex items-center justify-center p-4">
          <Card className="w-full max-w-md p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[#141414]">Lead Imports</h3>
              <button type="button" onClick={() => setImportsOpen(false)} className="text-[#666666]">
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-xs text-[#666666] leading-relaxed">
              Import CSV prospect lists or review synced leads in Leads CRM. Imported leads appear
              automatically as outbound replies arrive.
            </p>
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="secondary" onClick={() => setImportsOpen(false)}>
                Close
              </Button>
              <Button size="sm" onClick={() => navigate('/app/leads')}>
                Open Leads CRM
              </Button>
            </div>
          </Card>
        </DialogOverlay>
      )}

      {/* Create Saved View Modal */}
      {createViewOpen && (
        <DialogOverlay onClose={() => setCreateViewOpen(false)} className="fixed inset-0 z-50 bg-black/35 flex items-center justify-center p-4">
          <Card className="w-full max-w-sm p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[#141414]">Create Inbox View</h3>
              <button type="button" onClick={() => setCreateViewOpen(false)} className="text-[#666666]">
                <X className="h-4 w-4" />
              </button>
            </div>
            <input
              type="text"
              value={newViewName}
              onChange={(e) => setNewViewName(e.target.value)}
              placeholder="E.g. Warm LinkedIn Replies"
              className="w-full h-9 rounded-lg border border-[#E5E5E5] px-3 text-xs"
            />
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="secondary" onClick={() => setCreateViewOpen(false)}>
                Cancel
              </Button>
              <Button
                size="sm"
                loading={saveViewsMutation.isPending}
                disabled={newViewName.trim().length < 2}
                onClick={() =>
                  saveViewsMutation.mutate([
                    ...savedViews,
                    {
                      id: `${Date.now()}`,
                      name: newViewName.trim(),
                      channel: channelFilter,
                      replyFilter,
                      categoryGroup,
                    },
                  ])
                }
              >
                Save View
              </Button>
            </div>
          </Card>
        </DialogOverlay>
      )}

      {/* New Conversation Modal */}
      {newConvOpen && (
        <DialogOverlay onClose={() => setNewConvOpen(false)} className="fixed inset-0 z-50 bg-black/35 flex items-center justify-center p-4">
          <Card className="w-full max-w-md p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[#111827]">New Conversation</h3>
              <button
                type="button"
                onClick={() => setNewConvOpen(false)}
                className="text-[#6B7280] hover:text-[#111827]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">Contact</label>
                <select
                  value={newConvContactId}
                  onChange={(e) => setNewConvContactId(e.target.value)}
                  className="w-full h-9 rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-xs"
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
                <label className="block text-xs font-medium text-[#374151] mb-1">Channel</label>
                <select
                  value={newConvChannel}
                  onChange={(e) =>
                    setNewConvChannel(e.target.value as typeof newConvChannel)
                  }
                  className="w-full h-9 rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-xs"
                >
                  <option value="email">Email</option>
                  <option value="linkedin">LinkedIn</option>
                  <option value="whatsapp">WhatsApp</option>
                  <option value="webhook">Webhook</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">Subject</label>
                <input
                  type="text"
                  value={newConvSubject}
                  onChange={(e) => setNewConvSubject(e.target.value)}
                  placeholder="Re: Demo request"
                  className="w-full h-9 rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-xs"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#374151] mb-1">
                  Initial Message (optional)
                </label>
                <textarea
                  rows={3}
                  value={newConvBody}
                  onChange={(e) => setNewConvBody(e.target.value)}
                  placeholder="Enter message text..."
                  className="w-full rounded-lg border border-[#E5E7EB] bg-white px-2.5 py-2 text-xs"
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
