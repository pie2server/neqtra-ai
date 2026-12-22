import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Clock,
  FileText,
  Inbox,
  Mic,
  Play,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { api, ApiClientError } from '../../lib/api';
import { useToastStore } from '../../store/toast';
import { Drawer } from '../ui/Drawer';
import { Badge, Skeleton } from '../ui/Primitives';
import { Button } from '../ui/Button';

interface CallDetailDTO {
  id: string;
  direction: 'INBOUND' | 'OUTBOUND';
  mode: string;
  fromNumber: string;
  toNumber: string;
  providerName: string;
  status: string;
  disposition: string | null;
  dispositionNotes: string | null;
  startedAt: string;
  answeredAt: string | null;
  endedAt: string | null;
  durationSec: number;
  billableSec: number;
  events: Array<{
    id: string;
    eventType: string;
    fromStatus: string | null;
    toStatus: string | null;
    occurredAt: string;
  }>;
  recordings: Array<{
    id: string;
    mimeType: string;
    sizeBytes: number;
    durationSec: number;
    consentVerified: boolean;
    retentionUntil: string | null;
    createdAt: string;
  }>;
  transcript: {
    id: string;
    provider: string;
    language: string;
    fullText: string;
    segmentsJson: Array<{
      speaker: string;
      startSec: number;
      endSec: number;
      text: string;
    }> | null;
    latencyMs: number | null;
    createdAt: string;
  } | null;
  summary: {
    id: string;
    summaryText: string;
    detectedIntent: string | null;
    leadInterest: string | null;
    qualificationJson: {
      budgetSignal?: string | null;
      requirements?: string | null;
      timeline?: string | null;
      decisionMaker?: string | null;
    } | null;
    objectionsJson: string[] | null;
    recommendedAction: string | null;
    optOutDetected: boolean;
    meetingRequested: boolean;
    callbackRequested: boolean;
    confidenceScore: number | null;
    createdAt: string;
  } | null;
}

interface PlaybackResponse {
  recordingId: string;
  playbackUrl: string;
  expiresAt: string;
  expiresInSec: number;
  mimeType: string;
  durationSec: number;
  consentVerified: boolean;
  retentionUntil: string | null;
}

interface CallDetailDrawerProps {
  callId: string | null;
  onClose: () => void;
}

export function CallDetailDrawer({ callId, onClose }: CallDetailDrawerProps) {
  const qc = useQueryClient();
  const pushToast = useToastStore((s) => s.push);

  const [playback, setPlayback] = useState<PlaybackResponse | null>(null);
  const [showManualTranscript, setShowManualTranscript] = useState(false);
  const [manualText, setManualText] = useState('');
  const [manualLanguage, setManualLanguage] = useState('en');

  const detailQuery = useQuery({
    queryKey: ['dialer-call-detail', callId],
    queryFn: () => api.get<CallDetailDTO>(`/dialer/calls/${callId}`),
    enabled: Boolean(callId),
  });

  const handleError = (err: unknown, fallback: string) => {
    const msg = err instanceof ApiClientError ? err.message : fallback;
    pushToast({ title: fallback, description: msg, variant: 'error' });
  };

  const loadPlaybackMut = useMutation({
    mutationFn: () => api.get<PlaybackResponse>(`/dialer/calls/${callId}/recording/playback-url`),
    onSuccess: (data) => {
      setPlayback(data);
      pushToast({
        title: 'Signed playback URL issued',
        description: `Valid for ${Math.round(data.expiresInSec / 60)} minutes. Access logged.`,
        variant: 'success',
      });
    },
    onError: (err) => handleError(err, 'Unable to load recording'),
  });

  const deleteRecMut = useMutation({
    mutationFn: (recordingId: string) =>
      api.delete<{ deleted: boolean }>(`/dialer/calls/${callId}/recording/${recordingId}`),
    onSuccess: () => {
      setPlayback(null);
      qc.invalidateQueries({ queryKey: ['dialer-call-detail', callId] });
      qc.invalidateQueries({ queryKey: ['dialer-calls'] });
      pushToast({ title: 'Recording deleted', description: 'Soft-deleted and audited.', variant: 'success' });
    },
    onError: (err) => handleError(err, 'Delete recording failed'),
  });

  const transcribeMut = useMutation({
    mutationFn: () => api.post(`/dialer/calls/${callId}/transcribe`, {}),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['dialer-call-detail', callId] });
      qc.invalidateQueries({ queryKey: ['dialer-calls'] });
      pushToast({ title: 'Transcription complete', variant: 'success' });
    },
    onError: (err) => handleError(err, 'Transcription unavailable'),
  });

  const saveTranscriptMut = useMutation({
    mutationFn: () =>
      api.post(`/dialer/calls/${callId}/transcript`, {
        provider: 'authorized-upload',
        language: manualLanguage || 'en',
        fullText: manualText.trim(),
      }),
    onSuccess: () => {
      setManualText('');
      setShowManualTranscript(false);
      qc.invalidateQueries({ queryKey: ['dialer-call-detail', callId] });
      qc.invalidateQueries({ queryKey: ['dialer-calls'] });
      pushToast({ title: 'Transcript saved', variant: 'success' });
    },
    onError: (err) => handleError(err, 'Could not save transcript'),
  });

  const analyzeMut = useMutation({
    mutationFn: () => api.post(`/dialer/calls/${callId}/analyze`, {}),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['dialer-call-detail', callId] });
      qc.invalidateQueries({ queryKey: ['dialer-calls'] });
      pushToast({ title: 'AI call analysis completed', variant: 'success' });
    },
    onError: (err) => handleError(err, 'AI analysis failed'),
  });

  const syncInboxMut = useMutation({
    mutationFn: () =>
      api.post<{ synced: boolean; reason?: string }>(`/dialer/calls/${callId}/sync-inbox`, {}),
    onSuccess: (res) => {
      if (res.synced) {
        pushToast({ title: 'Synced to Unified Inbox (PHONE)', variant: 'success' });
      } else {
        pushToast({
          title: 'No matching contact found',
          description: 'Link a CRM contact or email before syncing to Unified Inbox.',
          variant: 'warning',
        });
      }
    },
    onError: (err) => handleError(err, 'Inbox sync failed'),
  });

  const syncCrmMut = useMutation({
    mutationFn: () =>
      api.post<{ results: Array<{ provider: string; status: string; reason?: string }> }>(
        `/dialer/calls/${callId}/sync-crm`,
        {}
      ),
    onSuccess: (res) => {
      if (res.results.length === 0) {
        pushToast({
          title: 'No connected CRM',
          description: 'Connect HubSpot or GoHighLevel in Integrations to sync calls.',
          variant: 'warning',
        });
        return;
      }
      const summary = res.results.map((r) => `${r.provider}: ${r.status}${r.reason ? ` (${r.reason})` : ''}`).join(', ');
      pushToast({
        title: 'CRM sync finished',
        description: summary,
        variant: res.results.some((r) => r.status === 'failed') ? 'warning' : 'success',
      });
    },
    onError: (err) => handleError(err, 'CRM sync failed'),
  });

  const call = detailQuery.data;
  const activeRecording = call?.recordings[0] ?? null;
  const handleClose = () => {
    setPlayback(null);
    setShowManualTranscript(false);
    setManualText('');
    onClose();
  };

  return (
    <Drawer
      open={Boolean(callId)}
      onClose={handleClose}
      title={call ? `${call.fromNumber} → ${call.toNumber}` : 'Call Details'}
      subtitle={
        call
          ? `${call.direction} · ${call.mode} · ${new Date(call.startedAt).toLocaleString()}`
          : 'Loading call session...'
      }
      widthClass="w-full max-w-[540px]"
    >
      {detailQuery.isLoading ? (
        <div className="space-y-3">
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-28 w-full" />
          <Skeleton className="h-32 w-full" />
        </div>
      ) : !call ? (
        <p className="text-xs text-[#6B7280]">Call session could not be loaded.</p>
      ) : (
        <div className="space-y-5 text-xs">
          {/* Summary Badges & Metadata */}
          <div className="rounded-xl border border-[#E5E7EB] bg-[#F8FAFC] p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge
                variant={
                  call.status === 'COMPLETED'
                    ? 'success'
                    : call.status === 'FAILED'
                      ? 'danger'
                      : 'warning'
                }
              >
                {call.status}
              </Badge>
              {call.disposition && (
                <Badge variant={call.disposition === 'DO_NOT_CALL' ? 'danger' : 'brand'}>
                  {call.disposition.replace(/_/g, ' ')}
                </Badge>
              )}
              <Badge variant="neutral">{call.providerName}</Badge>
            </div>
            <div className="grid grid-cols-3 gap-2 pt-1">
              <div>
                <span className="text-[10px] uppercase tracking-wider text-[#6B7280] block">Duration</span>
                <span className="font-semibold text-[#111827] tabular-nums">{call.durationSec}s</span>
              </div>
              <div>
                <span className="text-[10px] uppercase tracking-wider text-[#6B7280] block">Billable</span>
                <span className="font-semibold text-[#111827] tabular-nums">{call.billableSec}s</span>
              </div>
              <div>
                <span className="text-[10px] uppercase tracking-wider text-[#6B7280] block">Answered</span>
                <span className="font-medium text-[#111827]">
                  {call.answeredAt ? new Date(call.answeredAt).toLocaleTimeString() : '—'}
                </span>
              </div>
            </div>
            {call.dispositionNotes && (
              <p className="text-[#4B5563] border-t border-[#E5E7EB] pt-2">{call.dispositionNotes}</p>
            )}
            <div className="flex flex-wrap items-center gap-2 border-t border-[#E5E7EB] pt-2.5">
              <Button
                size="sm"
                variant="secondary"
                className="h-7 px-2.5"
                disabled={syncInboxMut.isPending}
                onClick={() => syncInboxMut.mutate()}
              >
                <Inbox className="h-3 w-3 mr-1" />
                {syncInboxMut.isPending ? 'Syncing...' : 'Sync to Inbox'}
              </Button>
              <Button
                size="sm"
                variant="secondary"
                className="h-7 px-2.5"
                disabled={syncCrmMut.isPending}
                onClick={() => syncCrmMut.mutate()}
              >
                <RefreshCw className="h-3 w-3 mr-1" />
                {syncCrmMut.isPending ? 'Syncing...' : 'Sync to CRM'}
              </Button>
            </div>
          </div>

          {/* Recording Playback Section */}
          <section className="rounded-xl border border-[#E5E7EB] p-3.5 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 font-semibold text-[#111827]">
                <Mic className="h-3.5 w-3.5 text-[#0F9D6B]" />
                <span>Call Recording</span>
              </div>
              {activeRecording && (
                <Badge variant={activeRecording.consentVerified ? 'success' : 'warning'}>
                  <ShieldCheck className="h-3 w-3 mr-1" />
                  {activeRecording.consentVerified ? 'Consent Verified' : 'Unverified'}
                </Badge>
              )}
            </div>

            {!activeRecording ? (
              <p className="text-[#6B7280]">
                No recording stored for this call. Recording is disabled by default in workspace settings until consent notices are enabled.
              </p>
            ) : (
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[#6B7280]">
                  <span>
                    {activeRecording.mimeType} · {activeRecording.durationSec}s
                    {activeRecording.retentionUntil &&
                      ` · Retains until ${new Date(activeRecording.retentionUntil).toLocaleDateString()}`}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <Button
                      size="sm"
                      variant="secondary"
                      className="h-7 px-2.5"
                      onClick={() => loadPlaybackMut.mutate()}
                      disabled={loadPlaybackMut.isPending}
                    >
                      <Play className="h-3 w-3 mr-1" />
                      {playback ? 'Refresh Link' : 'Load Recording'}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 px-2 text-red-600 hover:bg-red-50"
                      onClick={() => {
                        if (window.confirm('Soft-delete this call recording? This action is audited.')) {
                          deleteRecMut.mutate(activeRecording.id);
                        }
                      }}
                      disabled={deleteRecMut.isPending}
                      aria-label="Delete recording"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>

                {playback && (
                  <div className="space-y-1.5 rounded-lg bg-[#F8FAFC] border border-[#E5E7EB] p-2.5">
                    <audio controls src={playback.playbackUrl} className="w-full h-9" />
                    <p className="text-[10.5px] text-[#6B7280] flex items-center gap-1">
                      <Clock className="h-3 w-3" />
                      Private signed URL expires at {new Date(playback.expiresAt).toLocaleTimeString()} (access logged).
                    </p>
                  </div>
                )}
              </div>
            )}
          </section>

          {/* Transcript Section */}
          <section className="rounded-xl border border-[#E5E7EB] p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 font-semibold text-[#111827]">
                <FileText className="h-3.5 w-3.5 text-[#0F9D6B]" />
                <span>Transcript</span>
                {call.transcript && (
                  <Badge variant="neutral">
                    {call.transcript.provider} · {call.transcript.language}
                  </Badge>
                )}
              </div>
              <div className="flex items-center gap-1.5">
                {activeRecording && (
                  <Button
                    size="sm"
                    variant="secondary"
                    className="h-7 px-2.5"
                    onClick={() => transcribeMut.mutate()}
                    disabled={transcribeMut.isPending}
                  >
                    {transcribeMut.isPending ? 'Transcribing...' : 'Transcribe'}
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2 text-[#4B5563]"
                  onClick={() => setShowManualTranscript((v) => !v)}
                >
                  {showManualTranscript ? 'Cancel' : call.transcript ? 'Replace' : 'Paste Authorized'}
                </Button>
              </div>
            </div>

            {showManualTranscript && (
              <div className="space-y-2 rounded-lg border border-[#E5E7EB] bg-[#F8FAFC] p-2.5">
                <div className="flex items-center gap-2">
                  <label className="text-[11px] text-[#4B5563]">Language:</label>
                  <input
                    value={manualLanguage}
                    onChange={(e) => setManualLanguage(e.target.value)}
                    className="h-7 w-20 px-2 rounded-md border border-[#E5E7EB] bg-white text-xs"
                    placeholder="en"
                  />
                </div>
                <textarea
                  value={manualText}
                  onChange={(e) => setManualText(e.target.value)}
                  rows={4}
                  placeholder="Paste an authorized call transcript (use if faster-whisper worker is not yet configured)..."
                  className="w-full p-2 rounded-lg border border-[#E5E7EB] bg-white text-xs text-[#111827] focus:outline-none focus:ring-2 focus:ring-[#0F9D6B]/30"
                />
                <div className="flex justify-end">
                  <Button
                    size="sm"
                    className="h-7 px-3"
                    disabled={!manualText.trim() || saveTranscriptMut.isPending}
                    onClick={() => saveTranscriptMut.mutate()}
                  >
                    {saveTranscriptMut.isPending ? 'Saving...' : 'Save Transcript'}
                  </Button>
                </div>
              </div>
            )}

            {!call.transcript ? (
              <p className="text-[#6B7280]">
                No transcript available yet. Run transcription with `faster-whisper` (requires `WHISPER_SERVICE_URL` and an active recording) or paste an authorized transcript.
              </p>
            ) : call.transcript.segmentsJson && call.transcript.segmentsJson.length > 0 ? (
              <div className="max-h-56 overflow-y-auto space-y-2 pr-1">
                {call.transcript.segmentsJson.map((seg, idx) => (
                  <div key={idx} className="rounded-lg bg-[#F8FAFC] border border-[#F1F5F9] p-2">
                    <div className="flex items-center justify-between text-[10.5px] text-[#6B7280] mb-0.5">
                      <span className="font-semibold text-[#111827]">{seg.speaker}</span>
                      <span className="tabular-nums">
                        {seg.startSec.toFixed(1)}s – {seg.endSec.toFixed(1)}s
                      </span>
                    </div>
                    <p className="text-[#374151] leading-relaxed">{seg.text}</p>
                  </div>
                ))}
              </div>
            ) : (
              <div className="max-h-56 overflow-y-auto rounded-lg bg-[#F8FAFC] border border-[#F1F5F9] p-3 text-[#374151] whitespace-pre-wrap leading-relaxed">
                {call.transcript.fullText}
              </div>
            )}
          </section>

          {/* AI Analysis Section */}
          <section className="rounded-xl border border-[#E5E7EB] p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 font-semibold text-[#111827]">
                <Sparkles className="h-3.5 w-3.5 text-[#0F9D6B]" />
                <span>AI Call Summary & Qualification</span>
              </div>
              <Button
                size="sm"
                variant="secondary"
                className="h-7 px-2.5"
                disabled={!call.transcript || analyzeMut.isPending}
                onClick={() => analyzeMut.mutate()}
              >
                {analyzeMut.isPending ? 'Analyzing...' : call.summary ? 'Re-analyze' : 'Analyze with AI'}
              </Button>
            </div>

            {!call.summary ? (
              <p className="text-[#6B7280]">
                Save or generate a transcript first, then run metered AI analysis through the NEQTRA AI Gateway (1 credit).
              </p>
            ) : (
              <div className="space-y-3">
                <div className="rounded-lg bg-amber-50/70 border border-amber-200 px-2.5 py-1.5 text-[10.5px] text-amber-800 flex items-center gap-1.5">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                  <span>
                    AI-inferred signals
                    {typeof call.summary.confidenceScore === 'number'
                      ? ` (${Math.round(call.summary.confidenceScore * 100)}% confidence)`
                      : ''}{' '}
                    — verify before sending pricing or commitments.
                  </span>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {call.summary.detectedIntent && (
                    <Badge variant="brand">{call.summary.detectedIntent.replace(/_/g, ' ')}</Badge>
                  )}
                  {call.summary.leadInterest && (
                    <Badge variant="neutral">Interest: {call.summary.leadInterest}</Badge>
                  )}
                  {call.summary.optOutDetected && <Badge variant="danger">Opt-Out Detected</Badge>}
                  {call.summary.meetingRequested && <Badge variant="success">Meeting Requested</Badge>}
                  {call.summary.callbackRequested && <Badge variant="warning">Callback Requested</Badge>}
                </div>

                <p className="text-[#111827] leading-relaxed">{call.summary.summaryText}</p>

                {call.summary.qualificationJson && (
                  <div className="grid grid-cols-2 gap-2">
                    {[
                      { label: 'Budget Signal', value: call.summary.qualificationJson.budgetSignal },
                      { label: 'Timeline', value: call.summary.qualificationJson.timeline },
                      { label: 'Decision Maker', value: call.summary.qualificationJson.decisionMaker },
                      { label: 'Requirements', value: call.summary.qualificationJson.requirements },
                    ].map((item) => (
                      <div key={item.label} className="rounded-lg bg-[#F8FAFC] border border-[#F1F5F9] p-2">
                        <span className="block text-[10px] uppercase tracking-wider text-[#6B7280]">
                          {item.label}
                        </span>
                        <span className="text-[#111827]">{item.value || 'Not stated'}</span>
                      </div>
                    ))}
                  </div>
                )}

                {call.summary.objectionsJson && call.summary.objectionsJson.length > 0 && (
                  <div>
                    <span className="block text-[10px] uppercase tracking-wider text-[#6B7280] mb-1">
                      Objections
                    </span>
                    <ul className="list-disc pl-4 space-y-0.5 text-[#374151]">
                      {call.summary.objectionsJson.map((obj, idx) => (
                        <li key={idx}>{obj}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {call.summary.recommendedAction && (
                  <div className="rounded-lg bg-[#ECFDF5] border border-[#A7F3D0] p-2.5 text-[#065F46]">
                    <span className="block text-[10px] font-semibold uppercase tracking-wider mb-0.5">
                      Recommended Next Action
                    </span>
                    <span>{call.summary.recommendedAction}</span>
                  </div>
                )}
              </div>
            )}
          </section>

          {/* Lifecycle Event Timeline */}
          <section className="rounded-xl border border-[#E5E7EB] p-3.5 space-y-2.5">
            <div className="flex items-center gap-1.5 font-semibold text-[#111827]">
              <Clock className="h-3.5 w-3.5 text-[#6B7280]" />
              <span>Lifecycle Events ({call.events.length})</span>
            </div>
            {call.events.length === 0 ? (
              <p className="text-[#6B7280]">No lifecycle events logged yet.</p>
            ) : (
              <ol className="space-y-1.5 border-l border-[#E5E7EB] pl-3 ml-1">
                {call.events.map((ev) => (
                  <li key={ev.id} className="flex items-start justify-between gap-2">
                    <div>
                      <span className="font-medium text-[#111827]">{ev.eventType}</span>
                      {ev.toStatus && (
                        <span className="text-[#6B7280]">
                          {' '}
                          ({ev.fromStatus ? `${ev.fromStatus} → ` : ''}
                          {ev.toStatus})
                        </span>
                      )}
                    </div>
                    <span className="text-[10.5px] text-[#9CA3AF] shrink-0 tabular-nums">
                      {new Date(ev.occurredAt).toLocaleTimeString()}
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </section>
        </div>
      )}
    </Drawer>
  );
}
