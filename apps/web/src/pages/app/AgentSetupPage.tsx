import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  X,
  Sparkles,
  Plus,
  Trash2,
  ChevronLeft,
  ChevronRight,
  Check,
  Loader2,
  Mail,
  Calendar,
  Workflow,
  ShieldCheck,
  Cpu,
  ExternalLink,
  Link2,
  Send,
  Linkedin,
  MessageSquare,
  SlidersHorizontal,
  Save,
  Copy,
  FileUp,
  History,
} from 'lucide-react';
import { api, ApiClientError } from '../../lib/api';
import { useAuthStore } from '../../store/auth';
import { useToastStore } from '../../store/toast';
import { Badge } from '../../components/ui/Primitives';

interface KnowledgeResource {
  id: string;
  type: 'Case study' | 'Video' | 'PDF' | 'Documentation' | 'Pricing guide';
  title: string;
  url: string;
}

type InboundMode = 'cold_email' | 'linkedin' | 'direct_mailbox';
type ReplyLogic = 'only_positive' | 'all_replies' | 'first_positive';
type CategoryAction = 'needs_approval' | 'auto_send';

interface AgentWizardDraft {
  // Step 1: Basics
  agentName: string;
  replyLanguage: string;
  salesStyle: string;
  mainObjective: string;
  customObjective: string;
  companyWebsite: string;
  companyName: string;
  whatCompanyDoes: string;
  whatYouSell: string;
  resources: KnowledgeResource[];
  faqText: string;

  // Step 2: Inbound
  inboundMode: InboundMode;
  selectedOutreachTools: string[];
  connectedChannels: string[];
  inboundScope: 'all_replies' | 'new_leads_only' | 'engaged_only';

  // Step 3: Response
  triggerSubjectKeywords: string;
  triggerCampaignKeywords: string;
  triggerMatchMode: 'any' | 'all';
  stopDomainsOrEmails: string;
  replyLogic: ReplyLogic;
  activeCategories: string[];
  customCategories: string[];
  smartFollowUpEnabled: boolean;
  smartFollowUpSteps: number;
  smartFollowUpDelayDays: number;
  smartFollowUpSkipWeekends: boolean;
  whatsappFallbackEnabled: boolean;
  replyDelayEnabled: boolean;
  replyDelayMinMins: number;
  replyDelayMaxMins: number;
  workingHoursEnabled: boolean;
  workingHoursStart: string;
  workingHoursEnd: string;
  qualifyLeadsBeforeDrafting: boolean;
  emailWritingNote: string;
  linkedinWritingNote: string;
  standingInstructions: string[];
  playbookText: string;
  modelId: string;
  temperature: number;
  maxOutputTokens: number;
  customInstructions: string;

  // Step 4: Calendar
  enableMeetingBooking: boolean;
  calendarMode: 'single' | 'round_robin';
  calendarOfferType: 'suggest_slots' | 'booking_link';
  slotsToOffer: number;
  bookingLink: string;
  meetingDurationMins: number;
  timezone: string;
  ccGuests: string;
  bccGuests: string;
  bookingAlerts: string;
  videoCallOverride: string;

  // Step 5: Workflows
  attachedWorkflowIds: string[];
  autoUpdateCrm: boolean;
  escalateComplaints: boolean;

  // Step 6: Approvals
  executionMode: 'APPROVAL_REQUIRED' | 'SUGGEST_ONLY' | 'AUTONOMOUS';
  approveEverything: boolean;
  categoryApprovals: Record<string, CategoryAction>;
  escalationOverrideEnabled: boolean;
  notifyEmail: boolean;
  notifySlack: boolean;
  notifySmsHandoff: boolean;
  crmPushTarget: 'none' | 'hubspot' | 'gohighlevel' | 'close' | 'attio';
  maxDailyActions: number;
  dailyBudgetUsd: number;
}

const STORAGE_KEY = 'neqtra_inbox_agent_wizard_v2';

const DEFAULT_CATEGORIES = [
  'Interested',
  'Meeting Request',
  'Information Request',
  'Referral',
  'Not Interested',
  'Do Not Contact',
  'Unsubscribe',
];

const APPROVAL_CATEGORIES = [
  'Interested',
  'Meeting Request',
  'Information Request',
  'Referral',
  'Uncategorized',
];

const DEFAULT_DRAFT: AgentWizardDraft = {
  agentName: '',
  replyLanguage: 'English',
  salesStyle: 'B2B professional',
  mainObjective: 'Schedule meetings',
  customObjective: '',
  companyWebsite: '',
  companyName: '',
  whatCompanyDoes: '',
  whatYouSell: '',
  resources: [],
  faqText: '',
  inboundMode: 'cold_email',
  selectedOutreachTools: ['Smartlead', 'Instantly'],
  connectedChannels: ['email'],
  inboundScope: 'all_replies',
  triggerSubjectKeywords: '',
  triggerCampaignKeywords: '',
  triggerMatchMode: 'any',
  stopDomainsOrEmails: '',
  replyLogic: 'only_positive',
  activeCategories: [...DEFAULT_CATEGORIES],
  customCategories: [],
  smartFollowUpEnabled: false,
  smartFollowUpSteps: 3,
  smartFollowUpDelayDays: 3,
  smartFollowUpSkipWeekends: true,
  whatsappFallbackEnabled: false,
  replyDelayEnabled: false,
  replyDelayMinMins: 3,
  replyDelayMaxMins: 12,
  workingHoursEnabled: false,
  workingHoursStart: '09:00',
  workingHoursEnd: '18:00',
  qualifyLeadsBeforeDrafting: false,
  emailWritingNote: '',
  linkedinWritingNote: '',
  standingInstructions: [],
  playbookText: '',
  modelId: '',
  temperature: 0.3,
  maxOutputTokens: 800,
  customInstructions: '',
  enableMeetingBooking: true,
  calendarMode: 'single',
  calendarOfferType: 'suggest_slots',
  slotsToOffer: 2,
  bookingLink: '',
  meetingDurationMins: 30,
  timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
  ccGuests: '',
  bccGuests: '',
  bookingAlerts: '',
  videoCallOverride: '',
  attachedWorkflowIds: [],
  autoUpdateCrm: true,
  escalateComplaints: true,
  executionMode: 'APPROVAL_REQUIRED',
  approveEverything: true,
  categoryApprovals: {
    Interested: 'needs_approval',
    'Meeting Request': 'needs_approval',
    'Information Request': 'needs_approval',
    Referral: 'needs_approval',
    Uncategorized: 'needs_approval',
  },
  escalationOverrideEnabled: true,
  notifyEmail: true,
  notifySlack: false,
  notifySmsHandoff: false,
  crmPushTarget: 'none',
  maxDailyActions: 100,
  dailyBudgetUsd: 10,
};

const STEPS = [
  { id: 1, code: 'STEP 1', label: 'Basics', subtitle: 'Configure the identity, voice, and company knowledge for your inbox agent' },
  { id: 2, code: 'STEP 2', label: 'Inbound', subtitle: 'Choose outbound sequencers, LinkedIn tools, or direct mailboxes' },
  { id: 3, code: 'STEP 3', label: 'Response', subtitle: 'Set triggers, reply behaviour, writing notes, and test drafts' },
  { id: 4, code: 'STEP 4', label: 'Calendar', subtitle: 'Configure meeting booking, round-robin, and slot suggestions' },
  { id: 5, code: 'STEP 5', label: 'Workflows', subtitle: 'Attach automated follow-ups and CRM update rules' },
  { id: 6, code: 'STEP 6', label: 'Approvals', subtitle: 'Set per-category approvals, notifications, and launch your agent' },
] as const;

const LANGUAGES = [
  { label: 'English', code: 'en' },
  { label: 'Spanish', code: 'es' },
  { label: 'French', code: 'fr' },
  { label: 'German', code: 'de' },
  { label: 'Portuguese', code: 'pt' },
  { label: 'Hindi', code: 'hi' },
  { label: 'Dutch', code: 'nl' },
  { label: 'Auto-detect', code: 'auto' },
];

const SALES_STYLES = [
  { label: 'B2B professional', value: 'professional' },
  { label: 'Friendly & casual', value: 'friendly' },
  { label: 'Direct & minimalist', value: 'concise' },
  { label: 'Consultative', value: 'consultative' },
  { label: 'Solution selling', value: 'solution' },
  { label: 'Challenger', value: 'challenger' },
  { label: 'Relationship-based', value: 'relationship' },
  { label: 'Value-based', value: 'value' },
  { label: 'Educational', value: 'educational' },
  { label: 'Aggressive', value: 'persuasive' },
];

const OBJECTIVES = [
  { label: 'Schedule meetings', type: 'MEETING_BOOKING' as const },
  { label: 'Generate leads', type: 'LEAD_QUALIFICATION' as const },
  { label: 'Provide information', type: 'SALES_REPLY' as const },
  { label: 'Automated follow-ups', type: 'FOLLOW_UP' as const },
  { label: 'Custom objective', type: 'CUSTOMER_SUPPORT' as const },
];

const COLD_EMAIL_TOOLS = ['Smartlead', 'Instantly', 'EmailBison', 'ManyReach', 'PlusVibe', 'SendKit'];
const LINKEDIN_TOOLS = ['HeyReach', 'Prosp', 'AimFox', 'Gelee', 'GetSales', 'ReactIn', 'Expandi'];

interface IntegrationConnectionDTO {
  id: string;
  providerKey: string;
  category: string;
  displayName: string;
  status: string;
  accountEmail?: string | null;
}

interface ProviderDTO {
  id: string;
  name: string;
  type: string;
  status: string;
  models: Array<{ id: string; modelKey: string; displayName: string }>;
}

interface WorkflowDTO {
  id: string;
  name: string;
  status: string;
  triggerType: string;
}

interface ExistingAgentResponse {
  id: string;
  name: string;
  description: string | null;
  type: string;
  executionMode: 'APPROVAL_REQUIRED' | 'SUGGEST_ONLY' | 'AUTONOMOUS';
  status: string;
  modelId: string | null;
  dailyBudgetUsd: number;
  configuration: {
    businessPurpose: string | null;
    systemInstructions: string;
    communicationStyle: string;
    supportedLanguages: string[];
    connectedChannels: string[];
    temperature: number;
    maxOutputTokens: number;
    maxDailyActions: number;
    workingHours: Record<string, unknown> | null;
    automationRules: Record<string, unknown> | null;
    escalationRules: Record<string, unknown> | null;
    approvalSettings: Record<string, unknown> | null;
  } | null;
}

interface PlaygroundTestResult {
  reply: string;
  classification: {
    intent: string;
    sentiment: string;
    confidence: number;
    summary: string;
    requires_human_review: boolean;
  };
  leadScore: { score: number; band: string };
  citations: Array<{ documentTitle: string; score: number }>;
  safety: { safeToAutoSend: boolean; flags: string[] };
}

export function AgentSetupPage() {
  const { id: editAgentId } = useParams<{ id: string }>();
  const isEditMode = Boolean(editAgentId);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { activeOrgId, activeWorkspaceId } = useAuthStore();
  const pushToast = useToastStore((s) => s.push);

  const [step, setStep] = useState<number>(1);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [hydratedAgentId, setHydratedAgentId] = useState<string | null>(null);

  const [draft, setDraft] = useState<AgentWizardDraft>(() => {
    if (isEditMode) return DEFAULT_DRAFT;
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) return { ...DEFAULT_DRAFT, ...JSON.parse(saved) };
    } catch {
      // ignore storage errors
    }
    return DEFAULT_DRAFT;
  });

  // Resource, tag & standing instruction inputs
  const [resType, setResType] = useState<KnowledgeResource['type']>('Case study');
  const [resTitle, setResTitle] = useState('');
  const [resUrl, setResUrl] = useState('');
  const [newTagInput, setNewTagInput] = useState('');
  const [newRuleInput, setNewRuleInput] = useState('');
  const [expandedBehaviour, setExpandedBehaviour] = useState<string | null>(null);

  // Step 3 inline playground state
  const [testProspectMsg, setTestProspectMsg] = useState('');
  const [testResult, setTestResult] = useState<PlaygroundTestResult | null>(null);

  // Load existing agent when editing
  const existingAgentQuery = useQuery({
    queryKey: ['ai-agent-detail', editAgentId],
    queryFn: () => api.get<ExistingAgentResponse>(`/ai/agents/${editAgentId}`),
    enabled: Boolean(isEditMode && editAgentId && activeOrgId),
  });

  useEffect(() => {
    const ag = existingAgentQuery.data;
    if (!ag || hydratedAgentId === ag.id) return;

    const cfg = ag.configuration;
    const wh = (cfg?.workingHours ?? {}) as Record<string, unknown>;
    const ar = (cfg?.automationRules ?? {}) as Record<string, unknown>;
    const er = (cfg?.escalationRules ?? {}) as Record<string, unknown>;
    const ap = (cfg?.approvalSettings ?? {}) as Record<string, unknown>;

    const matchedLang = LANGUAGES.find((l) => l.code === cfg?.supportedLanguages?.[0])?.label ?? 'English';
    const matchedStyle =
      SALES_STYLES.find((s) => s.value === cfg?.communicationStyle)?.label ?? 'B2B professional';
    const matchedObj = OBJECTIVES.find((o) => o.type === ag.type)?.label ?? 'Schedule meetings';

    setDraft({
      ...DEFAULT_DRAFT,
      agentName: ag.name,
      replyLanguage: matchedLang,
      salesStyle: matchedStyle,
      mainObjective: matchedObj,
      customObjective: typeof ar.customObjective === 'string' ? ar.customObjective : '',
      companyWebsite: typeof ar.companyWebsite === 'string' ? ar.companyWebsite : '',
      companyName: typeof ar.companyName === 'string' ? ar.companyName : '',
      whatCompanyDoes: typeof ar.whatCompanyDoes === 'string' ? ar.whatCompanyDoes : '',
      whatYouSell: typeof ar.whatYouSell === 'string' ? ar.whatYouSell : '',
      resources: Array.isArray(ar.resources) ? (ar.resources as KnowledgeResource[]) : [],
      faqText: typeof ar.faqText === 'string' ? ar.faqText : '',
      inboundMode: (ar.inboundMode as InboundMode) || 'cold_email',
      selectedOutreachTools: Array.isArray(ar.selectedOutreachTools)
        ? (ar.selectedOutreachTools as string[])
        : DEFAULT_DRAFT.selectedOutreachTools,
      connectedChannels: cfg?.connectedChannels?.length ? cfg.connectedChannels : ['email'],
      inboundScope: (ar.inboundScope as AgentWizardDraft['inboundScope']) || 'all_replies',
      triggerSubjectKeywords: typeof er.triggerSubjectKeywords === 'string' ? er.triggerSubjectKeywords : '',
      triggerCampaignKeywords: typeof er.triggerCampaignKeywords === 'string' ? er.triggerCampaignKeywords : '',
      triggerMatchMode: er.triggerMatchMode === 'all' ? 'all' : 'any',
      stopDomainsOrEmails: typeof er.stopDomainsOrEmails === 'string' ? er.stopDomainsOrEmails : '',
      replyLogic: (ar.replyLogic as ReplyLogic) || 'only_positive',
      activeCategories: Array.isArray(ar.activeCategories)
        ? (ar.activeCategories as string[])
        : DEFAULT_DRAFT.activeCategories,
      customCategories: Array.isArray(ar.customCategories) ? (ar.customCategories as string[]) : [],
      smartFollowUpEnabled: Boolean(ar.smartFollowUpEnabled),
      smartFollowUpSteps: Number(ar.smartFollowUpSteps) || 3,
      smartFollowUpDelayDays: Number(ar.smartFollowUpDelayDays) || 3,
      smartFollowUpSkipWeekends: ar.smartFollowUpSkipWeekends !== false,
      whatsappFallbackEnabled: Boolean(ar.whatsappFallbackEnabled),
      replyDelayEnabled: Boolean(ar.replyDelayEnabled),
      replyDelayMinMins: Number(ar.replyDelayMinMins) || 3,
      replyDelayMaxMins: Number(ar.replyDelayMaxMins) || 12,
      workingHoursEnabled: Boolean(wh.enabled),
      workingHoursStart: typeof wh.start === 'string' ? wh.start : '09:00',
      workingHoursEnd: typeof wh.end === 'string' ? wh.end : '18:00',
      qualifyLeadsBeforeDrafting: Boolean(ar.qualifyLeadsBeforeDrafting),
      emailWritingNote: typeof ar.emailWritingNote === 'string' ? ar.emailWritingNote : '',
      linkedinWritingNote: typeof ar.linkedinWritingNote === 'string' ? ar.linkedinWritingNote : '',
      standingInstructions: Array.isArray(ar.standingInstructions)
        ? (ar.standingInstructions as string[])
        : [],
      playbookText: typeof ar.playbookText === 'string' ? ar.playbookText : '',
      modelId: ag.modelId ?? '',
      temperature: cfg?.temperature ?? 0.3,
      maxOutputTokens: cfg?.maxOutputTokens ?? 800,
      customInstructions: cfg?.systemInstructions ?? '',
      enableMeetingBooking: ar.enableMeetingBooking !== false,
      calendarMode: ar.calendarMode === 'round_robin' ? 'round_robin' : 'single',
      calendarOfferType: ar.calendarOfferType === 'booking_link' ? 'booking_link' : 'suggest_slots',
      slotsToOffer: Number(ar.slotsToOffer) || 2,
      bookingLink: typeof ar.bookingLink === 'string' ? ar.bookingLink : '',
      meetingDurationMins: Number(ar.meetingDurationMins) || 30,
      timezone: typeof wh.timezone === 'string' ? wh.timezone : DEFAULT_DRAFT.timezone,
      ccGuests: typeof ar.ccGuests === 'string' ? ar.ccGuests : '',
      bccGuests: typeof ar.bccGuests === 'string' ? ar.bccGuests : '',
      bookingAlerts: typeof ar.bookingAlerts === 'string' ? ar.bookingAlerts : '',
      videoCallOverride: typeof ar.videoCallOverride === 'string' ? ar.videoCallOverride : '',
      attachedWorkflowIds: Array.isArray(ar.attachedWorkflowIds)
        ? (ar.attachedWorkflowIds as string[])
        : [],
      autoUpdateCrm: ar.autoUpdateCrm !== false,
      escalateComplaints: er.escalateComplaints !== false,
      executionMode: ag.executionMode,
      approveEverything: ap.approveEverything !== false,
      categoryApprovals:
        (ap.categoryApprovals as Record<string, CategoryAction>) ?? DEFAULT_DRAFT.categoryApprovals,
      escalationOverrideEnabled: ap.escalationOverrideEnabled !== false,
      notifyEmail: ap.notifyEmail !== false,
      notifySlack: Boolean(ap.notifySlack),
      notifySmsHandoff: Boolean(ap.notifySmsHandoff),
      crmPushTarget: (ap.crmPushTarget as AgentWizardDraft['crmPushTarget']) || 'none',
      maxDailyActions: cfg?.maxDailyActions ?? 100,
      dailyBudgetUsd: ag.dailyBudgetUsd ?? 10,
    });
    setHydratedAgentId(ag.id);
    setHasUnsavedChanges(false);
  }, [existingAgentQuery.data, hydratedAgentId]);

  useEffect(() => {
    if (isEditMode) return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(draft));
    } catch {
      // ignore storage errors
    }
  }, [draft, isEditMode]);

  const updateDraft = <K extends keyof AgentWizardDraft>(key: K, value: AgentWizardDraft[K]) => {
    setHasUnsavedChanges(true);
    setDraft((prev) => ({ ...prev, [key]: value }));
  };

  // Live backend queries
  const integrationsQuery = useQuery({
    queryKey: ['integrations-list', activeOrgId, activeWorkspaceId],
    queryFn: () => api.get<IntegrationConnectionDTO[]>('/integrations'),
    enabled: Boolean(activeOrgId) && (step === 2 || step === 4),
  });

  const providersQuery = useQuery({
    queryKey: ['ai-providers', activeOrgId],
    queryFn: () => api.get<ProviderDTO[]>('/ai/providers'),
    enabled: Boolean(activeOrgId) && step === 3,
  });

  const workflowsQuery = useQuery({
    queryKey: ['workflows-list', activeOrgId, activeWorkspaceId],
    queryFn: () => api.get<WorkflowDTO[]>('/workflows'),
    enabled: Boolean(activeOrgId) && step === 5,
  });

  const redraftHistoryQuery = useQuery({
    queryKey: ['agent-redraft-history', editAgentId],
    queryFn: () =>
      api.get<
        Array<{
          id: string;
          status: string;
          proposedReply: string;
          editedReply: string | null;
          reviewNote: string | null;
          updatedAt: string;
          conversation: {
            subject: string | null;
            contact: { firstName: string; lastName: string | null; email: string | null };
          };
        }>
      >(`/ai/agents/${editAgentId}/redraft-history`),
    enabled: Boolean(isEditMode && editAgentId && step === 3),
  });

  const extractUrlMutation = useMutation({
    mutationFn: (url: string) =>
      api.post<{
        url: string;
        companyName: string;
        whatCompanyDoes: string;
        whatYouSell: string;
      }>('/knowledge/extract-url', { url }),
    onSuccess: (data) => {
      setDraft((prev) => ({
        ...prev,
        companyWebsite: data.url || prev.companyWebsite,
        companyName: data.companyName || prev.companyName,
        whatCompanyDoes: data.whatCompanyDoes || prev.whatCompanyDoes,
        whatYouSell: data.whatYouSell || prev.whatYouSell,
      }));
      setHasUnsavedChanges(true);
      pushToast({
        title: 'Company details filled from website',
        description: 'Review and edit any field before continuing.',
        variant: 'success',
      });
    },
    onError: (err) => {
      pushToast({
        title: 'Could not read website',
        description:
          err instanceof ApiClientError
            ? err.message
            : 'Check the URL or fill in the company fields manually.',
        variant: 'error',
      });
    },
  });

  const compiledInstructions = useMemo(() => {
    if (draft.customInstructions.trim()) return draft.customInstructions.trim();
    const objectiveText =
      draft.mainObjective === 'Custom objective' && draft.customObjective.trim()
        ? draft.customObjective.trim()
        : draft.mainObjective;
    const lines = [
      `You are an AI sales inbox agent representing ${draft.companyName || 'our company'}.`,
      draft.whatCompanyDoes ? `Company overview: ${draft.whatCompanyDoes}` : '',
      draft.whatYouSell ? `Offer & value proposition: ${draft.whatYouSell}` : '',
      `Primary objective: ${objectiveText}.`,
      `Communication style: ${draft.salesStyle}. Reply language: ${draft.replyLanguage}.`,
      draft.emailWritingNote ? `Email style rules: ${draft.emailWritingNote}` : '',
      draft.linkedinWritingNote ? `LinkedIn style rules: ${draft.linkedinWritingNote}` : '',
      draft.standingInstructions.length > 0
        ? `Standing rules:\n${draft.standingInstructions.map((r) => `- ${r}`).join('\n')}`
        : '',
      draft.enableMeetingBooking && draft.bookingLink
        ? `When a prospect requests a meeting, offer our booking link: ${draft.bookingLink} (${draft.meetingDurationMins} min, ${draft.timezone}).`
        : '',
      'Use ONLY approved company knowledge and FAQ entries. Never invent pricing, discounts, product capabilities, or contractual promises. Escalate uncertainty or complaints to a human team member.',
    ].filter(Boolean);
    return lines.join('\n\n');
  }, [draft]);

  const buildAgentPayload = () => {
    const objectiveCfg = OBJECTIVES.find((o) => o.label === draft.mainObjective) ?? OBJECTIVES[0];
    const styleCfg = SALES_STYLES.find((s) => s.label === draft.salesStyle) ?? SALES_STYLES[0];
    const langCfg = LANGUAGES.find((l) => l.label === draft.replyLanguage) ?? LANGUAGES[0];

    const allowlistedTools = ['get_lead_details', 'search_knowledge', 'add_lead_note'];
    if (draft.autoUpdateCrm) allowlistedTools.push('update_lead_status');
    if (draft.enableMeetingBooking) allowlistedTools.push('check_calendar_availability');
    if (draft.escalateComplaints) allowlistedTools.push('escalate_conversation');

    return {
      name: draft.agentName.trim() || `${draft.companyName || 'Neqtra'} Inbox Agent`,
      description: `${draft.mainObjective} · ${draft.salesStyle}`,
      category: 'sales',
      type: objectiveCfg.type,
      executionMode: draft.executionMode,
      modelId: draft.modelId || null,
      businessPurpose: `${draft.mainObjective} for ${draft.companyName || 'workspace'}`,
      systemInstructions: compiledInstructions,
      communicationStyle: styleCfg.value,
      tone: styleCfg.value,
      supportedLanguages: [langCfg.code],
      connectedChannels: draft.connectedChannels.length > 0 ? draft.connectedChannels : ['email'],
      temperature: draft.temperature,
      maxOutputTokens: draft.maxOutputTokens,
      maxDailyActions: draft.maxDailyActions,
      dailyBudgetUsd: draft.dailyBudgetUsd,
      workingHours: {
        enabled: draft.workingHoursEnabled,
        start: draft.workingHoursStart,
        end: draft.workingHoursEnd,
        timezone: draft.timezone,
      },
      automationRules: {
        customObjective: draft.customObjective,
        companyWebsite: draft.companyWebsite,
        companyName: draft.companyName,
        whatCompanyDoes: draft.whatCompanyDoes,
        whatYouSell: draft.whatYouSell,
        resources: draft.resources,
        faqText: draft.faqText,
        inboundMode: draft.inboundMode,
        selectedOutreachTools: draft.selectedOutreachTools,
        inboundScope: draft.inboundScope,
        replyLogic: draft.replyLogic,
        activeCategories: draft.activeCategories,
        customCategories: draft.customCategories,
        smartFollowUpEnabled: draft.smartFollowUpEnabled,
        smartFollowUpSteps: draft.smartFollowUpSteps,
        smartFollowUpDelayDays: draft.smartFollowUpDelayDays,
        smartFollowUpSkipWeekends: draft.smartFollowUpSkipWeekends,
        whatsappFallbackEnabled: draft.whatsappFallbackEnabled,
        replyDelayEnabled: draft.replyDelayEnabled,
        replyDelayMinMins: draft.replyDelayMinMins,
        replyDelayMaxMins: draft.replyDelayMaxMins,
        qualifyLeadsBeforeDrafting: draft.qualifyLeadsBeforeDrafting,
        emailWritingNote: draft.emailWritingNote,
        linkedinWritingNote: draft.linkedinWritingNote,
        standingInstructions: draft.standingInstructions,
        playbookText: draft.playbookText,
        enableMeetingBooking: draft.enableMeetingBooking,
        calendarMode: draft.calendarMode,
        calendarOfferType: draft.calendarOfferType,
        slotsToOffer: draft.slotsToOffer,
        bookingLink: draft.bookingLink,
        meetingDurationMins: draft.meetingDurationMins,
        ccGuests: draft.ccGuests,
        bccGuests: draft.bccGuests,
        bookingAlerts: draft.bookingAlerts,
        videoCallOverride: draft.videoCallOverride,
        attachedWorkflowIds: draft.attachedWorkflowIds,
        autoUpdateCrm: draft.autoUpdateCrm,
      },
      escalationRules: {
        triggerSubjectKeywords: draft.triggerSubjectKeywords,
        triggerCampaignKeywords: draft.triggerCampaignKeywords,
        triggerMatchMode: draft.triggerMatchMode,
        stopDomainsOrEmails: draft.stopDomainsOrEmails,
        escalateComplaints: draft.escalateComplaints,
      },
      approvalSettings: {
        approveEverything: draft.approveEverything,
        categoryApprovals: draft.categoryApprovals,
        escalationOverrideEnabled: draft.escalationOverrideEnabled,
        notifyEmail: draft.notifyEmail,
        notifySlack: draft.notifySlack,
        notifySmsHandoff: draft.notifySmsHandoff,
        crmPushTarget: draft.crmPushTarget,
      },
      allowlistedTools,
    };
  };

  const saveAgentMutation = useMutation({
    mutationFn: async (redirectAfter: boolean) => {
      const payload = buildAgentPayload();

      if (isEditMode && editAgentId) {
        const updated = await api.patch<{ id: string; name: string }>(
          `/ai/agents/${editAgentId}`,
          payload
        );
        return { agent: updated, redirectAfter };
      }

      const createdAgent = await api.post<{ id: string; name: string }>('/ai/agents', payload);

      const companyKnowledgeParts = [
        draft.companyName ? `Company Name: ${draft.companyName}` : '',
        draft.companyWebsite ? `Website: ${draft.companyWebsite}` : '',
        draft.whatCompanyDoes ? `What the company does:\n${draft.whatCompanyDoes}` : '',
        draft.whatYouSell ? `What we sell:\n${draft.whatYouSell}` : '',
      ].filter(Boolean);

      if (companyKnowledgeParts.join('\n').length >= 15) {
        await api
          .post('/knowledge/documents', {
            title: `${draft.companyName || 'Company'} Profile (${createdAgent.name})`,
            sourceType: 'manual',
            sourceUrl: draft.companyWebsite.trim() || undefined,
            content: companyKnowledgeParts.join('\n\n'),
          })
          .catch(() => null);
      }

      for (const r of draft.resources) {
        await api
          .post('/knowledge/documents', {
            title: `${r.type}: ${r.title}`,
            sourceType: 'url',
            sourceUrl: r.url,
            content: `Resource Type: ${r.type}\nTitle: ${r.title}\nURL: ${r.url}\nShare this approved resource with prospects when relevant.`,
          })
          .catch(() => null);
      }

      if (draft.faqText.trim().length >= 10) {
        await api
          .post('/knowledge/documents', {
            title: `${draft.companyName || createdAgent.name} FAQ`,
            sourceType: 'faq',
            content: draft.faqText.trim(),
          })
          .catch(() => null);
      }

      return { agent: createdAgent, redirectAfter };
    },
    onSuccess: ({ agent, redirectAfter }) => {
      if (!isEditMode) localStorage.removeItem(STORAGE_KEY);
      setHasUnsavedChanges(false);
      queryClient.invalidateQueries({ queryKey: ['ai-agents'] });
      queryClient.invalidateQueries({ queryKey: ['ai-agent-detail', agent.id] });
      queryClient.invalidateQueries({ queryKey: ['knowledge-documents'] });
      pushToast({
        title: isEditMode ? `${agent.name} updated` : `${agent.name} created`,
        description: isEditMode
          ? 'Changes saved as a new version.'
          : 'Your inbox agent and knowledge base entries are ready.',
        variant: 'success',
      });
      if (redirectAfter) {
        navigate('/app/agents');
      } else if (!isEditMode) {
        navigate(`/app/agents/${agent.id}/edit`, { replace: true });
      }
    },
    onError: (err) => {
      pushToast({
        title: isEditMode ? 'Could not update agent' : 'Could not create inbox agent',
        description: err instanceof ApiClientError ? err.message : 'Please check required fields.',
        variant: 'error',
      });
    },
  });

  const inlineTestMutation = useMutation({
    mutationFn: async () => {
      let targetId = editAgentId;
      if (!targetId) {
        const created = await api.post<{ id: string; name: string }>('/ai/agents', buildAgentPayload());
        targetId = created.id;
        localStorage.removeItem(STORAGE_KEY);
        navigate(`/app/agents/${created.id}/edit`, { replace: true });
      }
      return api.post<PlaygroundTestResult>(`/ai/agents/${targetId}/test`, {
        message: testProspectMsg,
      });
    },
    onSuccess: (res) => {
      setTestResult(res);
      queryClient.invalidateQueries({ queryKey: ['ai-agents'] });
    },
    onError: (err) => {
      pushToast({
        title: 'Test run failed',
        description:
          err instanceof ApiClientError
            ? err.message
            : 'Make sure an AI provider is configured in Providers & Models.',
        variant: 'error',
      });
    },
  });

  const handleAddResource = () => {
    const cleanTitle = resTitle.trim();
    const cleanUrl = resUrl.trim();
    if (!cleanTitle || !cleanUrl) {
      pushToast({ title: 'Enter a resource title and URL', variant: 'warning' });
      return;
    }
    const normalizedUrl = /^https?:\/\//i.test(cleanUrl) ? cleanUrl : `https://${cleanUrl}`;
    updateDraft('resources', [
      ...draft.resources,
      {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        type: resType,
        title: cleanTitle,
        url: normalizedUrl,
      },
    ]);
    setResTitle('');
    setResUrl('');
  };

  const toggleOutreachTool = (tool: string) => {
    const exists = draft.selectedOutreachTools.includes(tool);
    updateDraft(
      'selectedOutreachTools',
      exists
        ? draft.selectedOutreachTools.filter((t) => t !== tool)
        : [...draft.selectedOutreachTools, tool]
    );
  };

  const toggleCategory = (cat: string) => {
    const exists = draft.activeCategories.includes(cat);
    updateDraft(
      'activeCategories',
      exists ? draft.activeCategories.filter((c) => c !== cat) : [...draft.activeCategories, cat]
    );
  };

  const handleAddCustomCategory = () => {
    const clean = newTagInput.trim();
    if (!clean) return;
    if (!draft.customCategories.includes(clean)) {
      updateDraft('customCategories', [...draft.customCategories, clean]);
    }
    if (!draft.activeCategories.includes(clean)) {
      updateDraft('activeCategories', [...draft.activeCategories, clean]);
    }
    setNewTagInput('');
  };

  const handleAddStandingRule = () => {
    const clean = newRuleInput.trim();
    if (!clean) return;
    updateDraft('standingInstructions', [...draft.standingInstructions, clean]);
    setNewRuleInput('');
  };

  const toggleWorkflow = (wfId: string) => {
    const exists = draft.attachedWorkflowIds.includes(wfId);
    updateDraft(
      'attachedWorkflowIds',
      exists
        ? draft.attachedWorkflowIds.filter((w) => w !== wfId)
        : [...draft.attachedWorkflowIds, wfId]
    );
  };

  const canContinueFromStep1 =
    draft.agentName.trim().length >= 2 &&
    (isEditMode || (draft.companyName.trim().length >= 1 && draft.whatCompanyDoes.trim().length >= 5));

  const currentStepMeta = STEPS[step - 1] ?? STEPS[0];

  const handleNext = () => {
    if (step === 1 && !canContinueFromStep1) {
      pushToast({
        title: 'Complete required fields',
        description: 'Please enter an Agent Name, Company Name, and what the company does.',
        variant: 'warning',
      });
      return;
    }
    if (step < 6) {
      setStep(step + 1);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else {
      saveAgentMutation.mutate(true);
    }
  };

  const handleBack = () => {
    if (step > 1) {
      setStep(step - 1);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else {
      navigate('/app/agents');
    }
  };

  const connectedComms = (integrationsQuery.data ?? []).filter((c) =>
    ['email', 'outreach', 'messaging'].includes(c.category.toLowerCase())
  );
  const connectedCalendars = (integrationsQuery.data ?? []).filter(
    (c) => c.category.toLowerCase() === 'calendar'
  );
  const allModels = (providersQuery.data ?? []).flatMap((p) =>
    p.models.map((m) => ({
      id: m.id,
      label: `${p.name} — ${m.displayName}`,
    }))
  );

  if (isEditMode && existingAgentQuery.isLoading) {
    return (
      <div className="min-h-screen bg-[#F8F9FB] flex items-center justify-center text-xs text-[#6B7280]">
        <Loader2 className="h-4 w-4 animate-spin mr-2" /> Loading agent configuration...
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F8F9FB] text-[#111827] flex flex-col">
      {/* Sticky Top Header */}
      <header className="sticky top-0 z-20 bg-white border-b border-[#E5E7EB]">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3.5 min-w-0">
            <button
              type="button"
              onClick={() => navigate('/app/agents')}
              aria-label="Close agent setup"
              className="h-8 w-8 rounded-lg flex items-center justify-center text-[#6B7280] hover:text-[#111827] hover:bg-[#F3F4F6] transition-colors shrink-0"
            >
              <X className="h-4 w-4" />
            </button>
            <div className="h-5 w-px bg-[#E5E7EB] shrink-0" />
            <div className="min-w-0">
              <h1 className="text-sm font-semibold text-[#111827] truncate">
                {isEditMode ? `Edit ${draft.agentName || 'Inbox Agent'}` : 'Set up your Inbox Agent'}
              </h1>
              <p className="text-xs text-[#6B7280] truncate">{currentStepMeta.subtitle}</p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <span className="inline-flex items-center rounded-md bg-[#F3F4F6] px-2.5 py-1 text-[11px] font-medium text-[#6B7280]">
              {hasUnsavedChanges
                ? 'Unsaved changes'
                : isEditMode
                  ? 'All changes saved'
                  : 'Draft saved locally'}
            </span>
            {isEditMode && (
              <button
                type="button"
                disabled={saveAgentMutation.isPending || !hasUnsavedChanges}
                onClick={() => saveAgentMutation.mutate(false)}
                className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-full bg-[#111827] hover:bg-[#1F2937] disabled:opacity-45 text-white text-xs font-medium transition-colors"
              >
                <Save className="h-3.5 w-3.5" />
                {saveAgentMutation.isPending ? 'Saving...' : 'Save'}
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Centered Container */}
      <main className="flex-1 w-full max-w-4xl mx-auto px-4 sm:px-6 py-7">
        <div className="bg-white rounded-2xl border border-[#E5E7EB] shadow-[0_1px_2px_rgba(16,24,40,0.04)] overflow-hidden">
          {/* 6-Step Horizontal Stepper Bar */}
          <div className="grid grid-cols-3 sm:grid-cols-6 border-b border-[#E5E7EB] bg-[#FAFAFB]">
            {STEPS.map((s) => {
              const isActive = step === s.id;
              const isDone = step > s.id;
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => {
                    if (isEditMode || s.id <= step || canContinueFromStep1) {
                      setStep(s.id);
                    }
                  }}
                  className={`relative px-3 py-3.5 text-center transition-colors border-r last:border-r-0 border-[#F1F3F6] ${
                    isActive
                      ? 'bg-white text-[#111827]'
                      : isDone
                        ? 'text-[#374151] hover:bg-white/70'
                        : 'text-[#9CA3AF] hover:bg-white/50'
                  }`}
                >
                  {isActive && <span className="absolute top-0 inset-x-0 h-[2.5px] bg-[#111827]" />}
                  <div className="flex items-center justify-center gap-1.5 text-xs">
                    <span
                      className={`text-[10px] font-semibold tracking-wider uppercase ${
                        isActive ? 'text-[#111827]' : 'text-[#9CA3AF]'
                      }`}
                    >
                      {s.code}
                    </span>
                    <span className="text-[#D1D5DB]">|</span>
                    <span className={`font-medium ${isActive ? 'text-[#111827]' : ''}`}>
                      {s.label}
                    </span>
                    {isDone && <Check className="h-3 w-3 text-[#10B981]" />}
                  </div>
                </button>
              );
            })}
          </div>

          <div className="p-6 sm:p-8 space-y-8">
            {/* ==================== STEP 1: BASICS ==================== */}
            {step === 1 && (
              <>
                <section className="space-y-4">
                  <div>
                    <h2 className="text-sm font-semibold text-[#111827]">Agent</h2>
                    <p className="text-xs text-[#6B7280] mt-0.5">
                      How this agent shows up in Neqtra AI and the voice it replies in.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-medium text-[#111827] mb-1.5">
                        Name your Inbox Agent <span className="text-red-500">*</span>
                      </label>
                      <input
                        type="text"
                        value={draft.agentName}
                        onChange={(e) => updateDraft('agentName', e.target.value)}
                        placeholder="E.g. Apollo Sales Manager"
                        className="w-full h-10 rounded-lg border border-[#E5E7EB] bg-white px-3 text-sm text-[#111827] placeholder:text-[#9CA3AF] focus:outline-none focus:ring-2 focus:ring-[#111827]/15 focus:border-[#111827]"
                      />
                      <p className="text-[11px] text-[#6B7280] mt-1">
                        Internal reference only — never shown to leads.
                      </p>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-[#111827] mb-1.5">
                        Reply Language <span className="text-red-500">*</span>
                      </label>
                      <select
                        value={draft.replyLanguage}
                        onChange={(e) => updateDraft('replyLanguage', e.target.value)}
                        className="w-full h-10 rounded-lg border border-[#E5E7EB] bg-white px-3 text-sm text-[#111827]"
                      >
                        {LANGUAGES.map((lang) => (
                          <option key={lang.code} value={lang.label}>
                            {lang.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-[#111827] mb-1.5">
                        Sales Style <span className="text-red-500">*</span>
                      </label>
                      <select
                        value={draft.salesStyle}
                        onChange={(e) => updateDraft('salesStyle', e.target.value)}
                        className="w-full h-10 rounded-lg border border-[#E5E7EB] bg-white px-3 text-sm text-[#111827]"
                      >
                        {SALES_STYLES.map((st) => (
                          <option key={st.value} value={st.label}>
                            {st.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-[#111827] mb-1.5">
                        Main Objective <span className="text-red-500">*</span>
                      </label>
                      <select
                        value={draft.mainObjective}
                        onChange={(e) => updateDraft('mainObjective', e.target.value)}
                        className="w-full h-10 rounded-lg border border-[#E5E7EB] bg-white px-3 text-sm text-[#111827]"
                      >
                        {OBJECTIVES.map((obj) => (
                          <option key={obj.type} value={obj.label}>
                            {obj.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    {draft.mainObjective === 'Custom objective' && (
                      <div className="md:col-span-2">
                        <label className="block text-xs font-medium text-[#111827] mb-1.5">
                          Describe custom objective
                        </label>
                        <input
                          type="text"
                          value={draft.customObjective}
                          onChange={(e) => updateDraft('customObjective', e.target.value)}
                          placeholder="E.g. Qualify enterprise security requirements before handing off to SE"
                          className="w-full h-10 rounded-lg border border-[#E5E7EB] bg-white px-3 text-sm text-[#111827]"
                        />
                      </div>
                    )}
                  </div>
                </section>

                <hr className="border-[#F1F3F6]" />

                <section className="space-y-4">
                  <div>
                    <h2 className="text-sm font-semibold text-[#111827]">Company</h2>
                    <p className="text-xs text-[#6B7280] mt-0.5">
                      Paste the website and we fill the rest from it. Everything stays editable.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-medium text-[#111827] mb-1.5">
                        Company website {!isEditMode && <span className="text-red-500">*</span>}
                      </label>
                      <div className="flex items-center rounded-lg border border-[#E5E7EB] bg-white p-1 focus-within:ring-2 focus-within:ring-[#111827]/15 focus-within:border-[#111827]">
                        <input
                          type="url"
                          value={draft.companyWebsite}
                          onChange={(e) => updateDraft('companyWebsite', e.target.value)}
                          placeholder="https://your-company.com"
                          className="flex-1 min-w-0 h-8 px-2 text-sm text-[#111827] placeholder:text-[#9CA3AF] focus:outline-none bg-transparent"
                        />
                        <button
                          type="button"
                          disabled={!draft.companyWebsite.trim() || extractUrlMutation.isPending}
                          onClick={() => extractUrlMutation.mutate(draft.companyWebsite.trim())}
                          className="shrink-0 inline-flex items-center gap-1.5 h-8 px-3 rounded-md bg-[#6B7280] hover:bg-[#111827] disabled:opacity-50 text-white text-xs font-medium transition-colors"
                        >
                          {extractUrlMutation.isPending ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Sparkles className="h-3.5 w-3.5 text-[#34D399]" />
                          )}
                          Fill from website
                        </button>
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-[#111827] mb-1.5">
                        Company name {!isEditMode && <span className="text-red-500">*</span>}
                      </label>
                      <input
                        type="text"
                        value={draft.companyName}
                        onChange={(e) => updateDraft('companyName', e.target.value)}
                        placeholder="Acme"
                        className="w-full h-10 rounded-lg border border-[#E5E7EB] bg-white px-3 text-sm text-[#111827]"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-[#111827] mb-1.5">
                        What the company does {!isEditMode && <span className="text-red-500">*</span>}
                      </label>
                      <textarea
                        rows={4}
                        value={draft.whatCompanyDoes}
                        onChange={(e) => updateDraft('whatCompanyDoes', e.target.value)}
                        placeholder="Who you are and who you help, in a sentence or two."
                        className="w-full rounded-lg border border-[#E5E7EB] bg-white px-3 py-2.5 text-sm text-[#111827] resize-y"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-[#111827] mb-1.5">
                        What you sell <span className="font-normal text-[#9CA3AF]">(optional)</span>
                      </label>
                      <textarea
                        rows={4}
                        value={draft.whatYouSell}
                        onChange={(e) => updateDraft('whatYouSell', e.target.value)}
                        placeholder="The product or service, and the outcome it gives customers."
                        className="w-full rounded-lg border border-[#E5E7EB] bg-white px-3 py-2.5 text-sm text-[#111827] resize-y"
                      />
                    </div>
                  </div>
                </section>

                <hr className="border-[#F1F3F6]" />

                <section className="space-y-4">
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="text-sm font-semibold text-[#111827]">Knowledge</h2>
                      <span className="inline-flex items-center rounded-full bg-[#111827] px-2.5 py-0.5 text-[10px] font-semibold tracking-wider text-white uppercase">
                        Recommended
                      </span>
                    </div>
                    <p className="text-xs text-[#6B7280] mt-1">
                      Case studies, videos, PDFs, and your FAQ. Agents with a FAQ answer objections far better.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
                    <div className="sm:col-span-3">
                      <label className="block text-xs font-medium text-[#111827] mb-1.5">Resource type</label>
                      <select
                        value={resType}
                        onChange={(e) => setResType(e.target.value as KnowledgeResource['type'])}
                        className="w-full h-10 rounded-lg border border-[#E5E7EB] bg-white px-3 text-sm text-[#111827]"
                      >
                        <option value="Case study">Case study</option>
                        <option value="Video">Video</option>
                        <option value="PDF">PDF</option>
                        <option value="Documentation">Documentation</option>
                        <option value="Pricing guide">Pricing guide</option>
                      </select>
                    </div>
                    <div className="sm:col-span-4">
                      <label className="block text-xs font-medium text-[#111827] mb-1.5">Resource title</label>
                      <input
                        type="text"
                        value={resTitle}
                        onChange={(e) => setResTitle(e.target.value)}
                        placeholder="E.g., '2026 Success Story'"
                        className="w-full h-10 rounded-lg border border-[#E5E7EB] bg-white px-3 text-sm text-[#111827]"
                      />
                    </div>
                    <div className="sm:col-span-4">
                      <label className="block text-xs font-medium text-[#111827] mb-1.5">Resource URL</label>
                      <input
                        type="url"
                        value={resUrl}
                        onChange={(e) => setResUrl(e.target.value)}
                        placeholder="https://..."
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleAddResource();
                          }
                        }}
                        className="w-full h-10 rounded-lg border border-[#E5E7EB] bg-white px-3 text-sm text-[#111827]"
                      />
                    </div>
                    <div className="sm:col-span-1 flex justify-end">
                      <button
                        type="button"
                        onClick={handleAddResource}
                        aria-label="Add knowledge resource"
                        className="h-10 w-10 rounded-full bg-[#111827] hover:bg-[#1F2937] text-white flex items-center justify-center shrink-0"
                      >
                        <Plus className="h-4 w-4" />
                      </button>
                    </div>
                  </div>

                  {draft.resources.length > 0 && (
                    <div className="space-y-2">
                      {draft.resources.map((r) => (
                        <div
                          key={r.id}
                          className="flex items-center justify-between gap-3 rounded-lg border border-[#E5E7EB] bg-[#F8F9FB] px-3 py-2 text-xs"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span className="inline-flex items-center rounded bg-white border border-[#E5E7EB] px-2 py-0.5 text-[11px] font-medium text-[#374151] shrink-0">
                              {r.type}
                            </span>
                            <span className="font-medium text-[#111827] truncate">{r.title}</span>
                            <span className="text-[#6B7280] truncate hidden sm:inline">{r.url}</span>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              updateDraft(
                                'resources',
                                draft.resources.filter((x) => x.id !== r.id)
                              )
                            }
                            className="text-[#9CA3AF] hover:text-red-600 shrink-0"
                            aria-label="Remove resource"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  <div>
                    <label className="block text-xs font-medium text-[#111827] mb-1.5">
                      FAQ <span className="font-normal text-[#9CA3AF]">(optional)</span>
                    </label>
                    <textarea
                      rows={6}
                      value={draft.faqText}
                      onChange={(e) => updateDraft('faqText', e.target.value)}
                      placeholder={`Q: Do you integrate with Smartlead?\nA: Yes, plus Instantly, Lemlist, Gmail, and Outlook.\n\nQ: Is there a free trial?\nA: 14 days, no card needed.`}
                      className="w-full rounded-lg border border-[#E5E7EB] bg-white px-3.5 py-3 text-sm text-[#111827] resize-y"
                    />
                  </div>
                </section>
              </>
            )}

            {/* ==================== STEP 2: INBOUND ==================== */}
            {step === 2 && (
              <section className="space-y-6">
                <div>
                  <h2 className="text-sm font-semibold text-[#111827]">Inbound Source</h2>
                  <p className="text-xs text-[#6B7280] mt-0.5">
                    Pick the primary outbound or inbox channel this agent monitors.
                  </p>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  {[
                    {
                      key: 'cold_email' as const,
                      title: 'Cold email tools',
                      icon: Send,
                      desc: 'Webhook + API sync with Smartlead, Instantly, EmailBison, PlusVibe & more.',
                      channels: ['email', 'outreach'],
                    },
                    {
                      key: 'linkedin' as const,
                      title: 'LinkedIn tools',
                      icon: Linkedin,
                      desc: 'Authorized outreach replies via HeyReach, Prosp, AimFox, GetSales & Expandi.',
                      channels: ['linkedin'],
                    },
                    {
                      key: 'direct_mailbox' as const,
                      title: 'Direct mailbox',
                      icon: Mail,
                      desc: 'Direct Gmail, Outlook, or SMTP/IMAP inbox threads from Mailboxes.',
                      channels: ['email'],
                    },
                  ].map((mode) => {
                    const Icon = mode.icon;
                    const selected = draft.inboundMode === mode.key;
                    return (
                      <button
                        key={mode.key}
                        type="button"
                        onClick={() => {
                          updateDraft('inboundMode', mode.key);
                          updateDraft('connectedChannels', mode.channels);
                        }}
                        className={`text-left p-4 rounded-xl border transition-all ${
                          selected
                            ? 'border-[#111827] bg-[#F8F9FB] ring-1 ring-[#111827]'
                            : 'border-[#E5E7EB] hover:border-[#D1D5DB]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-semibold text-[#111827] flex items-center gap-2">
                            <Icon className="h-4 w-4 text-[#374151]" />
                            {mode.title}
                          </span>
                          <span
                            className={`h-4 w-4 rounded-full border flex items-center justify-center ${
                              selected ? 'bg-[#111827] border-[#111827] text-white' : 'border-[#D1D5DB]'
                            }`}
                          >
                            {selected && <Check className="h-2.5 w-2.5" />}
                          </span>
                        </div>
                        <p className="text-xs text-[#6B7280] mt-2 leading-relaxed">{mode.desc}</p>
                      </button>
                    );
                  })}
                </div>

                {draft.inboundMode !== 'direct_mailbox' && (
                  <div className="space-y-2.5">
                    <label className="block text-xs font-medium text-[#111827]">
                      {draft.inboundMode === 'cold_email'
                        ? 'Select cold email sequencers'
                        : 'Select LinkedIn outreach tools'}
                    </label>
                    <div className="flex flex-wrap gap-2">
                      {(draft.inboundMode === 'cold_email' ? COLD_EMAIL_TOOLS : LINKEDIN_TOOLS).map(
                        (tool) => {
                          const active = draft.selectedOutreachTools.includes(tool);
                          return (
                            <button
                              key={tool}
                              type="button"
                              onClick={() => toggleOutreachTool(tool)}
                              className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-colors ${
                                active
                                  ? 'bg-[#111827] text-white border-[#111827]'
                                  : 'bg-white text-[#374151] border-[#E5E7EB] hover:border-[#9CA3AF]'
                              }`}
                            >
                              {tool}
                            </button>
                          );
                        }
                      )}
                    </div>
                  </div>
                )}

                <div className="rounded-xl border border-[#E5E7EB] bg-[#FAFAFB] p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold text-[#111827]">
                      Connected Workspace Accounts
                    </h3>
                    <button
                      type="button"
                      onClick={() =>
                        navigate(
                          draft.inboundMode === 'direct_mailbox' ? '/app/mailboxes' : '/app/integrations'
                        )
                      }
                      className="inline-flex items-center gap-1 text-xs font-medium text-[#111827] hover:underline"
                    >
                      Manage connections <ExternalLink className="h-3 w-3" />
                    </button>
                  </div>
                  {integrationsQuery.isLoading ? (
                    <p className="text-xs text-[#6B7280]">Checking connected accounts...</p>
                  ) : connectedComms.length === 0 ? (
                    <p className="text-xs text-[#6B7280]">
                      No accounts connected yet. You can finish configuring this agent and connect
                      Gmail, Outlook, Smartlead, or Instantly anytime.
                    </p>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      {connectedComms.map((conn) => (
                        <span
                          key={conn.id}
                          className="inline-flex items-center gap-1.5 rounded-full bg-white border border-[#E5E7EB] px-3 py-1 text-xs text-[#111827]"
                        >
                          <span
                            className={`h-1.5 w-1.5 rounded-full ${
                              conn.status === 'CONNECTED' ? 'bg-emerald-500' : 'bg-amber-500'
                            }`}
                          />
                          {conn.displayName}
                          {conn.accountEmail ? ` (${conn.accountEmail})` : ''}
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                <div className="space-y-2">
                  <label className="block text-xs font-medium text-[#111827]">
                    Which conversations should this agent process?
                  </label>
                  <select
                    value={draft.inboundScope}
                    onChange={(e) =>
                      updateDraft('inboundScope', e.target.value as AgentWizardDraft['inboundScope'])
                    }
                    className="w-full max-w-md h-10 rounded-lg border border-[#E5E7EB] bg-white px-3 text-sm text-[#111827]"
                  >
                    <option value="all_replies">All incoming prospect replies</option>
                    <option value="new_leads_only">Only new &amp; uncontacted leads</option>
                    <option value="engaged_only">Only warm / engaged conversations</option>
                  </select>
                </div>
              </section>
            )}

            {/* ==================== STEP 3: RESPONSE ==================== */}
            {step === 3 && (
              <div className="space-y-8">
                {/* Trigger keywords & stop rules */}
                <section className="space-y-4">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <h2 className="text-sm font-semibold text-[#111827]">
                        Trigger Keywords &amp; Stop Rules
                      </h2>
                      <p className="text-xs text-[#6B7280] mt-0.5">
                        Optional filters to target specific campaigns or automatically hand off to humans.
                      </p>
                    </div>
                    <select
                      value={draft.triggerMatchMode}
                      onChange={(e) =>
                        updateDraft('triggerMatchMode', e.target.value as 'any' | 'all')
                      }
                      className="h-8 rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-xs text-[#111827]"
                    >
                      <option value="any">Match any</option>
                      <option value="all">Match all</option>
                    </select>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-medium text-[#111827] mb-1.5">
                        Subject / body keywords{' '}
                        <span className="font-normal text-[#9CA3AF]">(comma-separated)</span>
                      </label>
                      <input
                        type="text"
                        value={draft.triggerSubjectKeywords}
                        onChange={(e) => updateDraft('triggerSubjectKeywords', e.target.value)}
                        placeholder="demo, pricing, partnership"
                        className="w-full h-10 rounded-lg border border-[#E5E7EB] bg-white px-3 text-sm text-[#111827]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#111827] mb-1.5">
                        Campaign name keywords
                      </label>
                      <input
                        type="text"
                        value={draft.triggerCampaignKeywords}
                        onChange={(e) => updateDraft('triggerCampaignKeywords', e.target.value)}
                        placeholder="Q4 Outbound, Enterprise"
                        className="w-full h-10 rounded-lg border border-[#E5E7EB] bg-white px-3 text-sm text-[#111827]"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-[#111827] mb-1.5">
                      Stop the agent when{' '}
                      <span className="font-normal text-[#9CA3AF]">(emails or domains for human takeover)</span>
                    </label>
                    <input
                      type="text"
                      value={draft.stopDomainsOrEmails}
                      onChange={(e) => updateDraft('stopDomainsOrEmails', e.target.value)}
                      placeholder="legal@enterprise.com, competitor.io"
                      className="w-full h-10 rounded-lg border border-[#E5E7EB] bg-white px-3 text-sm text-[#111827]"
                    />
                  </div>
                </section>

                <hr className="border-[#F1F3F6]" />

                {/* Reply logic & Categorization */}
                <section className="space-y-4">
                  <div>
                    <h2 className="text-sm font-semibold text-[#111827]">
                      Reply Logic &amp; Categorization
                    </h2>
                    <p className="text-xs text-[#6B7280] mt-0.5">
                      OOO, automated replies, and unsubscribes are never answered.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    {[
                      { id: 'only_positive' as const, label: 'Only positive', desc: 'Reply to interested, meeting & info requests' },
                      { id: 'all_replies' as const, label: 'All replies', desc: 'Draft responses for every human reply' },
                      { id: 'first_positive' as const, label: 'Only first positive', desc: 'Draft first reply, then hand off thread' },
                    ].map((opt) => {
                      const active = draft.replyLogic === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => updateDraft('replyLogic', opt.id)}
                          className={`text-left p-3 rounded-xl border transition-all ${
                            active
                              ? 'border-[#111827] bg-[#F8F9FB] ring-1 ring-[#111827]'
                              : 'border-[#E5E7EB] hover:border-[#D1D5DB]'
                          }`}
                        >
                          <p className="text-xs font-semibold text-[#111827]">{opt.label}</p>
                          <p className="text-[11px] text-[#6B7280] mt-1">{opt.desc}</p>
                        </button>
                      );
                    })}
                  </div>

                  <div className="space-y-2">
                    <label className="block text-xs font-medium text-[#111827]">
                      Intent Categories
                    </label>
                    <div className="flex flex-wrap gap-1.5">
                      {[...DEFAULT_CATEGORIES, ...draft.customCategories].map((cat) => {
                        const active = draft.activeCategories.includes(cat);
                        return (
                          <button
                            key={cat}
                            type="button"
                            onClick={() => toggleCategory(cat)}
                            className={`px-2.5 py-1 rounded-full text-xs font-medium border transition-colors ${
                              active
                                ? 'bg-[#111827] text-white border-[#111827]'
                                : 'bg-white text-[#6B7280] border-[#E5E7EB]'
                            }`}
                          >
                            {cat}
                          </button>
                        );
                      })}
                    </div>
                    <div className="flex items-center gap-2 max-w-xs pt-1">
                      <input
                        type="text"
                        value={newTagInput}
                        onChange={(e) => setNewTagInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleAddCustomCategory();
                          }
                        }}
                        placeholder="Add custom category..."
                        className="flex-1 h-8 rounded-lg border border-[#E5E7EB] px-2.5 text-xs"
                      />
                      <button
                        type="button"
                        onClick={handleAddCustomCategory}
                        className="h-8 px-3 rounded-lg border border-[#E5E7EB] text-xs font-medium hover:bg-[#F3F4F6]"
                      >
                        Add
                      </button>
                    </div>
                  </div>
                </section>

                <hr className="border-[#F1F3F6]" />

                {/* Behaviour Toggles (Underfive-style rows) */}
                <section className="space-y-3">
                  <div>
                    <h2 className="text-sm font-semibold text-[#111827]">Behaviour</h2>
                    <p className="text-xs text-[#6B7280] mt-0.5">
                      Optional. Open any row to customize timing, follow-ups, and guardrails.
                    </p>
                  </div>

                  <div className="rounded-xl border border-[#E5E7EB] divide-y divide-[#E5E7EB]">
                    {/* Smart follow-up */}
                    <div className="p-4">
                      <div className="flex items-center justify-between gap-3">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedBehaviour(
                              expandedBehaviour === 'followup' ? null : 'followup'
                            )
                          }
                          className="text-left flex-1 min-w-0"
                        >
                          <p className="text-xs font-semibold text-[#111827]">Smart follow-up</p>
                          <p className="text-[11px] text-[#6B7280] mt-0.5">
                            Nudge leads who go quiet ({draft.smartFollowUpSteps} steps · {draft.smartFollowUpDelayDays}d delay)
                          </p>
                        </button>
                        <input
                          type="checkbox"
                          checked={draft.smartFollowUpEnabled}
                          onChange={(e) => updateDraft('smartFollowUpEnabled', e.target.checked)}
                          className="h-4 w-4 rounded border-[#D1D5DB] text-[#111827]"
                        />
                      </div>
                      {expandedBehaviour === 'followup' && (
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mt-3 pt-3 border-t border-[#F1F3F6]">
                          <div>
                            <label className="block text-[11px] text-[#6B7280] mb-1">Max steps (1–10)</label>
                            <input
                              type="number"
                              min={1}
                              max={10}
                              value={draft.smartFollowUpSteps}
                              onChange={(e) =>
                                updateDraft('smartFollowUpSteps', Number(e.target.value))
                              }
                              className="w-full h-8 rounded-lg border border-[#E5E7EB] px-2.5 text-xs"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] text-[#6B7280] mb-1">Delay (days)</label>
                            <input
                              type="number"
                              min={1}
                              max={30}
                              value={draft.smartFollowUpDelayDays}
                              onChange={(e) =>
                                updateDraft('smartFollowUpDelayDays', Number(e.target.value))
                              }
                              className="w-full h-8 rounded-lg border border-[#E5E7EB] px-2.5 text-xs"
                            />
                          </div>
                          <label className="flex items-center gap-2 text-xs text-[#374151] pt-4 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={draft.smartFollowUpSkipWeekends}
                              onChange={(e) =>
                                updateDraft('smartFollowUpSkipWeekends', e.target.checked)
                              }
                            />
                            Skip weekends
                          </label>
                        </div>
                      )}
                    </div>

                    {/* WhatsApp fallback */}
                    <div className="p-4 flex items-center justify-between gap-3">
                      <div>
                        <p className="text-xs font-semibold text-[#111827]">WhatsApp fallback</p>
                        <p className="text-[11px] text-[#6B7280] mt-0.5">
                          Continue on WhatsApp when email follow-ups get no reply.
                        </p>
                      </div>
                      <input
                        type="checkbox"
                        checked={draft.whatsappFallbackEnabled}
                        onChange={(e) => updateDraft('whatsappFallbackEnabled', e.target.checked)}
                        className="h-4 w-4 rounded border-[#D1D5DB] text-[#111827]"
                      />
                    </div>

                    {/* Reply delay */}
                    <div className="p-4">
                      <div className="flex items-center justify-between gap-3">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedBehaviour(expandedBehaviour === 'delay' ? null : 'delay')
                          }
                          className="text-left flex-1"
                        >
                          <p className="text-xs font-semibold text-[#111827]">Reply delay</p>
                          <p className="text-[11px] text-[#6B7280] mt-0.5">
                            {draft.replyDelayEnabled
                              ? `Wait ${draft.replyDelayMinMins}–${draft.replyDelayMaxMins} min before drafting`
                              : 'Instant · Wait a random range so replies feel human'}
                          </p>
                        </button>
                        <input
                          type="checkbox"
                          checked={draft.replyDelayEnabled}
                          onChange={(e) => updateDraft('replyDelayEnabled', e.target.checked)}
                          className="h-4 w-4 rounded border-[#D1D5DB] text-[#111827]"
                        />
                      </div>
                      {expandedBehaviour === 'delay' && (
                        <div className="grid grid-cols-2 gap-3 mt-3 pt-3 border-t border-[#F1F3F6] max-w-xs">
                          <div>
                            <label className="block text-[11px] text-[#6B7280] mb-1">Min (mins)</label>
                            <input
                              type="number"
                              min={1}
                              max={120}
                              value={draft.replyDelayMinMins}
                              onChange={(e) =>
                                updateDraft('replyDelayMinMins', Number(e.target.value))
                              }
                              className="w-full h-8 rounded-lg border border-[#E5E7EB] px-2.5 text-xs"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] text-[#6B7280] mb-1">Max (mins)</label>
                            <input
                              type="number"
                              min={1}
                              max={240}
                              value={draft.replyDelayMaxMins}
                              onChange={(e) =>
                                updateDraft('replyDelayMaxMins', Number(e.target.value))
                              }
                              className="w-full h-8 rounded-lg border border-[#E5E7EB] px-2.5 text-xs"
                            />
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Working hours */}
                    <div className="p-4">
                      <div className="flex items-center justify-between gap-3">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedBehaviour(expandedBehaviour === 'hours' ? null : 'hours')
                          }
                          className="text-left flex-1"
                        >
                          <p className="text-xs font-semibold text-[#111827]">
                            Only draft during working hours
                          </p>
                          <p className="text-[11px] text-[#6B7280] mt-0.5">
                            {draft.workingHoursEnabled
                              ? `${draft.workingHoursStart} – ${draft.workingHoursEnd} (${draft.timezone})`
                              : 'Around the clock · Off-hours replies draft when hours resume'}
                          </p>
                        </button>
                        <input
                          type="checkbox"
                          checked={draft.workingHoursEnabled}
                          onChange={(e) => updateDraft('workingHoursEnabled', e.target.checked)}
                          className="h-4 w-4 rounded border-[#D1D5DB] text-[#111827]"
                        />
                      </div>
                      {expandedBehaviour === 'hours' && (
                        <div className="grid grid-cols-2 gap-3 mt-3 pt-3 border-t border-[#F1F3F6] max-w-xs">
                          <div>
                            <label className="block text-[11px] text-[#6B7280] mb-1">Start</label>
                            <input
                              type="time"
                              value={draft.workingHoursStart}
                              onChange={(e) => updateDraft('workingHoursStart', e.target.value)}
                              className="w-full h-8 rounded-lg border border-[#E5E7EB] px-2.5 text-xs"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] text-[#6B7280] mb-1">End</label>
                            <input
                              type="time"
                              value={draft.workingHoursEnd}
                              onChange={(e) => updateDraft('workingHoursEnd', e.target.value)}
                              className="w-full h-8 rounded-lg border border-[#E5E7EB] px-2.5 text-xs"
                            />
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Qualify leads */}
                    <div className="p-4 flex items-center justify-between gap-3">
                      <div>
                        <p className="text-xs font-semibold text-[#111827]">
                          Qualify leads before drafting
                        </p>
                        <p className="text-[11px] text-[#6B7280] mt-0.5">
                          Only draft replies when incoming lead passes qualification thresholds.
                        </p>
                      </div>
                      <input
                        type="checkbox"
                        checked={draft.qualifyLeadsBeforeDrafting}
                        onChange={(e) =>
                          updateDraft('qualifyLeadsBeforeDrafting', e.target.checked)
                        }
                        className="h-4 w-4 rounded border-[#D1D5DB] text-[#111827]"
                      />
                    </div>
                  </div>
                </section>

                <hr className="border-[#F1F3F6]" />

                {/* Writing notes, Standing instructions & AI Model */}
                <section className="space-y-4">
                  <div>
                    <h2 className="text-sm font-semibold text-[#111827]">
                      What your agent has learned &amp; Model Settings
                    </h2>
                    <p className="text-xs text-[#6B7280] mt-0.5">
                      Channel-specific tone notes, standing guardrails, and LLM configuration.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-medium text-[#111827] mb-1.5">
                        How your agent writes — Email
                      </label>
                      <textarea
                        rows={3}
                        maxLength={1500}
                        value={draft.emailWritingNote}
                        onChange={(e) => updateDraft('emailWritingNote', e.target.value)}
                        placeholder="E.g. Keep under 90 words, no exclamation marks, sign off with 'Best'."
                        className="w-full rounded-lg border border-[#E5E7EB] px-3 py-2 text-xs text-[#111827]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#111827] mb-1.5">
                        How your agent writes — LinkedIn
                      </label>
                      <textarea
                        rows={3}
                        maxLength={1500}
                        value={draft.linkedinWritingNote}
                        onChange={(e) => updateDraft('linkedinWritingNote', e.target.value)}
                        placeholder="E.g. Conversational DM style, 2 short sentences max."
                        className="w-full rounded-lg border border-[#E5E7EB] px-3 py-2 text-xs text-[#111827]"
                      />
                    </div>
                  </div>

                  {/* Standing instructions */}
                  <div className="space-y-2">
                    <label className="block text-xs font-medium text-[#111827]">
                      Standing instructions ({draft.standingInstructions.length})
                    </label>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        maxLength={300}
                        value={newRuleInput}
                        onChange={(e) => setNewRuleInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleAddStandingRule();
                          }
                        }}
                        placeholder="E.g. Never quote custom discounts without founder approval"
                        className="flex-1 h-9 rounded-lg border border-[#E5E7EB] px-3 text-xs"
                      />
                      <button
                        type="button"
                        onClick={handleAddStandingRule}
                        className="h-9 px-3.5 rounded-lg bg-[#111827] text-white text-xs font-medium"
                      >
                        Add rule
                      </button>
                    </div>
                    {draft.standingInstructions.length > 0 && (
                      <div className="space-y-1.5">
                        {draft.standingInstructions.map((rule, idx) => (
                          <div
                            key={`${rule}-${idx}`}
                            className="flex items-center justify-between gap-2 rounded-lg border border-[#E5E7EB] bg-[#F8F9FB] px-3 py-1.5 text-xs"
                          >
                            <span className="text-[#111827]">{rule}</span>
                            <button
                              type="button"
                              onClick={() =>
                                updateDraft(
                                  'standingInstructions',
                                  draft.standingInstructions.filter((_, i) => i !== idx)
                                )
                              }
                              className="text-[#9CA3AF] hover:text-red-600"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-medium text-[#111827] mb-1.5">
                        AI Model
                      </label>
                      <select
                        value={draft.modelId}
                        onChange={(e) => updateDraft('modelId', e.target.value)}
                        className="w-full h-10 rounded-lg border border-[#E5E7EB] bg-white px-3 text-sm text-[#111827]"
                      >
                        <option value="">Workspace Default AI Provider</option>
                        {allModels.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.label}
                          </option>
                        ))}
                      </select>
                      {allModels.length === 0 && (
                        <p className="text-[11px] text-[#6B7280] mt-1 flex items-center gap-1">
                          <Cpu className="h-3 w-3" /> Uses Workspace Default or platform AI provider.
                        </p>
                      )}
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-[#111827] mb-1.5">
                        Maximum Reply Length
                      </label>
                      <select
                        value={draft.maxOutputTokens}
                        onChange={(e) => updateDraft('maxOutputTokens', Number(e.target.value))}
                        className="w-full h-10 rounded-lg border border-[#E5E7EB] bg-white px-3 text-sm text-[#111827]"
                      >
                        <option value={400}>Short &amp; punchy (~400 tokens)</option>
                        <option value={800}>Balanced B2B reply (~800 tokens)</option>
                        <option value={1400}>Detailed consultative (~1400 tokens)</option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <label className="text-xs font-medium text-[#111827]">
                        Creativity (Temperature): {draft.temperature.toFixed(1)}
                      </label>
                      <span className="text-[11px] text-[#6B7280]">
                        Lower = more factual &amp; consistent
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.1}
                      value={draft.temperature}
                      onChange={(e) => updateDraft('temperature', Number(e.target.value))}
                      className="w-full accent-[#111827]"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-[#111827] mb-1.5">
                      System Instructions{' '}
                      <span className="font-normal text-[#9CA3AF]">
                        (auto-generated from Step 1, editable)
                      </span>
                    </label>
                    <textarea
                      rows={5}
                      value={draft.customInstructions || compiledInstructions}
                      onChange={(e) => updateDraft('customInstructions', e.target.value)}
                      className="w-full rounded-lg border border-[#E5E7EB] bg-white px-3.5 py-3 text-xs font-mono text-[#111827] leading-relaxed"
                    />
                  </div>
                </section>

                <hr className="border-[#F1F3F6]" />

                {/* Playbook & Redraft History */}
                <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="rounded-xl border border-[#E5E7EB] p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <h3 className="text-xs font-semibold text-[#111827]">Sales Playbook</h3>
                        <p className="text-[11px] text-[#6B7280]">
                          Upload a `.txt`/`.md` playbook or paste guidelines (up to 6,000 chars).
                        </p>
                      </div>
                      <label className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-[#E5E7EB] bg-white hover:bg-[#F8F9FB] text-xs font-medium cursor-pointer">
                        <FileUp className="h-3.5 w-3.5" /> Upload
                        <input
                          type="file"
                          accept=".txt,.md,.csv"
                          className="hidden"
                          onChange={async (e) => {
                            const file = e.target.files?.[0];
                            if (!file) return;
                            const text = (await file.text()).slice(0, 6000);
                            updateDraft('playbookText', text);
                            if (text.trim().length >= 15) {
                              api
                                .post('/knowledge/documents', {
                                  title: `Playbook: ${file.name}`,
                                  sourceType: 'manual',
                                  content: text,
                                })
                                .catch(() => null);
                            }
                            pushToast({ title: `Playbook loaded (${file.name})`, variant: 'success' });
                          }}
                        />
                      </label>
                    </div>
                    <textarea
                      rows={4}
                      maxLength={6000}
                      value={draft.playbookText}
                      onChange={(e) => updateDraft('playbookText', e.target.value)}
                      placeholder="Paste objection handling scripts, qualification questions, or tone examples..."
                      className="w-full rounded-lg border border-[#E5E7EB] px-3 py-2 text-xs text-[#111827]"
                    />
                  </div>

                  <div className="rounded-xl border border-[#E5E7EB] p-4 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <h3 className="text-xs font-semibold text-[#111827] flex items-center gap-1.5">
                        <History className="h-3.5 w-3.5" /> Redraft History
                      </h3>
                      <Badge variant="neutral">{redraftHistoryQuery.data?.length ?? 0}</Badge>
                    </div>
                    {!isEditMode ? (
                      <p className="text-[11px] text-[#6B7280] py-6 text-center">
                        Save this agent first to track approval edits and redraft feedback.
                      </p>
                    ) : redraftHistoryQuery.isLoading ? (
                      <p className="text-[11px] text-[#6B7280]">Loading redraft history...</p>
                    ) : !(redraftHistoryQuery.data ?? []).length ? (
                      <p className="text-[11px] text-[#6B7280] py-6 text-center">
                        No reviewed or edited agent drafts yet. Approvals &amp; edits appear here.
                      </p>
                    ) : (
                      <div className="space-y-2 max-h-40 overflow-y-auto">
                        {(redraftHistoryQuery.data ?? []).map((item) => (
                          <div key={item.id} className="rounded-lg bg-[#F8F9FB] border border-[#E5E7EB] p-2.5 text-[11px]">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold text-[#111827] truncate">
                                {item.conversation.contact.email ?? 'no email'}
                              </span>
                              <Badge variant={item.status === 'REJECTED' ? 'danger' : 'success'}>
                                {item.status.replace(/_/g, ' ')}
                              </Badge>
                            </div>
                            <p className="text-[#4B5563] line-clamp-2 mt-1">
                              {item.editedReply || item.proposedReply}
                            </p>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </section>

                {/* Inline Test Playground */}
                <section className="rounded-xl border border-[#E5E7EB] bg-[#FAFAFB] p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <h3 className="text-xs font-semibold text-[#111827] flex items-center gap-1.5">
                        <MessageSquare className="h-3.5 w-3.5" /> Test your agent (Dry-run Playground)
                      </h3>
                      <p className="text-[11px] text-[#6B7280] mt-0.5">
                        Generates a view-only test draft using your settings. Zero emails sent, zero bookings created.
                      </p>
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={testProspectMsg}
                      onChange={(e) => setTestProspectMsg(e.target.value)}
                      placeholder="Paste a prospect reply, e.g. 'Looks interesting — what is pricing for 10 seats?'"
                      className="flex-1 h-9 rounded-lg border border-[#E5E7EB] bg-white px-3 text-xs"
                    />
                    <button
                      type="button"
                      disabled={!testProspectMsg.trim() || inlineTestMutation.isPending}
                      onClick={() => inlineTestMutation.mutate()}
                      className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-[#111827] hover:bg-[#1F2937] disabled:opacity-50 text-white text-xs font-medium shrink-0"
                    >
                      {inlineTestMutation.isPending ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Sparkles className="h-3.5 w-3.5" />
                      )}
                      Run test draft
                    </button>
                  </div>
                  {testResult && (
                    <div className="rounded-lg border border-[#E5E7EB] bg-white p-3.5 space-y-2.5 text-xs">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge variant="brand">{testResult.classification.intent}</Badge>
                        <Badge variant="neutral">Score {testResult.leadScore.score}</Badge>
                        <Badge variant={testResult.safety.safeToAutoSend ? 'success' : 'warning'}>
                          {testResult.safety.safeToAutoSend ? 'Safe' : 'Needs Review'}
                        </Badge>
                      </div>
                      <p className="text-[#111827] whitespace-pre-wrap leading-relaxed">
                        {testResult.reply}
                      </p>
                    </div>
                  )}
                </section>
              </div>
            )}

            {/* ==================== STEP 4: CALENDAR ==================== */}
            {step === 4 && (
              <section className="space-y-6">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <h2 className="text-sm font-semibold text-[#111827]">
                      Calendar &amp; Meeting Scheduling
                    </h2>
                    <p className="text-xs text-[#6B7280] mt-0.5">
                      Let your agent suggest open time slots or share a booking link when prospects ask for a call.
                    </p>
                  </div>
                  <label className="inline-flex items-center gap-2 text-xs font-medium text-[#111827] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={draft.enableMeetingBooking}
                      onChange={(e) => updateDraft('enableMeetingBooking', e.target.checked)}
                      className="rounded border-[#D1D5DB] text-[#111827]"
                    />
                    Enable booking
                  </label>
                </div>

                {draft.enableMeetingBooking && (
                  <>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {[
                        { id: 'single' as const, title: 'Single calendar', desc: 'Book directly onto one host calendar' },
                        { id: 'round_robin' as const, title: 'Multi (round robin)', desc: 'Distribute booked calls evenly across team reps' },
                      ].map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => updateDraft('calendarMode', m.id)}
                          className={`text-left p-3.5 rounded-xl border transition-all ${
                            draft.calendarMode === m.id
                              ? 'border-[#111827] bg-[#F8F9FB] ring-1 ring-[#111827]'
                              : 'border-[#E5E7EB]'
                          }`}
                        >
                          <p className="text-xs font-semibold text-[#111827]">{m.title}</p>
                          <p className="text-[11px] text-[#6B7280] mt-0.5">{m.desc}</p>
                        </button>
                      ))}
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div>
                        <label className="block text-xs font-medium text-[#111827] mb-1.5">
                          Scheduling offer mode
                        </label>
                        <select
                          value={draft.calendarOfferType}
                          onChange={(e) =>
                            updateDraft(
                              'calendarOfferType',
                              e.target.value as 'suggest_slots' | 'booking_link'
                            )
                          }
                          className="w-full h-10 rounded-lg border border-[#E5E7EB] bg-white px-3 text-sm text-[#111827]"
                        >
                          <option value="suggest_slots">Suggest open time slots in reply</option>
                          <option value="booking_link">Share booking link</option>
                        </select>
                      </div>

                      {draft.calendarOfferType === 'suggest_slots' ? (
                        <div>
                          <label className="block text-xs font-medium text-[#111827] mb-1.5">
                            Number of time slots offered
                          </label>
                          <select
                            value={draft.slotsToOffer}
                            onChange={(e) => updateDraft('slotsToOffer', Number(e.target.value))}
                            className="w-full h-10 rounded-lg border border-[#E5E7EB] bg-white px-3 text-sm text-[#111827]"
                          >
                            <option value={2}>2 slots (Recommended)</option>
                            <option value={3}>3 slots</option>
                            <option value={4}>4 slots</option>
                          </select>
                        </div>
                      ) : (
                        <div>
                          <label className="block text-xs font-medium text-[#111827] mb-1.5">
                            Booking link
                          </label>
                          <div className="relative">
                            <Link2 className="h-4 w-4 text-[#9CA3AF] absolute left-3 top-3" />
                            <input
                              type="url"
                              value={draft.bookingLink}
                              onChange={(e) => updateDraft('bookingLink', e.target.value)}
                              placeholder="https://cal.com/your-team/intro"
                              className="w-full h-10 rounded-lg border border-[#E5E7EB] bg-white pl-9 pr-3 text-sm text-[#111827]"
                            />
                          </div>
                        </div>
                      )}

                      <div>
                        <label className="block text-xs font-medium text-[#111827] mb-1.5">
                          Default meeting duration
                        </label>
                        <select
                          value={draft.meetingDurationMins}
                          onChange={(e) =>
                            updateDraft('meetingDurationMins', Number(e.target.value))
                          }
                          className="w-full h-10 rounded-lg border border-[#E5E7EB] bg-white px-3 text-sm text-[#111827]"
                        >
                          <option value={15}>15 minutes</option>
                          <option value={30}>30 minutes</option>
                          <option value={45}>45 minutes</option>
                          <option value={60}>60 minutes</option>
                        </select>
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-[#111827] mb-1.5">
                          Fallback lead timezone
                        </label>
                        <input
                          type="text"
                          value={draft.timezone}
                          onChange={(e) => updateDraft('timezone', e.target.value)}
                          className="w-full h-10 rounded-lg border border-[#E5E7EB] bg-white px-3 text-sm text-[#111827]"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-[#111827] mb-1.5">
                          CC guests <span className="font-normal text-[#9CA3AF]">(up to 5 emails)</span>
                        </label>
                        <input
                          type="text"
                          value={draft.ccGuests}
                          onChange={(e) => updateDraft('ccGuests', e.target.value)}
                          placeholder="ae@company.com, se@company.com"
                          className="w-full h-10 rounded-lg border border-[#E5E7EB] bg-white px-3 text-sm text-[#111827]"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-[#111827] mb-1.5">
                          Video call link override <span className="font-normal text-[#9CA3AF]">(defaults to Google Meet)</span>
                        </label>
                        <input
                          type="url"
                          value={draft.videoCallOverride}
                          onChange={(e) => updateDraft('videoCallOverride', e.target.value)}
                          placeholder="https://zoom.us/j/..."
                          className="w-full h-10 rounded-lg border border-[#E5E7EB] bg-white px-3 text-sm text-[#111827]"
                        />
                      </div>
                    </div>

                    <div className="rounded-xl border border-[#E5E7EB] bg-[#FAFAFB] p-4 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-center gap-2.5 text-xs text-[#4B5563]">
                          <Calendar className="h-4 w-4 text-[#111827]" />
                          {connectedCalendars.length > 0 ? (
                            <span>{connectedCalendars.length} calendar integration(s) connected.</span>
                          ) : (
                            <span>
                              Connect Google Calendar, Outlook, Cal.com, or Calendly in Integrations.
                            </span>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => navigate('/app/integrations')}
                          className="text-xs font-medium text-[#111827] hover:underline inline-flex items-center gap-1"
                        >
                          Connect calendar <ExternalLink className="h-3 w-3" />
                        </button>
                      </div>

                      <div className="pt-2 border-t border-[#E5E7EB] flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <p className="text-[11px] font-semibold text-[#111827]">
                            Shareable client calendar connection link
                          </p>
                          <p className="text-[11px] font-mono text-[#6B7280] truncate">
                            {`${window.location.origin}/app/integrations?connect=calendar&agent=${editAgentId ?? 'draft'}`}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            const url = `${window.location.origin}/app/integrations?connect=calendar&agent=${editAgentId ?? 'draft'}`;
                            navigator.clipboard.writeText(url);
                            pushToast({ title: 'Calendar connect link copied', variant: 'success' });
                          }}
                          className="inline-flex items-center gap-1 h-8 px-3 rounded-lg border border-[#E5E7EB] bg-white hover:bg-[#F3F4F6] text-xs font-medium text-[#111827] shrink-0"
                        >
                          <Copy className="h-3 w-3" /> Copy link
                        </button>
                      </div>
                    </div>
                  </>
                )}
              </section>
            )}

            {/* ==================== STEP 5: WORKFLOWS ==================== */}
            {step === 5 && (
              <section className="space-y-6">
                <div>
                  <h2 className="text-sm font-semibold text-[#111827]">
                    Workflows &amp; Follow-up Rules
                  </h2>
                  <p className="text-xs text-[#6B7280] mt-0.5">
                    Control how this agent updates your CRM and triggers workspace automations.
                  </p>
                </div>

                <div className="space-y-3">
                  <label className="flex items-start gap-3 p-4 rounded-xl border border-[#E5E7EB] cursor-pointer hover:bg-[#FAFAFB]">
                    <input
                      type="checkbox"
                      checked={draft.autoUpdateCrm}
                      onChange={(e) => updateDraft('autoUpdateCrm', e.target.checked)}
                      className="mt-0.5 rounded border-[#D1D5DB] text-[#111827]"
                    />
                    <div>
                      <p className="text-sm font-medium text-[#111827]">
                        Automatically update CRM lead status &amp; score
                      </p>
                      <p className="text-xs text-[#6B7280] mt-0.5">
                        Moves interested leads to Engaged and logs structured intent scores on every reply.
                      </p>
                    </div>
                  </label>

                  <label className="flex items-start gap-3 p-4 rounded-xl border border-[#E5E7EB] cursor-pointer hover:bg-[#FAFAFB]">
                    <input
                      type="checkbox"
                      checked={draft.escalateComplaints}
                      onChange={(e) => updateDraft('escalateComplaints', e.target.checked)}
                      className="mt-0.5 rounded border-[#D1D5DB] text-[#111827]"
                    />
                    <div>
                      <p className="text-sm font-medium text-[#111827]">
                        Escalate complaints &amp; unsubscribe requests automatically
                      </p>
                      <p className="text-xs text-[#6B7280] mt-0.5">
                        Always flags complaints for human review and suppresses outreach on opt-outs.
                      </p>
                    </div>
                  </label>
                </div>

                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold text-[#111827]">Workspace Workflows</h3>
                    <button
                      type="button"
                      onClick={() => navigate('/app/automations')}
                      className="text-xs font-medium text-[#111827] hover:underline inline-flex items-center gap-1"
                    >
                      Open Workflow Builder <ExternalLink className="h-3 w-3" />
                    </button>
                  </div>
                  {workflowsQuery.isLoading ? (
                    <p className="text-xs text-[#6B7280]">Loading workflows...</p>
                  ) : !(workflowsQuery.data ?? []).length ? (
                    <div className="rounded-xl border border-dashed border-[#D1D5DB] p-4 text-xs text-[#6B7280]">
                      No custom workflows created yet. You can attach follow-up workflows later from Workflows.
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {(workflowsQuery.data ?? []).map((wf) => {
                        const checked = draft.attachedWorkflowIds.includes(wf.id);
                        return (
                          <button
                            key={wf.id}
                            type="button"
                            onClick={() => toggleWorkflow(wf.id)}
                            className={`text-left p-3.5 rounded-xl border transition-all ${
                              checked
                                ? 'border-[#111827] bg-[#F8F9FB] ring-1 ring-[#111827]'
                                : 'border-[#E5E7EB] hover:border-[#D1D5DB]'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-medium text-[#111827] flex items-center gap-1.5 truncate">
                                <Workflow className="h-3.5 w-3.5 text-[#4B5563] shrink-0" />
                                {wf.name}
                              </span>
                              <span className="text-[10px] uppercase font-medium text-[#6B7280]">
                                {wf.status}
                              </span>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </section>
            )}

            {/* ==================== STEP 6: APPROVALS ==================== */}
            {step === 6 && (
              <section className="space-y-6">
                <div>
                  <h2 className="text-sm font-semibold text-[#111827]">
                    Approval Mode, Notifications &amp; CRM Push
                  </h2>
                  <p className="text-xs text-[#6B7280] mt-0.5">
                    Decide whether replies wait for approval or send automatically per category.
                  </p>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  {[
                    {
                      mode: 'APPROVAL_REQUIRED' as const,
                      title: "I'll review every draft",
                      badge: 'Recommended',
                      desc: 'Agent drafts replies and queues them in Approval Center. Nothing sends until approved.',
                    },
                    {
                      mode: 'SUGGEST_ONLY' as const,
                      title: 'Suggest only',
                      badge: null,
                      desc: 'Agent surfaces AI reply suggestions inside Unified Inbox for manual sending.',
                    },
                    {
                      mode: 'AUTONOMOUS' as const,
                      title: 'Send automatically',
                      badge: null,
                      desc: 'Agent sends replies automatically per category rules within daily limits.',
                    },
                  ].map((opt) => {
                    const selected = draft.executionMode === opt.mode;
                    return (
                      <button
                        key={opt.mode}
                        type="button"
                        onClick={() => updateDraft('executionMode', opt.mode)}
                        className={`text-left p-4 rounded-xl border transition-all ${
                          selected
                            ? 'border-[#111827] bg-[#F8F9FB] ring-1 ring-[#111827]'
                            : 'border-[#E5E7EB] hover:border-[#D1D5DB]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-semibold text-[#111827]">{opt.title}</span>
                          {opt.badge && (
                            <span className="rounded-full bg-[#111827] text-white text-[10px] font-semibold px-2 py-0.5">
                              {opt.badge}
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-[#6B7280] mt-2 leading-relaxed">{opt.desc}</p>
                      </button>
                    );
                  })}
                </div>

                {/* Per-Category Matrix */}
                <div className="rounded-xl border border-[#E5E7EB] p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <h3 className="text-xs font-semibold text-[#111827] flex items-center gap-1.5">
                        <SlidersHorizontal className="h-3.5 w-3.5" /> Per-Category Approval Rules
                      </h3>
                      <p className="text-[11px] text-[#6B7280]">
                        Escalation rules still hold sensitive replies even for Auto-send categories.
                      </p>
                    </div>
                    <label className="inline-flex items-center gap-1.5 text-xs font-medium text-[#111827] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={draft.approveEverything}
                        onChange={(e) => updateDraft('approveEverything', e.target.checked)}
                      />
                      Approve everything
                    </label>
                  </div>

                  <div className="divide-y divide-[#F1F3F6]">
                    {APPROVAL_CATEGORIES.map((cat) => {
                      const val = draft.approveEverything
                        ? 'needs_approval'
                        : draft.categoryApprovals[cat] ?? 'needs_approval';
                      return (
                        <div key={cat} className="py-2 flex items-center justify-between gap-3 text-xs">
                          <span className="font-medium text-[#111827]">{cat}</span>
                          <div className="flex items-center gap-1.5">
                            {(['needs_approval', 'auto_send'] as const).map((mode) => (
                              <button
                                key={mode}
                                type="button"
                                disabled={draft.approveEverything}
                                onClick={() =>
                                  updateDraft('categoryApprovals', {
                                    ...draft.categoryApprovals,
                                    [cat]: mode,
                                  })
                                }
                                className={`px-2.5 py-1 rounded-full border text-[11px] font-medium transition-colors disabled:opacity-50 ${
                                  val === mode
                                    ? 'bg-[#111827] text-white border-[#111827]'
                                    : 'bg-white text-[#4B5563] border-[#E5E7EB]'
                                }`}
                              >
                                {mode === 'needs_approval' ? 'Needs approval' : 'Auto-send'}
                              </button>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Notifications & CRM Push */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="rounded-xl border border-[#E5E7EB] p-4 space-y-2.5">
                    <h3 className="text-xs font-semibold text-[#111827]">Approval Notifications</h3>
                    <label className="flex items-center gap-2 text-xs text-[#374151] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={draft.notifyEmail}
                        onChange={(e) => updateDraft('notifyEmail', e.target.checked)}
                      />
                      Email notifications (approve/edit from email)
                    </label>
                    <label className="flex items-center gap-2 text-xs text-[#374151] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={draft.notifySlack}
                        onChange={(e) => updateDraft('notifySlack', e.target.checked)}
                      />
                      Slack interactive approval buttons
                    </label>
                    <label className="flex items-center gap-2 text-xs text-[#374151] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={draft.notifySmsHandoff}
                        onChange={(e) => updateDraft('notifySmsHandoff', e.target.checked)}
                      />
                      Client handoff SMS alerts
                    </label>
                  </div>

                  <div className="rounded-xl border border-[#E5E7EB] p-4 space-y-2.5">
                    <h3 className="text-xs font-semibold text-[#111827]">CRM Push Sync</h3>
                    <select
                      value={draft.crmPushTarget}
                      onChange={(e) =>
                        updateDraft(
                          'crmPushTarget',
                          e.target.value as AgentWizardDraft['crmPushTarget']
                        )
                      }
                      className="w-full h-9 rounded-lg border border-[#E5E7EB] bg-white px-3 text-xs text-[#111827]"
                    >
                      <option value="none">Internal Neqtra CRM only</option>
                      <option value="hubspot">Push deals &amp; stages to HubSpot</option>
                      <option value="gohighlevel">Push deals &amp; stages to GoHighLevel</option>
                      <option value="close">Push leads to Close CRM</option>
                      <option value="attio">Push records to Attio</option>
                    </select>
                    <div className="grid grid-cols-2 gap-2.5 pt-1">
                      <div>
                        <label className="block text-[11px] text-[#6B7280] mb-1">Max actions/day</label>
                        <input
                          type="number"
                          min={1}
                          max={5000}
                          value={draft.maxDailyActions}
                          onChange={(e) => updateDraft('maxDailyActions', Number(e.target.value))}
                          className="w-full h-8 rounded-lg border border-[#E5E7EB] px-2.5 text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-[#6B7280] mb-1">Daily budget ($)</label>
                        <input
                          type="number"
                          min={1}
                          max={1000}
                          value={draft.dailyBudgetUsd}
                          onChange={(e) => updateDraft('dailyBudgetUsd', Number(e.target.value))}
                          className="w-full h-8 rounded-lg border border-[#E5E7EB] px-2.5 text-xs"
                        />
                      </div>
                    </div>
                  </div>
                </div>

                {/* Review Summary Box */}
                <div className="rounded-xl border border-[#E5E7EB] bg-[#FAFAFB] p-4 space-y-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-[#111827]">
                    <ShieldCheck className="h-4 w-4 text-emerald-600" />
                    {isEditMode ? 'Ready to save changes' : 'Ready to create your Inbox Agent'}
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1 text-xs">
                    <div>
                      <span className="text-[#6B7280] block">Agent</span>
                      <span className="font-medium text-[#111827]">
                        {draft.agentName || 'Unnamed Agent'}
                      </span>
                    </div>
                    <div>
                      <span className="text-[#6B7280] block">Inbound</span>
                      <span className="font-medium text-[#111827] capitalize">
                        {draft.inboundMode.replace('_', ' ')}
                      </span>
                    </div>
                    <div>
                      <span className="text-[#6B7280] block">Objective</span>
                      <span className="font-medium text-[#111827]">{draft.mainObjective}</span>
                    </div>
                    <div>
                      <span className="text-[#6B7280] block">Reply logic</span>
                      <span className="font-medium text-[#111827] capitalize">
                        {draft.replyLogic.replace('_', ' ')}
                      </span>
                    </div>
                  </div>
                </div>
              </section>
            )}
          </div>
        </div>

        {/* Footer Navigation Buttons */}
        <div className="flex items-center justify-end gap-3 mt-6 pb-8">
          <button
            type="button"
            onClick={handleBack}
            className="inline-flex items-center gap-1.5 h-10 px-5 rounded-full border border-[#E5E7EB] bg-white hover:bg-[#F3F4F6] text-xs font-medium text-[#374151] transition-colors"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
            Back
          </button>

          <button
            type="button"
            disabled={saveAgentMutation.isPending}
            onClick={handleNext}
            className="inline-flex items-center gap-1.5 h-10 px-6 rounded-full bg-[#111827] hover:bg-[#1F2937] disabled:opacity-60 text-xs font-medium text-white transition-colors"
          >
            {saveAgentMutation.isPending ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                {isEditMode ? 'Saving...' : 'Creating agent...'}
              </>
            ) : step < 6 ? (
              <>
                Continue
                <ChevronRight className="h-3.5 w-3.5" />
              </>
            ) : (
              <>
                <Check className="h-3.5 w-3.5" />
                {isEditMode ? 'Save Inbox Agent' : 'Create Inbox Agent'}
              </>
            )}
          </button>
        </div>
      </main>
    </div>
  );
}
