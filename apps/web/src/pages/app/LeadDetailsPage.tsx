import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Building2, Mail, Phone, Globe, Calendar, StickyNote, Sparkles } from 'lucide-react';
import { api, ApiClientError } from '../../lib/api';
import { useAuthStore } from '../../store/auth';
import { useToastStore } from '../../store/toast';
import { Button } from '../../components/ui/Button';
import { Badge, Card, Skeleton } from '../../components/ui/Primitives';
import {
  ActivityTimeline,
  ContactAvatar,
  StatusBadge,
  UserAssignmentDropdown,
  type ActivityEventDTO,
} from '../../components/sales/SalesPrimitives';

interface LeadDetail {
  id: string;
  source: string | null;
  score: number;
  status: string;
  dealValueCents: number;
  stageId: string | null;
  ownerId: string | null;
  notes: string | null;
  customFields?: {
    aiEnrichmentBrief?: {
      domain: string;
      websiteUrl: string;
      companyName: string;
      industry: string;
      companySummary: string;
      valueProposition: string;
      likelyPainPoints: string[];
      suggestedAngles: string[];
      source: 'website' | 'profile';
      enrichedAt: string;
    };
  } | null;
  contact: {
    id: string;
    firstName: string;
    lastName: string | null;
    email: string | null;
    phone: string | null;
    company: string | null;
    website: string | null;
    jobTitle: string | null;
    country: string | null;
    conversations: Array<{ id: string; subject: string | null; channel: string; status: string }>;
  };
  stage: { id: string; name: string } | null;
  owner: { id: string; fullName: string; email: string } | null;
  internalNotes: Array<{
    id: string;
    content: string;
    createdAt: string;
    author: { fullName: string };
  }>;
  followUps: Array<{ id: string; scheduledFor: string; reason: string | null; status: string }>;
  meetings: Array<{ id: string; title: string; startTime: string; status: string }>;
  activityEvents: ActivityEventDTO[];
}

export function LeadDetailsPage() {
  const { id } = useParams<{ id: string }>();
  const queryClient = useQueryClient();
  const { activeOrgId } = useAuthStore();
  const pushToast = useToastStore((s) => s.push);
  const [noteDraft, setNoteDraft] = useState('');

  const leadQuery = useQuery({
    queryKey: ['lead', id],
    queryFn: () => api.get<LeadDetail>(`/leads/${id}`),
    enabled: Boolean(id),
  });

  const pipelinesQuery = useQuery({
    queryKey: ['pipelines', activeOrgId],
    queryFn: () =>
      api.get<Array<{ id: string; name: string; stages: Array<{ id: string; name: string }> }>>(
        '/pipelines'
      ),
    enabled: Boolean(activeOrgId),
  });

  const teamQuery = useQuery({
    queryKey: ['team', activeOrgId],
    queryFn: () =>
      api.get<{ members: Array<{ user: { id: string; fullName: string; email: string } }> }>('/team'),
    enabled: Boolean(activeOrgId),
  });

  const updateMutation = useMutation({
    mutationFn: (payload: Record<string, unknown>) => api.patch(`/leads/${id}`, payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['lead', id] });
      queryClient.invalidateQueries({ queryKey: ['leads'] });
      queryClient.invalidateQueries({ queryKey: ['pipelines'] });
      pushToast({ title: 'Lead updated', variant: 'success' });
    },
    onError: (err) => {
      pushToast({
        title: 'Update failed',
        description: err instanceof ApiClientError ? err.message : 'Request failed',
        variant: 'error',
      });
    },
  });

  const addNoteMutation = useMutation({
    mutationFn: () => api.post(`/leads/${id}/notes`, { content: noteDraft }),
    onSuccess: () => {
      setNoteDraft('');
      queryClient.invalidateQueries({ queryKey: ['lead', id] });
      pushToast({ title: 'Note added', variant: 'success' });
    },
  });

  const enrichMutation = useMutation({
    mutationFn: () =>
      api.post(`/leads/${id}/enrich`, {
        websiteUrl: leadQuery.data?.contact.website ?? undefined,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['lead', id] });
      pushToast({ title: 'AI company research brief updated', variant: 'success' });
    },
    onError: (err) => {
      pushToast({
        title: 'Enrichment failed',
        description: err instanceof ApiClientError ? err.message : 'Unable to research domain',
        variant: 'warning',
      });
    },
  });

  if (leadQuery.isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  const lead = leadQuery.data;
  if (!lead) {
    return <p className="text-sm text-[#6B7280]">Lead not found.</p>;
  }

  const allStages = pipelinesQuery.data?.[0]?.stages ?? [];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Link
            to="/app/leads"
            className="h-8 w-8 rounded-lg border border-[#E5E7EB] bg-white flex items-center justify-center text-[#4B5563] hover:bg-[#F1F3F6]"
          >
            <ArrowLeft className="h-4 w-4" />
          </Link>
          <ContactAvatar
            firstName={lead.contact.firstName}
            lastName={lead.contact.lastName}
            size="lg"
          />
          <div>
            <h1 className="text-xl font-display font-bold text-[#111827]">
              {lead.contact.firstName} {lead.contact.lastName ?? ''}
            </h1>
            <p className="text-xs text-[#6B7280]">
              {lead.contact.jobTitle ? `${lead.contact.jobTitle} at ` : ''}
              {lead.contact.company ?? lead.contact.email ?? lead.contact.phone}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <Badge variant="brand">Score {lead.score}</Badge>
          <Badge variant="neutral">${(lead.dealValueCents / 100).toLocaleString()}</Badge>
          <select
            aria-label="Pipeline stage"
            value={lead.stageId ?? ''}
            onChange={(e) => updateMutation.mutate({ stageId: e.target.value })}
            className="h-8 rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-xs font-medium"
          >
            {allStages.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
          <UserAssignmentDropdown
            value={lead.ownerId}
            members={teamQuery.data?.members ?? []}
            onChange={(ownerId) => updateMutation.mutate({ ownerId })}
          />
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left Column: Contact & Company */}
        <div className="lg:col-span-4 space-y-5">
          <Card className="p-5 space-y-3">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[#6B7280]">
              Contact & Company
            </h2>
            <div className="space-y-2.5 text-xs">
              <p className="flex items-center gap-2 text-[#111827]">
                <Mail className="h-3.5 w-3.5 text-[#6B7280]" /> {lead.contact.email ?? '—'}
              </p>
              <p className="flex items-center justify-between gap-2 text-[#111827]">
                <span className="flex items-center gap-2">
                  <Phone className="h-3.5 w-3.5 text-[#6B7280]" /> {lead.contact.phone ?? '—'}
                </span>
                {lead.contact.phone && (
                  <Link
                    to={`/app/smart-dialer?dial=${encodeURIComponent(lead.contact.phone)}&contactId=${encodeURIComponent(lead.contact.id)}&leadId=${encodeURIComponent(lead.id)}`}
                    className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium text-[#059669] bg-[#ECFDF5] hover:bg-[#D1FAE5] transition-colors"
                  >
                    <Phone className="h-3 w-3" /> Call
                  </Link>
                )}
              </p>
              <p className="flex items-center gap-2 text-[#111827]">
                <Building2 className="h-3.5 w-3.5 text-[#6B7280]" /> {lead.contact.company ?? '—'}
              </p>
              <p className="flex items-center gap-2 text-[#111827]">
                <Globe className="h-3.5 w-3.5 text-[#6B7280]" /> {lead.contact.website ?? '—'}
              </p>
            </div>
            <div className="pt-2 border-t border-[#E5E7EB] flex items-center justify-between text-xs">
              <span className="text-[#6B7280]">Source</span>
              <Badge variant="neutral">{lead.source ?? 'manual'}</Badge>
            </div>
          </Card>

          <Card className="p-5 space-y-3">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[#6B7280]">
              Conversations ({lead.contact.conversations.length})
            </h2>
            {lead.contact.conversations.length === 0 ? (
              <p className="text-xs text-[#6B7280]">No conversations linked yet.</p>
            ) : (
              <div className="space-y-2">
                {lead.contact.conversations.map((c) => (
                  <Link
                    key={c.id}
                    to="/app/inbox"
                    className="block p-2.5 rounded-lg border border-[#E5E7EB] hover:bg-[#F8F9FB]"
                  >
                    <p className="text-xs font-medium text-[#111827]">
                      {c.subject ?? 'Conversation'}
                    </p>
                    <div className="flex items-center gap-2 mt-1">
                      <Badge variant="neutral">{c.channel}</Badge>
                      <StatusBadge status={c.status} />
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </Card>

          <Card className="p-5 space-y-3">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[#6B7280] flex items-center gap-1.5">
              <Calendar className="h-3.5 w-3.5" /> Meetings & Follow-ups
            </h2>
            <p className="text-xs text-[#6B7280]">
              {lead.meetings.length} meeting(s) · {lead.followUps.length} scheduled follow-up(s)
            </p>
          </Card>
        </div>

        {/* Right Column: AI Research Brief, Notes & Activity Timeline */}
        <div className="lg:col-span-8 space-y-5">
          <Card className="p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4" style={{ color: 'var(--cb-primary-ink, #1d5578)' }} />
                <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--cb-muted,#4c5a65)]">
                  AI Company Research Brief
                </h2>
              </div>
              <Button
                size="sm"
                variant="secondary"
                loading={enrichMutation.isPending}
                onClick={() => enrichMutation.mutate()}
              >
                <Sparkles className="h-3.5 w-3.5" />
                {lead.customFields?.aiEnrichmentBrief ? 'Refresh Brief' : 'Research & Enrich'}
              </Button>
            </div>

            {lead.customFields?.aiEnrichmentBrief ? (
              <div className="space-y-3 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="brand">{lead.customFields.aiEnrichmentBrief.industry}</Badge>
                  <Badge variant="neutral">
                    {lead.customFields.aiEnrichmentBrief.source === 'website'
                      ? `Live website: ${lead.customFields.aiEnrichmentBrief.domain}`
                      : 'Profile synthesis'}
                  </Badge>
                  <span className="text-[11px] text-[var(--cb-faint,#64748b)] ml-auto">
                    Updated {new Date(lead.customFields.aiEnrichmentBrief.enrichedAt).toLocaleString()}
                  </span>
                </div>
                <p className="text-[var(--cb-text,#14202a)] leading-relaxed">
                  {lead.customFields.aiEnrichmentBrief.companySummary}
                </p>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
                  <div className="rounded-2xl border border-[var(--cb-line,rgba(20,32,42,0.08))] bg-[var(--cb-well,rgba(20,32,42,0.04))] p-3 space-y-1.5">
                    <p className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--cb-muted,#4c5a65)]">
                      Likely Pain Points
                    </p>
                    <ul className="list-disc pl-4 space-y-1 text-[11.5px] text-[var(--cb-text,#14202a)]">
                      {lead.customFields.aiEnrichmentBrief.likelyPainPoints.map((p, idx) => (
                        <li key={idx}>{p}</li>
                      ))}
                    </ul>
                  </div>
                  <div className="rounded-2xl border border-[var(--cb-line,rgba(20,32,42,0.08))] bg-[var(--cb-well,rgba(20,32,42,0.04))] p-3 space-y-1.5">
                    <p className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--cb-muted,#4c5a65)]">
                      Suggested Sales Angles
                    </p>
                    <ul className="list-disc pl-4 space-y-1 text-[11.5px] text-[var(--cb-text,#14202a)]">
                      {lead.customFields.aiEnrichmentBrief.suggestedAngles.map((a, idx) => (
                        <li key={idx}>{a}</li>
                      ))}
                    </ul>
                  </div>
                </div>
              </div>
            ) : (
              <p className="text-xs text-[var(--cb-muted,#4c5a65)] leading-relaxed">
                Click <strong>Research &amp; Enrich</strong> to scan this lead&rsquo;s company domain and generate tailored pain points &amp; outreach angles automatically injected into AI replies.
              </p>
            )}
          </Card>

          <Card className="p-5 space-y-3">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[#6B7280] flex items-center gap-1.5">
              <StickyNote className="h-3.5 w-3.5" /> Internal Notes
            </h2>
            <div className="flex gap-2">
              <textarea
                rows={2}
                value={noteDraft}
                onChange={(e) => setNoteDraft(e.target.value)}
                placeholder="Add a note about qualification criteria, budget, or next steps..."
                className="flex-1 rounded-lg border border-[#E5E7EB] p-2.5 text-xs focus:outline-none focus:border-[#2563EB]"
              />
              <Button
                size="sm"
                loading={addNoteMutation.isPending}
                disabled={!noteDraft.trim()}
                onClick={() => addNoteMutation.mutate()}
                className="self-end"
              >
                Add Note
              </Button>
            </div>
            <div className="space-y-2 pt-2">
              {lead.internalNotes.map((n) => (
                <div
                  key={n.id}
                  className="p-3 rounded-lg bg-[#FFFBEB] border border-[#FDE68A] text-xs text-[#78350F]"
                >
                  <p>{n.content}</p>
                  <p className="text-[10px] text-[#B45309] mt-1">
                    {n.author.fullName} · {new Date(n.createdAt).toLocaleString()}
                  </p>
                </div>
              ))}
            </div>
          </Card>

          <Card className="p-5 space-y-3">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[#6B7280]">
              Activity Timeline
            </h2>
            <ActivityTimeline events={lead.activityEvents} />
          </Card>
        </div>
      </div>
    </div>
  );
}
