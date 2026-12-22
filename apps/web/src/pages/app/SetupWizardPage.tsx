import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  ArrowRight,
  Mail,
  Linkedin,
  Inbox,
  HelpCircle,
  CheckCircle2,
  Sparkles,
  ExternalLink,
  AlertCircle,
} from 'lucide-react';
import { api, ApiClientError } from '../../lib/api';
import { useAuthStore } from '../../store/auth';
import { useToastStore } from '../../store/toast';
import { Button } from '../../components/ui/Button';
import { Badge } from '../../components/ui/Primitives';

interface WizardDraft {
  step: number;
  channel: 'email_outbound' | 'linkedin' | 'mailbox' | 'unsure';
  agentName: string;
  companyName: string;
  website: string;
  goal: 'book_meetings' | 'qualify_lead' | 'answer_questions' | 'custom';
  customGoal: string;
  approvalMode: 'APPROVAL_REQUIRED' | 'AUTONOMOUS';
  scope: 'workspace' | 'custom_senders';
  selectedTool: string;
  toolApiKey: string;
  toolConnectionName: string;
  connectedIntegrationId: string | null;
}

const STEP_LABELS = [
  'Where it works',
  'Agent name',
  'Company',
  'Website',
  'Goal',
  'Approvals',
  'Scope',
  'Connect tool',
  'Launch',
];

const CONNECT_TOOLS = [
  { id: 'SMARTLEAD', label: 'Smartlead', auth: 'api_key', hint: 'Find it in Smartlead → Settings → Activate API.' },
  { id: 'INSTANTLY', label: 'Instantly', auth: 'api_key', hint: 'Find it in Instantly → Settings → Integrations → API.' },
  { id: 'LEMLIST', label: 'Lemlist', auth: 'api_key', hint: 'Find it in Lemlist → Settings → Integrations.' },
  { id: 'GMAIL', label: 'Gmail', auth: 'oauth2', hint: 'Connect via official Google OAuth 2.0 + PKCE.' },
  { id: 'OUTLOOK', label: 'Outlook / 365', auth: 'oauth2', hint: 'Connect via official Microsoft Graph OAuth 2.0.' },
  { id: 'WHATSAPP_BUSINESS', label: 'WhatsApp Business', auth: 'api_key', hint: 'Uses official Meta Cloud API token.' },
  { id: 'HUBSPOT', label: 'HubSpot', auth: 'api_key', hint: 'Provide your HubSpot Private App token.' },
  { id: 'SLACK', label: 'Slack', auth: 'api_key', hint: 'Provide your Slack Bot token (xoxb-...).' },
];

const STORAGE_KEY = 'neqtra-onboarding-draft-v1';

export function SetupWizardPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user, activeOrgId } = useAuthStore();
  const pushToast = useToastStore((s) => s.push);

  const activeOrg = user?.organizations.find((o) => o.id === activeOrgId) ?? user?.organizations[0];

  const [draft, setDraft] = useState<WizardDraft>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) return JSON.parse(saved) as WizardDraft;
    } catch {
      // ignore storage errors
    }
    return {
      step: 1,
      channel: 'email_outbound',
      agentName: `${user?.fullName ?? 'My'}'s Sales Agent`,
      companyName: activeOrg?.name ?? '',
      website: '',
      goal: 'book_meetings',
      customGoal: '',
      approvalMode: 'APPROVAL_REQUIRED',
      scope: 'workspace',
      selectedTool: 'SMARTLEAD',
      toolApiKey: '',
      toolConnectionName: activeOrg?.name ?? 'Primary Connection',
      connectedIntegrationId: null,
    };
  });

  const [toolVerifyMsg, setToolVerifyMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    // Save everything EXCEPT transient API key to localStorage
    const { toolApiKey: _omit, ...safeDraft } = draft;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...safeDraft, toolApiKey: '' }));
    } catch {
      // ignore
    }
  }, [draft]);

  const update = <K extends keyof WizardDraft>(key: K, value: WizardDraft[K]) =>
    setDraft((prev) => ({ ...prev, [key]: value }));

  const next = () => update('step', Math.min(9, draft.step + 1));
  const back = () => update('step', Math.max(1, draft.step - 1));

  const verifyToolMutation = useMutation({
    mutationFn: async () => {
      setToolVerifyMsg(null);
      const tool = CONNECT_TOOLS.find((t) => t.id === draft.selectedTool)!;
      if (tool.auth === 'oauth2') {
        const res = await api.post<{ authorizationUrl?: string }>(
          `/integrations/${tool.id}/connect`,
          {}
        );
        if (res.authorizationUrl) {
          window.open(res.authorizationUrl, '_blank', 'noopener,noreferrer');
          return { ok: true, text: 'OAuth window opened. Complete authorization in the new tab.' };
        }
        return { ok: false, text: 'OAuth URL was not returned.' };
      }

      const saved = await api.post<{ id: string }>(`/integrations/${tool.id}/connect`, {
        displayName: draft.toolConnectionName || tool.label,
        credentials: { apiKey: draft.toolApiKey, botToken: draft.toolApiKey, accessToken: draft.toolApiKey },
      });
      const test = await api.post<{ ok: boolean; latencyMs: number; error?: string }>(
        `/integrations/${saved.id}/test`
      );
      if (test.ok) {
        update('connectedIntegrationId', saved.id);
        return { ok: true, text: `Verified & connected (${test.latencyMs}ms).` };
      }
      return {
        ok: false,
        text: test.error || 'Credentials saved, but provider verification failed. Check your API key.',
      };
    },
    onSuccess: (res) => {
      setToolVerifyMsg(res);
      queryClient.invalidateQueries({ queryKey: ['integrations'] });
    },
    onError: (err) => {
      setToolVerifyMsg({
        ok: false,
        text: err instanceof ApiClientError ? err.message : 'Verification failed',
      });
    },
  });

  const finishMutation = useMutation({
    mutationFn: async () => {
      // 1. Update org name & website if provided
      if (activeOrgId && draft.companyName.trim()) {
        await api
          .patch(`/organizations/${activeOrgId}`, {
            name: draft.companyName.trim(),
            ...(draft.website.trim().startsWith('http') ? { website: draft.website.trim() } : {}),
          })
          .catch(() => {});
      }

      const goalText =
        draft.goal === 'book_meetings'
          ? 'Get interested leads onto a discovery call or calendar slot.'
          : draft.goal === 'qualify_lead'
            ? 'Qualify inbound leads by understanding fit, team size, and timeline before handoff.'
            : draft.goal === 'answer_questions'
              ? 'Answer product, pricing, and process questions strictly using approved knowledge.'
              : draft.customGoal.trim() || 'Assist inbound sales conversations professionally.';

      const agentType =
        draft.goal === 'book_meetings'
          ? 'MEETING_BOOKING'
          : draft.goal === 'qualify_lead'
            ? 'LEAD_QUALIFICATION'
            : 'SALES_REPLY';

      const channelName =
        draft.channel === 'linkedin'
          ? 'linkedin'
          : 'email';

      const systemInstructions = `You are an AI sales agent representing ${draft.companyName || 'our company'}${draft.website ? ` (${draft.website})` : ''}.
Primary objective: ${goalText}
Scope: ${draft.scope === 'workspace' ? 'Workspace-wide replies for connected inbox.' : 'Targeted replies based on configured senders and filters.'}
Rules: Never invent pricing, discounts, or unverified meeting confirmations. Escalate uncertainty or complaints to a human.`;

      // 2. Create real AI Agent in PostgreSQL
      const agent = await api.post<{ id: string }>('/ai/agents', {
        name: draft.agentName.trim() || `${user?.fullName ?? 'Sales'} Agent`,
        description: goalText,
        type: agentType,
        executionMode: draft.approvalMode,
        businessPurpose: goalText,
        systemInstructions,
        connectedChannels: [channelName],
        automationRules: {
          companyName: draft.companyName.trim(),
          companyWebsite: draft.website.trim(),
          whatCompanyDoes: draft.companyName.trim() ? `${draft.companyName.trim()} (${goalText})` : '',
          customObjective: draft.customGoal.trim(),
          inboundMode:
            draft.channel === 'linkedin'
              ? 'linkedin'
              : draft.channel === 'mailbox'
                ? 'direct_mailbox'
                : 'cold_email',
          selectedOutreachTools: draft.selectedTool ? [draft.selectedTool] : [],
          inboundScope: draft.scope === 'custom_senders' ? 'engaged_only' : 'all_replies',
        },
      });

      // 3. Seed company profile into Knowledge Base if website/company provided
      if (draft.companyName.trim()) {
        await api
          .post('/knowledge/documents', {
            title: `${draft.companyName.trim()} — Company Profile`,
            sourceType: draft.website.trim().startsWith('http') ? 'url' : 'manual',
            ...(draft.website.trim().startsWith('http') ? { sourceUrl: draft.website.trim() } : {}),
            content: `Company Name: ${draft.companyName.trim()}.\nWebsite: ${draft.website.trim() || 'Not provided'}.\nPrimary Sales Agent Goal: ${goalText}`,
          })
          .catch(() => {});
      }

      return agent;
    },
    onSuccess: () => {
      localStorage.removeItem(STORAGE_KEY);
      localStorage.setItem('neqtra-onboarding-done', 'true');
      queryClient.invalidateQueries({ queryKey: ['ai-agents'] });
      queryClient.invalidateQueries({ queryKey: ['knowledge-docs'] });
      pushToast({
        title: 'Your first AI agent is ready!',
        description: 'Test it in the Playground or connect channels anytime.',
        variant: 'success',
      });
      navigate('/app/agents');
    },
    onError: (err) => {
      pushToast({
        title: 'Setup failed',
        description: err instanceof ApiClientError ? err.message : 'Could not create agent',
        variant: 'error',
      });
    },
  });

  const activeToolMeta = CONNECT_TOOLS.find((t) => t.id === draft.selectedTool) ?? CONNECT_TOOLS[0];

  return (
    <div className="min-h-[calc(100vh-5rem)] bg-white rounded-2xl border border-[#E5E7EB] flex items-center justify-center px-6 py-12">
      <div className="w-full max-w-[640px] space-y-8">
        {/* Progress Header */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between text-[11px] font-medium">
            <span className="uppercase tracking-[0.12em] text-[#6B7280]">
              HI {(user?.fullName ?? 'THERE').toUpperCase()}
            </span>
            <span className="text-[#6B7280]">
              Step {draft.step} of 9 · {STEP_LABELS[draft.step - 1]}
            </span>
          </div>

          <div className="grid grid-cols-9 gap-1.5">
            {STEP_LABELS.map((label, idx) => (
              <div
                key={label}
                className={`h-1 rounded-full transition-colors ${
                  idx + 1 <= draft.step ? 'bg-[#111827]' : 'bg-[#E5E7EB]'
                }`}
              />
            ))}
          </div>

          <p className="text-[11px] text-[#9CA3AF]">
            About 2 minutes. Your answers are saved if you leave.
          </p>
        </div>

        {/* STEP 1: Where it works */}
        {draft.step === 1 && (
          <div className="space-y-6">
            <div>
              <h1 className="text-3xl font-display font-bold text-[#111827]">
                Where should this agent work?
              </h1>
              <p className="text-sm text-[#6B7280] mt-2">
                Pick the channel. You&apos;ll connect the actual tool a few steps from now.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              {[
                {
                  id: 'email_outbound',
                  icon: Mail,
                  title: 'Email outbound',
                  desc: 'Replies from Smartlead, Instantly, Lemlist, and outbound sequences.',
                },
                {
                  id: 'linkedin',
                  icon: Linkedin,
                  title: 'LinkedIn (Partner)',
                  desc: 'Policy-compliant LinkedIn partner workflows and sales handoffs.',
                },
                {
                  id: 'mailbox',
                  icon: Inbox,
                  title: 'Gmail or Outlook',
                  desc: 'Draft replies directly from a connected Google or Microsoft mailbox.',
                },
                {
                  id: 'unsure',
                  icon: HelpCircle,
                  title: 'Not sure yet',
                  desc: "We'll set the inbox source later in Integrations.",
                },
              ].map((opt) => {
                const Icon = opt.icon;
                const active = draft.channel === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => update('channel', opt.id as WizardDraft['channel'])}
                    className={`text-left p-5 rounded-xl border transition-all ${
                      active
                        ? 'border-[#111827] ring-1 ring-[#111827] bg-white'
                        : 'border-[#E5E7EB] hover:border-[#D1D5DB] bg-white'
                    }`}
                  >
                    <Icon className="h-4 w-4 text-[#111827] mb-3" />
                    <p className="text-sm font-semibold text-[#111827]">{opt.title}</p>
                    <p className="text-xs text-[#6B7280] mt-1 leading-relaxed">{opt.desc}</p>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* STEP 2: Agent name */}
        {draft.step === 2 && (
          <div className="space-y-6">
            <div>
              <h1 className="text-3xl font-display font-bold text-[#111827]">
                What should we call this agent?
              </h1>
              <p className="text-sm text-[#6B7280] mt-2">
                Internal name only. Leads never see this.
              </p>
            </div>
            <input
              autoFocus
              value={draft.agentName}
              onChange={(e) => update('agentName', e.target.value)}
              placeholder="e.g. Outbound SDR Agent"
              className="w-full h-12 rounded-xl border border-[#D1D5DB] px-4 text-sm text-[#111827] focus:outline-none focus:border-[#111827] focus:ring-2 focus:ring-[#111827]/10"
            />
          </div>
        )}

        {/* STEP 3: Company */}
        {draft.step === 3 && (
          <div className="space-y-6">
            <div>
              <h1 className="text-3xl font-display font-bold text-[#111827]">
                What&apos;s the company name?
              </h1>
              <p className="text-sm text-[#6B7280] mt-2">
                The agent uses this when it talks about who you are.
              </p>
            </div>
            <input
              autoFocus
              value={draft.companyName}
              onChange={(e) => update('companyName', e.target.value)}
              placeholder="Neqtra"
              className="w-full h-12 rounded-xl border border-[#D1D5DB] px-4 text-sm text-[#111827] focus:outline-none focus:border-[#111827] focus:ring-2 focus:ring-[#111827]/10"
            />
          </div>
        )}

        {/* STEP 4: Website */}
        {draft.step === 4 && (
          <div className="space-y-6">
            <div>
              <h1 className="text-3xl font-display font-bold text-[#111827]">
                What&apos;s the company website?
              </h1>
              <p className="text-sm text-[#6B7280] mt-2">
                We&apos;ll save this in your Knowledge Base to ground company context and FAQs.
              </p>
            </div>
            <input
              autoFocus
              type="url"
              value={draft.website}
              onChange={(e) => update('website', e.target.value)}
              placeholder="https://yourcompany.com"
              className="w-full h-12 rounded-xl border border-[#D1D5DB] px-4 text-sm text-[#111827] focus:outline-none focus:border-[#111827] focus:ring-2 focus:ring-[#111827]/10"
            />
          </div>
        )}

        {/* STEP 5: Goal */}
        {draft.step === 5 && (
          <div className="space-y-6">
            <div>
              <h1 className="text-3xl font-display font-bold text-[#111827]">
                What should this agent try to do?
              </h1>
              <p className="text-sm text-[#6B7280] mt-2">
                This is the main context for every draft.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              {[
                { id: 'book_meetings', title: 'Book meetings', desc: 'Get the lead onto a call or calendar.' },
                { id: 'qualify_lead', title: 'Qualify the lead', desc: 'Understand fit before handing off.' },
                { id: 'answer_questions', title: 'Answer questions', desc: 'Handle product, pricing, and process questions.' },
                { id: 'custom', title: 'Something else', desc: 'Describe the goal in your own words.' },
              ].map((g) => (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => update('goal', g.id as WizardDraft['goal'])}
                  className={`text-left p-5 rounded-xl border transition-all ${
                    draft.goal === g.id
                      ? 'border-[#111827] ring-1 ring-[#111827] bg-white'
                      : 'border-[#E5E7EB] hover:border-[#D1D5DB] bg-white'
                  }`}
                >
                  <p className="text-sm font-semibold text-[#111827]">{g.title}</p>
                  <p className="text-xs text-[#6B7280] mt-1">{g.desc}</p>
                </button>
              ))}
            </div>
            {draft.goal === 'custom' && (
              <textarea
                rows={3}
                value={draft.customGoal}
                onChange={(e) => update('customGoal', e.target.value)}
                placeholder="Describe what you want this agent to achieve..."
                className="w-full rounded-xl border border-[#D1D5DB] p-3.5 text-sm focus:outline-none focus:border-[#111827]"
              />
            )}
          </div>
        )}

        {/* STEP 6: Approvals */}
        {draft.step === 6 && (
          <div className="space-y-6">
            <div>
              <h1 className="text-3xl font-display font-bold text-[#111827]">
                Should drafts wait for you?
              </h1>
              <p className="text-sm text-[#6B7280] mt-2">
                You can change this later in agent settings.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              {[
                {
                  id: 'APPROVAL_REQUIRED',
                  title: "I'll review every draft",
                  desc: 'Best for getting started. Nothing sends until you approve it.',
                },
                {
                  id: 'AUTONOMOUS',
                  title: 'Send automatically',
                  desc: 'The agent sends replies on its own within safety guardrails. Switch back anytime.',
                },
              ].map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => update('approvalMode', m.id as WizardDraft['approvalMode'])}
                  className={`text-left p-5 rounded-xl border transition-all ${
                    draft.approvalMode === m.id
                      ? 'border-[#111827] ring-1 ring-[#111827] bg-white'
                      : 'border-[#E5E7EB] hover:border-[#D1D5DB] bg-white'
                  }`}
                >
                  <p className="text-sm font-semibold text-[#111827]">{m.title}</p>
                  <p className="text-xs text-[#6B7280] mt-1.5 leading-relaxed">{m.desc}</p>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* STEP 7: Scope */}
        {draft.step === 7 && (
          <div className="space-y-6">
            <div>
              <h1 className="text-3xl font-display font-bold text-[#111827]">
                Should this be a Workspace Agent?
              </h1>
              <p className="text-sm text-[#6B7280] mt-2 leading-relaxed">
                Workspace Agent replies to everyone in the connected integration. You don&apos;t set
                trigger keywords, clients, or senders.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              {[
                {
                  id: 'workspace',
                  title: 'Yes, Workspace Agent',
                  desc: 'Best if this integration is dedicated to one client or one inbox.',
                },
                {
                  id: 'custom_senders',
                  title: "No, I'll pick senders later",
                  desc: 'Use trigger keywords, clients, and sender accounts in settings.',
                },
              ].map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => update('scope', s.id as WizardDraft['scope'])}
                  className={`text-left p-5 rounded-xl border transition-all ${
                    draft.scope === s.id
                      ? 'border-[#111827] ring-1 ring-[#111827] bg-white'
                      : 'border-[#E5E7EB] hover:border-[#D1D5DB] bg-white'
                  }`}
                >
                  <p className="text-sm font-semibold text-[#111827]">{s.title}</p>
                  <p className="text-xs text-[#6B7280] mt-1.5 leading-relaxed">{s.desc}</p>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* STEP 8: Connect tool */}
        {draft.step === 8 && (
          <div className="space-y-5">
            <div>
              <h1 className="text-3xl font-display font-bold text-[#111827]">
                Connect the tool this agent will read
              </h1>
              <p className="text-sm text-[#6B7280] mt-2">
                Link Smartlead, Instantly, Gmail, or Outlook here. Full agent settings come after
                this.
              </p>
            </div>

            <div className="rounded-2xl border border-[#E5E7EB] p-5 space-y-4 bg-white">
              <div className="space-y-2">
                <p className="text-xs font-semibold text-[#374151]">Connect your tool</p>
                <div className="flex flex-wrap gap-2">
                  {CONNECT_TOOLS.map((tool) => (
                    <button
                      key={tool.id}
                      type="button"
                      onClick={() => {
                        update('selectedTool', tool.id);
                        setToolVerifyMsg(null);
                      }}
                      className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-colors ${
                        draft.selectedTool === tool.id
                          ? 'bg-[#111827] text-white border-[#111827]'
                          : 'bg-white text-[#374151] border-[#E5E7EB] hover:border-[#D1D5DB]'
                      }`}
                    >
                      {tool.label}
                    </button>
                  ))}
                </div>
              </div>

              {activeToolMeta.auth === 'api_key' ? (
                <div className="space-y-3">
                  <div>
                    <label className="block text-xs font-semibold text-[#374151] mb-1">
                      API key
                    </label>
                    <input
                      type="password"
                      value={draft.toolApiKey}
                      onChange={(e) => update('toolApiKey', e.target.value)}
                      placeholder="Paste API key"
                      className="w-full h-10 rounded-lg border border-[#E5E7EB] px-3 text-xs focus:outline-none focus:border-[#111827]"
                    />
                    <p className="text-[11px] text-[#6B7280] mt-1">{activeToolMeta.hint}</p>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#374151] mb-1">
                      Connection name
                    </label>
                    <input
                      value={draft.toolConnectionName}
                      onChange={(e) => update('toolConnectionName', e.target.value)}
                      placeholder={activeOrg?.name ?? 'My Connection'}
                      className="w-full h-10 rounded-lg border border-[#E5E7EB] px-3 text-xs focus:outline-none focus:border-[#111827]"
                    />
                    <p className="text-[11px] text-[#6B7280] mt-1">
                      Only shown inside Neqtra AI, so you can tell connections apart.
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant="secondary"
                    loading={verifyToolMutation.isPending}
                    disabled={!draft.toolApiKey.trim()}
                    onClick={() => verifyToolMutation.mutate()}
                    className="rounded-full px-4"
                  >
                    Verify &amp; connect
                  </Button>
                </div>
              ) : (
                <div className="space-y-3">
                  <p className="text-xs text-[#6B7280]">{activeToolMeta.hint}</p>
                  <Button
                    size="sm"
                    variant="secondary"
                    loading={verifyToolMutation.isPending}
                    onClick={() => verifyToolMutation.mutate()}
                    className="rounded-full px-4"
                  >
                    Connect {activeToolMeta.label} <ExternalLink className="h-3.5 w-3.5" />
                  </Button>
                </div>
              )}

              {toolVerifyMsg && (
                <div
                  className={`p-3 rounded-lg text-xs flex items-center gap-2 ${
                    toolVerifyMsg.ok
                      ? 'bg-[#ECFDF5] text-[#047857] border border-[#A7F3D0]'
                      : 'bg-[#FFFBEB] text-[#B45309] border border-[#FDE68A]'
                  }`}
                >
                  {toolVerifyMsg.ok ? (
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                  ) : (
                    <AlertCircle className="h-4 w-4 shrink-0" />
                  )}
                  <span>{toolVerifyMsg.text}</span>
                </div>
              )}
            </div>
          </div>
        )}

        {/* STEP 9: Launch Summary */}
        {draft.step === 9 && (
          <div className="space-y-6">
            <div>
              <h1 className="text-3xl font-display font-bold text-[#111827]">
                Ready to create your first AI agent
              </h1>
              <p className="text-sm text-[#6B7280] mt-2">
                Review your setup below. You can fine-tune prompts, models, and workflows anytime.
              </p>
            </div>

            <div className="rounded-2xl border border-[#E5E7EB] divide-y divide-[#E5E7EB] bg-[#F8F9FB]/50">
              {[
                { label: 'Agent Name', value: draft.agentName },
                { label: 'Company', value: `${draft.companyName}${draft.website ? ` · ${draft.website}` : ''}` },
                { label: 'Channel', value: draft.channel.replace('_', ' ') },
                { label: 'Primary Goal', value: draft.goal === 'custom' ? draft.customGoal || 'Custom' : draft.goal.replace('_', ' ') },
                { label: 'Approval Policy', value: draft.approvalMode === 'APPROVAL_REQUIRED' ? "I'll review every draft" : 'Send automatically (guardrails active)' },
                { label: 'Scope', value: draft.scope === 'workspace' ? 'Workspace Agent' : 'Pick senders later' },
                { label: 'Connected Tool', value: draft.connectedIntegrationId ? `${activeToolMeta.label} (Verified)` : 'Skipped for now (configure anytime)' },
              ].map((row) => (
                <div key={row.label} className="px-4 py-3 flex items-center justify-between text-xs gap-4">
                  <span className="text-[#6B7280]">{row.label}</span>
                  <span className="font-semibold text-[#111827] text-right capitalize">{row.value}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Footer Controls */}
        <div className="flex items-center justify-between pt-2">
          <div className="flex items-center gap-5">
            {draft.step > 1 && (
              <button
                type="button"
                onClick={back}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[#111827] hover:text-[#4B5563]"
              >
                <ArrowLeft className="h-3.5 w-3.5" /> Back
              </button>
            )}
            {draft.step < 9 && (
              <button
                type="button"
                onClick={() => {
                  if (draft.step === 8) {
                    next();
                  } else {
                    navigate('/app');
                  }
                }}
                className="text-xs font-medium text-[#6B7280] hover:text-[#111827]"
              >
                Skip for now
              </button>
            )}
          </div>

          {draft.step < 9 ? (
            <button
              type="button"
              onClick={next}
              className="inline-flex items-center gap-2 h-11 px-6 rounded-full bg-[#111827] text-white text-xs font-semibold hover:bg-[#1F2937] transition-colors"
            >
              Continue <ArrowRight className="h-3.5 w-3.5" />
            </button>
          ) : (
            <Button
              loading={finishMutation.isPending}
              onClick={() => finishMutation.mutate()}
              className="h-11 px-6 rounded-full"
            >
              <Sparkles className="h-3.5 w-3.5" /> Create Agent &amp; Finish
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
