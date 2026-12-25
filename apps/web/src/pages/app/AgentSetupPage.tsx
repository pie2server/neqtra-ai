import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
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
  Workflow,
  ShieldCheck,
  Cpu,
  ExternalLink,
  Link2,
} from 'lucide-react';
import { api, ApiClientError } from '../../lib/api';
import { AskFirstPicker } from '../../components/agents/AskFirstPicker';
import { useAuthStore } from '../../store/auth';
import { useToastStore } from '../../store/toast';
import { useCorbelPalette } from '../../styles/corbel-shell-theme';

interface KnowledgeResource {
  id: string;
  type: 'Case study' | 'Video' | 'PDF' | 'Documentation' | 'Pricing guide';
  title: string;
  url: string;
}

interface AgentWizardDraft {
  // Step 1: Basics
  agentName: string;
  replyLanguage: string;
  salesStyle: string;
  mainObjective: string;
  companyWebsite: string;
  companyName: string;
  whatCompanyDoes: string;
  whatYouSell: string;
  resources: KnowledgeResource[];
  faqText: string;
  // Step 2: Inbound
  connectedChannels: string[];
  // Step 3: Response
  modelId: string;
  temperature: number;
  maxOutputTokens: number;
  customInstructions: string;
  // Step 4: Calendar
  enableMeetingBooking: boolean;
  bookingLink: string;
  meetingDurationMins: number;
  timezone: string;
  // Step 5 only informs; step 6: Approvals
  executionMode: 'APPROVAL_REQUIRED' | 'SUGGEST_ONLY' | 'AUTONOMOUS';
  askFor: string[];
  maxDailyActions: number;
  dailyBudgetUsd: number;
}

const STORAGE_KEY = 'neqtra_inbox_agent_wizard_v1';

const DEFAULT_DRAFT: AgentWizardDraft = {
  agentName: '',
  replyLanguage: 'English',
  salesStyle: 'B2B professional',
  mainObjective: 'Schedule meetings',
  companyWebsite: '',
  companyName: '',
  whatCompanyDoes: '',
  whatYouSell: '',
  resources: [],
  faqText: '',
  connectedChannels: ['email'],
  modelId: '',
  temperature: 0.3,
  maxOutputTokens: 800,
  customInstructions: '',
  enableMeetingBooking: true,
  bookingLink: '',
  meetingDurationMins: 30,
  timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
  executionMode: 'APPROVAL_REQUIRED',
  askFor: [],
  maxDailyActions: 100,
  dailyBudgetUsd: 10,
};

const STEPS = [
  {
    id: 1,
    code: 'STEP 1',
    label: 'Basics',
    subtitle: 'Configure the basic settings for your inbox agent',
  },
  {
    id: 2,
    code: 'STEP 2',
    label: 'Inbound',
    subtitle: 'Choose which channels and conversations this agent handles',
  },
  {
    id: 3,
    code: 'STEP 3',
    label: 'Response',
    subtitle: 'Select AI model, response length, and custom guardrails',
  },
  {
    id: 4,
    code: 'STEP 4',
    label: 'Calendar',
    subtitle: 'Share a booking link with people who want a call',
  },
  {
    id: 5,
    code: 'STEP 5',
    label: 'Workflows',
    subtitle: 'See what happens around each reply',
  },
  {
    id: 6,
    code: 'STEP 6',
    label: 'Approvals',
    subtitle: 'Set human-in-the-loop review and launch your agent',
  },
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
  { label: 'Friendly & consultative', value: 'friendly' },
  { label: 'Conversational', value: 'conversational' },
  { label: 'Formal enterprise', value: 'formal' },
  { label: 'Persuasive closer', value: 'persuasive' },
  { label: 'Concise & direct', value: 'concise' },
];

const OBJECTIVES = [
  { label: 'Schedule meetings', type: 'MEETING_BOOKING' as const },
  { label: 'Qualify leads', type: 'LEAD_QUALIFICATION' as const },
  { label: 'Handle sales replies', type: 'SALES_REPLY' as const },
  { label: 'Automated follow-ups', type: 'FOLLOW_UP' as const },
  { label: 'Answer customer support', type: 'CUSTOMER_SUPPORT' as const },
];

interface IntegrationConnectionDTO {
  id: string;
  provider: string;
  displayName: string;
  status: string;
  accounts: Array<{ accountEmail: string | null }>;
}

interface ProviderDTO {
  id: string;
  name: string;
  type: string;
  ready: boolean;
  models: Array<{ id: string; modelKey: string; displayName: string }>;
}

interface WorkflowDTO {
  id: string;
  name: string;
  status: string;
  triggerType: string;
}

export function AgentSetupPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { activeOrgId, activeWorkspaceId } = useAuthStore();
  const pushToast = useToastStore((s) => s.push);
  const [palette] = useCorbelPalette();

  const [step, setStep] = useState<number>(1);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);

  const [draft, setDraft] = useState<AgentWizardDraft>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) return { ...DEFAULT_DRAFT, ...JSON.parse(saved) };
    } catch {
      // ignore storage errors
    }
    return DEFAULT_DRAFT;
  });

  // Resource row input state
  const [resType, setResType] = useState<KnowledgeResource['type']>('Case study');
  const [resTitle, setResTitle] = useState('');
  const [resUrl, setResUrl] = useState('');

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(draft));
    } catch {
      // ignore storage errors
    }
  }, [draft]);

  const updateDraft = <K extends keyof AgentWizardDraft>(key: K, value: AgentWizardDraft[K]) => {
    setHasUnsavedChanges(true);
    setDraft((prev) => ({ ...prev, [key]: value }));
  };

  // Live backend queries
  const integrationsQuery = useQuery({
    queryKey: ['integrations-list', activeOrgId, activeWorkspaceId],
    queryFn: () => api.get<IntegrationConnectionDTO[]>('/integrations'),
    enabled: Boolean(activeOrgId) && (step === 2),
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

  // Extract company details from website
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
    const lines = [
      `You are an AI sales inbox agent representing ${draft.companyName || 'our company'}.`,
      draft.whatCompanyDoes ? `Company overview: ${draft.whatCompanyDoes}` : '',
      draft.whatYouSell ? `Offer & value proposition: ${draft.whatYouSell}` : '',
      `Primary objective: ${draft.mainObjective}.`,
      `Communication style: ${draft.salesStyle}. Reply language: ${draft.replyLanguage}.`,
      draft.enableMeetingBooking && draft.bookingLink
        ? `When a prospect requests a meeting, offer our booking link: ${draft.bookingLink} (${draft.meetingDurationMins} min, ${draft.timezone}).`
        : '',
      'Use ONLY approved company knowledge and FAQ entries. Never invent pricing, discounts, product capabilities, or contractual promises. Escalate uncertainty or complaints to a human team member.',
    ].filter(Boolean);
    return lines.join('\n\n');
  }, [draft]);

  const createAgentMutation = useMutation({
    mutationFn: async () => {
      const objectiveCfg =
        OBJECTIVES.find((o) => o.label === draft.mainObjective) ?? OBJECTIVES[0];
      const styleCfg =
        SALES_STYLES.find((s) => s.label === draft.salesStyle) ?? SALES_STYLES[0];
      const langCfg =
        LANGUAGES.find((l) => l.label === draft.replyLanguage) ?? LANGUAGES[0];

      const allowlistedTools = ['get_lead_details', 'search_knowledge', 'add_lead_note'];

      // 1. Create the AI Agent
      const createdAgent = await api.post<{ id: string; name: string }>('/ai/agents', {
        name: draft.agentName.trim() || `${draft.companyName || 'Neqtra'} Inbox Agent`,
        description: `${draft.mainObjective} · ${draft.salesStyle}`,
        category: 'sales',
        type: objectiveCfg.type,
        executionMode: draft.executionMode,
        approvalSettings: { askFor: draft.askFor },
        modelId: draft.modelId || null,
        businessPurpose: `${draft.mainObjective} for ${draft.companyName || 'workspace'}`,
        systemInstructions: compiledInstructions,
        communicationStyle: styleCfg.value,
        tone: styleCfg.value,
        supportedLanguages: [langCfg.code],
        connectedChannels:
          draft.connectedChannels.length > 0 ? draft.connectedChannels : ['email'],
        temperature: draft.temperature,
        maxOutputTokens: draft.maxOutputTokens,
        maxDailyActions: draft.maxDailyActions || 100,
        dailyBudgetUsd: draft.dailyBudgetUsd || 10,
        allowlistedTools,
      });

      let failedDocs = 0;
      const saveDocument = (doc: object) =>
        api.post('/knowledge/documents', doc).catch(() => {
          failedDocs += 1;
        });

      // 2. Persist Company Knowledge Document (if provided)
      const companyKnowledgeParts = [
        draft.companyName ? `Company Name: ${draft.companyName}` : '',
        draft.companyWebsite ? `Website: ${draft.companyWebsite}` : '',
        draft.whatCompanyDoes ? `What the company does:\n${draft.whatCompanyDoes}` : '',
        draft.whatYouSell ? `What we sell:\n${draft.whatYouSell}` : '',
      ].filter(Boolean);

      if (companyKnowledgeParts.join('\n').length >= 15) {
        await saveDocument({
          title: `${draft.companyName || 'Company'} Profile (${createdAgent.name})`,
          sourceType: 'manual',
          sourceUrl: draft.companyWebsite.trim() || undefined,
          content: companyKnowledgeParts.join('\n\n'),
        });
      }

      // 3. Persist Knowledge Resources
      for (const r of draft.resources) {
        const content = `Resource Type: ${r.type}\nTitle: ${r.title}\nURL: ${r.url}\nShare this approved resource with prospects when relevant.`;
        await saveDocument({
          title: `${r.type}: ${r.title}`,
          sourceType: 'url',
          sourceUrl: r.url,
          content,
        });
      }

      // 4. Persist FAQ Knowledge Document (if provided)
      if (draft.faqText.trim().length >= 10) {
        await saveDocument({
          title: `${draft.companyName || createdAgent.name} FAQ`,
          sourceType: 'faq',
          content: draft.faqText.trim(),
        });
      }

      return { ...createdAgent, failedDocs };
    },
    onSuccess: (agent) => {
      localStorage.removeItem(STORAGE_KEY);
      queryClient.invalidateQueries({ queryKey: ['ai-agents'] });
      queryClient.invalidateQueries({ queryKey: ['knowledge-documents'] });
      pushToast({
        title: `${agent.name} created`,
        description: agent.failedDocs
          ? `${agent.failedDocs} knowledge item(s) could not be saved. Add them in Knowledge Base.`
          : 'Test it once, then activate it.',
        variant: agent.failedDocs ? 'warning' : 'success',
      });
      navigate('/app/agents');
    },
    onError: (err) => {
      pushToast({
        title: 'Could not create inbox agent',
        description: err instanceof ApiClientError ? err.message : 'Please check required fields.',
        variant: 'error',
      });
    },
  });

  const handleAddResource = () => {
    const cleanTitle = resTitle.trim();
    const cleanUrl = resUrl.trim();
    if (!cleanTitle || !cleanUrl) {
      pushToast({
        title: 'Enter a resource title and URL',
        variant: 'warning',
      });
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

  const handleRemoveResource = (id: string) => {
    updateDraft(
      'resources',
      draft.resources.filter((r) => r.id !== id)
    );
  };

  const toggleChannel = (ch: string) => {
    const exists = draft.connectedChannels.includes(ch);
    updateDraft(
      'connectedChannels',
      exists
        ? draft.connectedChannels.filter((c) => c !== ch)
        : [...draft.connectedChannels, ch]
    );
  };

  const canContinueFromStep1 =
    draft.agentName.trim().length >= 2 &&
    draft.companyName.trim().length >= 1 &&
    draft.whatCompanyDoes.trim().length >= 5;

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
      createAgentMutation.mutate();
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

  const mailboxes = (integrationsQuery.data ?? []).filter((c) =>
    ['GMAIL', 'OUTLOOK', 'HEYREACH'].includes(c.provider)
  );
  const allModels = (providersQuery.data ?? [])
    .filter((p) => p.ready)
    .flatMap((p) => p.models.map((m) => ({ id: m.id, label: `${p.name}: ${m.displayName}` })));

  return (
    <div
      data-palette={palette}
      className="min-h-screen app-corbel-shell cb-scope cb-mesh-backdrop text-[var(--cb-text,#14202a)] flex flex-col"
    >
      {/* Sticky Top Header */}
      <header className="sticky top-0 z-20 bg-white/75 backdrop-blur-md border-b border-[var(--cb-line,rgba(20,32,42,0.09))]">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3.5 min-w-0">
            <button
              type="button"
              onClick={() => navigate('/app/agents')}
              aria-label="Close agent setup"
              className="h-8 w-8 rounded-full flex items-center justify-center text-[var(--cb-muted,#4c5a65)] hover:text-[var(--cb-text,#14202a)] hover:bg-[var(--cb-well,rgba(20,32,42,0.06))] transition-colors shrink-0"
            >
              <X className="h-4 w-4" />
            </button>
            <div className="h-5 w-px bg-[var(--cb-line,rgba(20,32,42,0.09))] shrink-0" />
            <div className="min-w-0">
              <h1 className="text-sm font-semibold text-[var(--cb-text,#14202a)] truncate">
                Set up your Inbox Agent
              </h1>
              <p className="text-xs text-[var(--cb-muted,#4c5a65)] truncate">{currentStepMeta.subtitle}</p>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <span className="inline-flex items-center rounded-full bg-[var(--cb-well,rgba(20,32,42,0.06))] border border-[var(--cb-line,rgba(20,32,42,0.09))] px-3 py-1 text-[11px] font-medium text-[var(--cb-muted,#4c5a65)]">
              {hasUnsavedChanges ? 'Draft saved locally' : 'Not saved yet'}
            </span>
          </div>
        </div>
      </header>

      {/* Main Centered Container */}
      <main className="flex-1 w-full max-w-4xl mx-auto px-4 sm:px-6 py-7">
        {/* Card Wrapper */}
        <div className="cb-pane overflow-hidden !bg-white/80">
          {/* 6-Step Horizontal Stepper Bar */}
          <div className="grid grid-cols-3 sm:grid-cols-6 border-b border-[var(--cb-line,rgba(20,32,42,0.09))] bg-[var(--cb-well,rgba(20,32,42,0.035))]">
            {STEPS.map((s) => {
              const isActive = step === s.id;
              const isDone = step > s.id;
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => {
                    if (s.id <= step || canContinueFromStep1) {
                      setStep(s.id);
                    }
                  }}
                  className={`relative px-3 py-3.5 text-center transition-colors border-r last:border-r-0 border-[var(--cb-line,rgba(20,32,42,0.07))] ${
                    isActive
                      ? 'bg-white/95 text-[var(--cb-text,#14202a)]'
                      : isDone
                        ? 'text-[var(--cb-muted,#4c5a65)] hover:bg-white/60'
                        : 'text-[var(--cb-faint,#64748b)]/75 hover:bg-white/50'
                  }`}
                >
                  {isActive && (
                    <span
                      className="absolute top-0 inset-x-0 h-[3px]"
                      style={{ backgroundColor: 'var(--cb-primary, #2a6f9a)' }}
                    />
                  )}
                  <div className="flex items-center justify-center gap-1.5 text-xs">
                    <span
                      className={`text-[10px] font-bold tracking-wider uppercase ${
                        isActive ? 'text-[var(--cb-primary-ink,#1d5578)]' : 'text-[var(--cb-faint,#64748b)]'
                      }`}
                    >
                      {s.code}
                    </span>
                    <span className="text-[var(--cb-line-2,rgba(20,32,42,0.2))]">|</span>
                    <span className={`font-medium ${isActive ? 'text-[var(--cb-text,#14202a)] font-semibold' : ''}`}>
                      {s.label}
                    </span>
                    {isDone && <Check className="h-3 w-3 text-emerald-600" />}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Step Content Body */}
          <div className="p-6 sm:p-8 space-y-8">
            {/* ==================== STEP 1: BASICS ==================== */}
            {step === 1 && (
              <>
                {/* Agent Section */}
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
                        This name is for your internal reference and won&apos;t be shown to leads.
                      </p>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-[#111827] mb-1.5">
                        Reply Language <span className="text-red-500">*</span>
                      </label>
                      <select
                        value={draft.replyLanguage}
                        onChange={(e) => updateDraft('replyLanguage', e.target.value)}
                        className="w-full h-10 rounded-lg border border-[#E5E7EB] bg-white px-3 text-sm text-[#111827] focus:outline-none focus:ring-2 focus:ring-[#111827]/15 focus:border-[#111827]"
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
                        className="w-full h-10 rounded-lg border border-[#E5E7EB] bg-white px-3 text-sm text-[#111827] focus:outline-none focus:ring-2 focus:ring-[#111827]/15 focus:border-[#111827]"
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
                        className="w-full h-10 rounded-lg border border-[#E5E7EB] bg-white px-3 text-sm text-[#111827] focus:outline-none focus:ring-2 focus:ring-[#111827]/15 focus:border-[#111827]"
                      >
                        {OBJECTIVES.map((obj) => (
                          <option key={obj.type} value={obj.label}>
                            {obj.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                </section>

                <hr className="border-[#F1F3F6]" />

                {/* Company Section */}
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
                        Company website <span className="text-red-500">*</span>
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
                          disabled={
                            !draft.companyWebsite.trim() || extractUrlMutation.isPending
                          }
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
                      <p className="text-[11px] text-[#6B7280] mt-1">
                        Full https:// address. Usually 5 to 15 seconds.
                      </p>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-[#111827] mb-1.5">
                        Company name <span className="text-red-500">*</span>
                      </label>
                      <input
                        type="text"
                        value={draft.companyName}
                        onChange={(e) => updateDraft('companyName', e.target.value)}
                        placeholder="Acme"
                        className="w-full h-10 rounded-lg border border-[#E5E7EB] bg-white px-3 text-sm text-[#111827] placeholder:text-[#9CA3AF] focus:outline-none focus:ring-2 focus:ring-[#111827]/15 focus:border-[#111827]"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-[#111827] mb-1.5">
                        What the company does <span className="text-red-500">*</span>
                      </label>
                      <textarea
                        rows={4}
                        value={draft.whatCompanyDoes}
                        onChange={(e) => updateDraft('whatCompanyDoes', e.target.value)}
                        placeholder="Who you are and who you help, in a sentence or two."
                        className="w-full rounded-lg border border-[#E5E7EB] bg-white px-3 py-2.5 text-sm text-[#111827] placeholder:text-[#9CA3AF] focus:outline-none focus:ring-2 focus:ring-[#111827]/15 focus:border-[#111827] resize-y"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-[#111827] mb-1.5">
                        What you sell{' '}
                        <span className="font-normal text-[#9CA3AF]">(optional)</span>
                      </label>
                      <textarea
                        rows={4}
                        value={draft.whatYouSell}
                        onChange={(e) => updateDraft('whatYouSell', e.target.value)}
                        placeholder="The product or service, and the outcome it gives customers."
                        className="w-full rounded-lg border border-[#E5E7EB] bg-white px-3 py-2.5 text-sm text-[#111827] placeholder:text-[#9CA3AF] focus:outline-none focus:ring-2 focus:ring-[#111827]/15 focus:border-[#111827] resize-y"
                      />
                    </div>
                  </div>
                </section>

                <hr className="border-[#F1F3F6]" />

                {/* Knowledge Section */}
                <section className="space-y-4">
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="text-sm font-semibold text-[#111827]">Knowledge</h2>
                      <span className="inline-flex items-center rounded-full bg-[var(--cb-pill,#14202a)] px-2.5 py-0.5 text-[10px] font-semibold tracking-wider text-[var(--cb-on-pill,#f3f7f8)] uppercase">
                        Recommended
                      </span>
                    </div>
                    <p className="text-xs text-[#6B7280] mt-1">
                      Links and answers the agent can use in replies: case studies, videos, PDFs,
                      and your FAQ. Agents with a FAQ answer objections far better.
                    </p>
                  </div>

                  {/* Resource Adder Row */}
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
                    <div className="sm:col-span-3">
                      <label className="block text-xs font-medium text-[#111827] mb-1.5">
                        Resource type
                      </label>
                      <select
                        value={resType}
                        onChange={(e) =>
                          setResType(e.target.value as KnowledgeResource['type'])
                        }
                        className="w-full h-10 rounded-lg border border-[#E5E7EB] bg-white px-3 text-sm text-[#111827] focus:outline-none focus:ring-2 focus:ring-[#111827]/15 focus:border-[#111827]"
                      >
                        <option value="Case study">Case study</option>
                        <option value="Video">Video</option>
                        <option value="PDF">PDF</option>
                        <option value="Documentation">Documentation</option>
                        <option value="Pricing guide">Pricing guide</option>
                      </select>
                    </div>

                    <div className="sm:col-span-4">
                      <label className="block text-xs font-medium text-[#111827] mb-1.5">
                        Resource title
                      </label>
                      <input
                        type="text"
                        value={resTitle}
                        onChange={(e) => setResTitle(e.target.value)}
                        placeholder="E.g., '2026 Success Story'"
                        className="w-full h-10 rounded-lg border border-[#E5E7EB] bg-white px-3 text-sm text-[#111827] placeholder:text-[#9CA3AF] focus:outline-none focus:ring-2 focus:ring-[#111827]/15 focus:border-[#111827]"
                      />
                    </div>

                    <div className="sm:col-span-4">
                      <label className="block text-xs font-medium text-[#111827] mb-1.5">
                        Resource URL
                      </label>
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
                        className="w-full h-10 rounded-lg border border-[#E5E7EB] bg-white px-3 text-sm text-[#111827] placeholder:text-[#9CA3AF] focus:outline-none focus:ring-2 focus:ring-[#111827]/15 focus:border-[#111827]"
                      />
                    </div>

                    <div className="sm:col-span-1 flex justify-end">
                      <button
                        type="button"
                        onClick={handleAddResource}
                        aria-label="Add knowledge resource"
                        className="h-10 w-10 rounded-full bg-[var(--cb-pill,#14202a)] hover:opacity-90 text-[var(--cb-on-pill,#f3f7f8)] flex items-center justify-center transition-opacity shrink-0"
                      >
                        <Plus className="h-4 w-4" />
                      </button>
                    </div>
                  </div>

                  {/* Added Resources List */}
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
                            <span className="text-[#6B7280] truncate hidden sm:inline">
                              {r.url}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleRemoveResource(r.id)}
                            className="text-[#9CA3AF] hover:text-red-600 transition-colors shrink-0"
                            aria-label="Remove resource"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* FAQ Textarea */}
                  <div>
                    <label className="block text-xs font-medium text-[#111827] mb-1.5">
                      FAQ <span className="font-normal text-[#9CA3AF]">(optional)</span>
                    </label>
                    <textarea
                      rows={7}
                      value={draft.faqText}
                      onChange={(e) => updateDraft('faqText', e.target.value)}
                      placeholder={`Q: Do you integrate with Smartlead?\nA: Yes, plus Instantly, Lemlist, Gmail, and Outlook.\n\n**Q:** Is there a free trial?\n**A:** 14 days, no card needed.\n\nOr paste a whole FAQ doc. If no Q/A pairs are found, the text is kept as one reference block.`}
                      className="w-full rounded-lg border border-[#E5E7EB] bg-white px-3.5 py-3 text-sm text-[#111827] placeholder:text-[#9CA3AF] focus:outline-none focus:ring-2 focus:ring-[#111827]/15 focus:border-[#111827] resize-y leading-relaxed"
                    />
                    <p className="text-[11px] text-[#6B7280] mt-1">
                      One Q: and A: per pair; markdown is fine. Anything else you paste is kept
                      whole so nothing is lost.
                    </p>
                  </div>
                </section>
              </>
            )}

            {/* ==================== STEP 2: INBOUND ==================== */}
            {step === 2 && (
              <section className="space-y-6">
                <div>
                  <h2 className="text-sm font-semibold text-[#111827]">Inbound Channels</h2>
                  <p className="text-xs text-[#6B7280] mt-0.5">
                    Select which communication channels this inbox agent should monitor and reply
                    on.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {[
                    {
                      key: 'email',
                      label: 'Email (Gmail / Outlook)',
                      desc: 'Drafts on request, plus auto-reply when you switch it on',
                    },
                    {
                      key: 'whatsapp',
                      label: 'WhatsApp Business',
                      desc: 'Drafts on request only; no auto-reply yet',
                    },
                    {
                      key: 'linkedin',
                      label: 'LinkedIn (HeyReach)',
                      desc: 'Drafts on request, plus auto-reply when you switch it on',
                    },
                  ].map((ch) => {
                    const selected = draft.connectedChannels.includes(ch.key);
                    return (
                      <button
                        key={ch.key}
                        type="button"
                        onClick={() => toggleChannel(ch.key)}
                        className={`text-left p-4 rounded-2xl border transition-all ${
                          selected
                            ? 'border-[var(--cb-primary,#2a6f9a)] bg-[var(--cb-primary-soft,#d6e8f5)]/45 ring-1 ring-[var(--cb-primary,#2a6f9a)]'
                            : 'border-[var(--cb-line,rgba(20,32,42,0.1))] bg-white/70 hover:bg-white'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-medium text-[var(--cb-text,#14202a)] flex items-center gap-2">
                            <Mail className="h-4 w-4 text-[var(--cb-muted,#4c5a65)]" />
                            {ch.label}
                          </span>
                          <span
                            className={`h-4 w-4 rounded-full border flex items-center justify-center ${
                              selected
                                ? 'bg-[var(--cb-pill,#14202a)] border-[var(--cb-pill,#14202a)] text-[var(--cb-on-pill,#f3f7f8)]'
                                : 'border-[var(--cb-line-2,rgba(20,32,42,0.25))]'
                            }`}
                          >
                            {selected && <Check className="h-2.5 w-2.5" />}
                          </span>
                        </div>
                        <p className="text-xs text-[var(--cb-muted,#4c5a65)] mt-1.5">{ch.desc}</p>
                      </button>
                    );
                  })}
                </div>

                {/* Live Connected Accounts */}
                <div className="rounded-2xl border border-[var(--cb-line,rgba(20,32,42,0.09))] bg-[var(--cb-well,rgba(20,32,42,0.04))] p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold text-[#111827]">
                      Connected Workspace Accounts
                    </h3>
                    <button
                      type="button"
                      onClick={() => navigate('/app/integrations')}
                      className="inline-flex items-center gap-1 text-xs font-medium text-[#111827] hover:underline"
                    >
                      Manage integrations <ExternalLink className="h-3 w-3" />
                    </button>
                  </div>
                  {integrationsQuery.isLoading ? (
                    <p className="text-xs text-[#6B7280]">Checking connected accounts...</p>
                  ) : mailboxes.length === 0 ? (
                    <p className="text-xs text-[#6B7280]">
                      No account is connected yet. You can finish creating this agent now and connect
                      Gmail, Outlook or HeyReach later in Integrations.
                    </p>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      {mailboxes.map((conn) => (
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
                          {conn.accounts[0]?.accountEmail && conn.accounts[0].accountEmail !== conn.displayName
                            ? ` (${conn.accounts[0].accountEmail})`
                            : ''}
                        </span>
                      ))}
                    </div>
                  )}
                </div>

              </section>
            )}

            {/* ==================== STEP 3: RESPONSE ==================== */}
            {step === 3 && (
              <section className="space-y-6">
                <div>
                  <h2 className="text-sm font-semibold text-[#111827]">
                    AI Model &amp; Response Settings
                  </h2>
                  <p className="text-xs text-[#6B7280] mt-0.5">
                    Pick the LLM model and fine-tune how this agent drafts replies.
                  </p>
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
                        <Cpu className="h-3 w-3" /> No AI key yet. Add one in Providers &amp; Models after this.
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
                      Lower = more consistent. The newest models ignore this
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
                      (written from your answers, fully editable)
                    </span>
                    {draft.customInstructions && (
                      <button
                        type="button"
                        onClick={() => updateDraft('customInstructions', '')}
                        className="ml-2 font-medium text-[#2563EB] hover:underline"
                      >
                        Undo my edits
                      </button>
                    )}
                  </label>
                  <textarea
                    rows={7}
                    value={draft.customInstructions || compiledInstructions}
                    onChange={(e) => updateDraft('customInstructions', e.target.value)}
                    className="w-full rounded-lg border border-[#E5E7EB] bg-white px-3.5 py-3 text-xs font-mono text-[#111827] focus:outline-none focus:ring-2 focus:ring-[#111827]/15 focus:border-[#111827] leading-relaxed"
                  />
                </div>
              </section>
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
                      With Bookings turned on, your agent offers your real free times by itself. Add a
                      link here only if you use another booking tool.
                    </p>
                  </div>
                  <label className="inline-flex items-center gap-2 text-xs font-medium text-[#111827] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={draft.enableMeetingBooking}
                      onChange={(e) => updateDraft('enableMeetingBooking', e.target.checked)}
                      className="rounded border-[#D1D5DB] text-[#111827] focus:ring-[#111827]"
                    />
                    Share a booking link
                  </label>
                </div>

                {draft.enableMeetingBooking && (
                  <>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div>
                        <label className="block text-xs font-medium text-[#111827] mb-1.5">
                          Booking link{' '}
                          <span className="font-normal text-[#9CA3AF]">(optional)</span>
                        </label>
                        <div className="relative">
                          <Link2 className="h-4 w-4 text-[#9CA3AF] absolute left-3 top-3" />
                          <input
                            type="url"
                            value={draft.bookingLink}
                            onChange={(e) => updateDraft('bookingLink', e.target.value)}
                            placeholder="https://cal.com/your-team/intro"
                            className="w-full h-10 rounded-lg border border-[#E5E7EB] bg-white pl-9 pr-3 text-sm text-[#111827] placeholder:text-[#9CA3AF]"
                          />
                        </div>
                      </div>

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
                          Workspace timezone
                        </label>
                        <input
                          type="text"
                          value={draft.timezone}
                          onChange={(e) => updateDraft('timezone', e.target.value)}
                          className="w-full h-10 rounded-lg border border-[#E5E7EB] bg-white px-3 text-sm text-[#111827]"
                        />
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
                    What happens around each reply. Nothing to set up here.
                  </p>
                </div>

                <ul className="space-y-3">
                  {[
                    [
                      'Lead scores stay up to date',
                      'Each time the agent reads a message, the lead gets a new score.',
                    ],
                    [
                      'Complaints always wait for a person',
                      'So do emails the agent is unsure about. They are never answered automatically.',
                    ],
                    [
                      'Unsubscribe requests are respected',
                      'People who opt out stop getting automatic replies.',
                    ],
                  ].map(([title, text]) => (
                    <li
                      key={title}
                      className="flex items-start gap-3 p-4 rounded-xl border border-[#E5E7EB]"
                    >
                      <Check className="h-4 w-4 mt-0.5 text-emerald-600 shrink-0" />
                      <div>
                        <p className="text-sm font-medium text-[#111827]">{title}</p>
                        <p className="text-xs text-[#6B7280] mt-0.5">{text}</p>
                      </div>
                    </li>
                  ))}
                </ul>

                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold text-[#111827]">
                      Workspace Workflows
                    </h3>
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
                      No workflows yet. They run on their own triggers, next to your agents.
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {(workflowsQuery.data ?? []).map((wf) => (
                        <div
                          key={wf.id}
                          className="p-3.5 rounded-xl border border-[#E5E7EB] flex items-center justify-between gap-2"
                        >
                          <span className="text-xs font-medium text-[#111827] flex items-center gap-1.5 truncate">
                            <Workflow className="h-3.5 w-3.5 text-[#4B5563] shrink-0" />
                            {wf.name}
                          </span>
                          <span className="text-[10px] uppercase font-medium text-[#6B7280]">
                            {wf.status}
                          </span>
                        </div>
                      ))}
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
                    Approval Mode &amp; Safeguards
                  </h2>
                  <p className="text-xs text-[#6B7280] mt-0.5">
                    Decide whether replies wait for your approval or send automatically. You can
                    switch modes anytime.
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
                      desc: 'New messages get a reply without you checking it first, once auto-reply is also on in Unified Inbox.',
                    },
                  ].map((opt) => {
                    const selected = draft.executionMode === opt.mode;
                    return (
                      <button
                        key={opt.mode}
                        type="button"
                        onClick={() => updateDraft('executionMode', opt.mode)}
                        className={`text-left p-4 rounded-2xl border transition-all flex flex-col justify-between ${
                          selected
                            ? 'border-[var(--cb-primary,#2a6f9a)] bg-[var(--cb-primary-soft,#d6e8f5)]/45 ring-1 ring-[var(--cb-primary,#2a6f9a)]'
                            : 'border-[var(--cb-line,rgba(20,32,42,0.1))] bg-white/70 hover:bg-white'
                        }`}
                      >
                        <div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-sm font-semibold text-[var(--cb-text,#14202a)]">
                              {opt.title}
                            </span>
                            {opt.badge && (
                              <span className="rounded-full bg-[var(--cb-pill,#14202a)] text-[var(--cb-on-pill,#f3f7f8)] text-[10px] font-semibold px-2.5 py-0.5">
                                {opt.badge}
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-[var(--cb-muted,#4c5a65)] mt-2 leading-relaxed">{opt.desc}</p>
                        </div>
                      </button>
                    );
                  })}
                </div>

                {draft.executionMode === 'AUTONOMOUS' && (
                  <AskFirstPicker value={draft.askFor} onChange={(v) => updateDraft('askFor', v)} />
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-[#111827] mb-1.5">
                      Replies per day, at most
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={5000}
                      value={draft.maxDailyActions}
                      onChange={(e) => updateDraft('maxDailyActions', Number(e.target.value))}
                      className="w-full h-10 rounded-lg border border-[#E5E7EB] bg-white px-3 text-sm text-[#111827]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#111827] mb-1.5">
                      Daily AI usage budget (USD)
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={1000}
                      value={draft.dailyBudgetUsd}
                      onChange={(e) => updateDraft('dailyBudgetUsd', Number(e.target.value))}
                      className="w-full h-10 rounded-lg border border-[#E5E7EB] bg-white px-3 text-sm text-[#111827]"
                    />
                  </div>
                </div>

                {/* Review Summary Box */}
                <div className="rounded-2xl border border-[var(--cb-line,rgba(20,32,42,0.09))] bg-[var(--cb-well,rgba(20,32,42,0.045))] p-4 space-y-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-[var(--cb-text,#14202a)]">
                    <ShieldCheck className="h-4 w-4 text-emerald-600" />
                    Ready to create your Inbox Agent
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1 text-xs">
                    <div>
                      <span className="text-[var(--cb-faint,#64748b)] block">Agent</span>
                      <span className="font-semibold text-[var(--cb-text,#14202a)]">
                        {draft.agentName || 'Unnamed Agent'}
                      </span>
                    </div>
                    <div>
                      <span className="text-[var(--cb-faint,#64748b)] block">Company</span>
                      <span className="font-semibold text-[var(--cb-text,#14202a)]">
                        {draft.companyName || '—'}
                      </span>
                    </div>
                    <div>
                      <span className="text-[var(--cb-faint,#64748b)] block">Objective</span>
                      <span className="font-semibold text-[var(--cb-text,#14202a)]">{draft.mainObjective}</span>
                    </div>
                    <div>
                      <span className="text-[var(--cb-faint,#64748b)] block">Knowledge items</span>
                      <span className="font-semibold text-[var(--cb-text,#14202a)]">
                        {draft.resources.length +
                          (draft.whatCompanyDoes.trim() ? 1 : 0) +
                          (draft.faqText.trim() ? 1 : 0)}{' '}
                        source(s)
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
            className="inline-flex items-center gap-1.5 h-10 px-5 rounded-full border border-[var(--cb-line-2,rgba(20,32,42,0.14))] bg-white/85 hover:bg-white text-xs font-semibold text-[var(--cb-text,#14202a)] transition-colors"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
            Back
          </button>

          <button
            type="button"
            disabled={createAgentMutation.isPending}
            onClick={handleNext}
            className="inline-flex items-center gap-1.5 h-10 px-6 rounded-full bg-[var(--cb-pill,#14202a)] hover:opacity-90 disabled:opacity-60 text-xs font-semibold text-[var(--cb-on-pill,#f3f7f8)] transition-opacity shadow-sm"
          >
            {createAgentMutation.isPending ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Creating agent...
              </>
            ) : step < 6 ? (
              <>
                Continue
                <ChevronRight className="h-3.5 w-3.5" />
              </>
            ) : (
              <>
                <Check className="h-3.5 w-3.5" />
                Create Inbox Agent
              </>
            )}
          </button>
        </div>
      </main>
    </div>
  );
}
