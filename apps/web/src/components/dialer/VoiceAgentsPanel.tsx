import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bot, CheckCircle2, ExternalLink, Mic, Plus, Power, Trash2 } from 'lucide-react';
import { api, ApiClientError } from '../../lib/api';
import { useAuthStore } from '../../store/auth';
import { useToastStore } from '../../store/toast';
import { Badge, Card, EmptyState, Skeleton } from '../ui/Primitives';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';
import { Modal } from '../ui/Modal';

export interface VoiceAgentRow {
  id: string;
  name: string;
  dograhWorkflowId: number | null;
  language: string;
  voiceProvider: string;
  voiceId: string;
  sttProvider: string;
  llmProvider: string;
  systemScript: string;
  enabled: boolean;
  versions: Array<{ id: string; version: number }>;
  _count: { executions: number };
}

interface VoiceProvidersDTO {
  dograhConfigured: boolean;
  dograhUiUrl?: string;
  dograhHealth: {
    connected: boolean;
    version: string | null;
    authConfigured: boolean;
    activeCalls: number | null;
    latencyMs: number;
  };
  stt: Array<{ id: string; label: string; license: string; configured: boolean }>;
  llm: Array<{ id: string; label: string; license: string; configured: boolean }>;
  tts: Array<{ id: string; label: string; license: string; configured: boolean }>;
}

export function VoiceAgentsPanel({ workspaceId }: { workspaceId: string | null }) {
  const qc = useQueryClient();
  const pushToast = useToastStore((s) => s.push);
  const isPlatformAdmin = useAuthStore((s) => Boolean(s.user?.isPlatformAdmin));

  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState({
    name: '',
    dograhWorkflowId: '',
    language: 'en-US',
    voiceProvider: 'piper',
    voiceId: 'en_US-lessac-medium',
    sttProvider: 'faster-whisper',
    llmProvider: 'neqtra-gateway',
    systemScript:
      'Hi, I am an AI sales assistant from your team. I am calling to follow up on your inquiry and see if you would like to schedule a quick demo. If you prefer not to be contacted, just let me know and I will remove your number immediately.',
  });

  const providersQuery = useQuery({
    queryKey: ['dialer-voice-providers'],
    queryFn: () => api.get<VoiceProvidersDTO>('/dialer/voice-providers'),
    enabled: Boolean(workspaceId),
  });

  const agentsQuery = useQuery({
    queryKey: ['dialer-voice-agents', workspaceId],
    queryFn: () => api.get<VoiceAgentRow[]>('/dialer/voice-agents'),
    enabled: Boolean(workspaceId),
  });

  const createMutation = useMutation({
    mutationFn: () =>
      api.post('/dialer/voice-agents', {
        ...form,
        dograhWorkflowId: form.dograhWorkflowId.trim() ? Number(form.dograhWorkflowId) : null,
        enabled: false,
      }),
    onSuccess: () => {
      pushToast({ title: 'Voice Agent created (disabled by default)', variant: 'success' });
      setCreateOpen(false);
      setForm((s) => ({ ...s, name: '', dograhWorkflowId: '' }));
      void qc.invalidateQueries({ queryKey: ['dialer-voice-agents'] });
    },
    onError: (e) =>
      pushToast({
        title: 'Create voice agent failed',
        description: e instanceof ApiClientError ? e.message : 'Check configuration',
        variant: 'error',
      }),
  });

  const toggleMutation = useMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) =>
      api.patch(`/dialer/voice-agents/${id}`, { enabled }),
    onSuccess: () => {
      pushToast({ title: 'Voice Agent updated', variant: 'success' });
      void qc.invalidateQueries({ queryKey: ['dialer-voice-agents'] });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/dialer/voice-agents/${id}`),
    onSuccess: () => {
      pushToast({ title: 'Voice Agent removed', variant: 'success' });
      void qc.invalidateQueries({ queryKey: ['dialer-voice-agents'] });
    },
  });

  const providers = providersQuery.data;
  const agents = agentsQuery.data ?? [];

  return (
    <Card className="p-5 rounded-2xl border-[#E5E7EB] space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="h-8 w-8 rounded-xl bg-emerald-50 border border-emerald-200/80 text-emerald-700 flex items-center justify-center shrink-0">
            <Bot className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-[#111827]">Dograh AI Voice Agents</h2>
            <p className="text-[11px] text-[#6B7280]">
              Self-hosted voice agents connected via verified Dograh OSS v1.55.0 APIs.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {providers && (
            <Badge variant={providers.dograhHealth.connected ? 'success' : 'warning'}>
              {providers.dograhHealth.connected
                ? `Dograh v${providers.dograhHealth.version ?? 'OK'} · ${providers.dograhHealth.authConfigured ? 'Key Set' : 'No API Key'}`
                : 'Dograh Offline'}
            </Badge>
          )}
          <Button
            size="sm"
            onClick={() => setCreateOpen(true)}
            className="bg-[#059669] hover:bg-[#047857] text-white border-0"
          >
            <Plus className="h-3.5 w-3.5" /> New Voice Agent
          </Button>
        </div>
      </div>

      {/* Pipeline Capability Summary */}
      {providers && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-[11px]">
          {[
            { title: 'STT Providers', list: providers.stt },
            { title: 'LLM Gateways', list: providers.llm },
            { title: 'TTS Voices', list: providers.tts },
          ].map((col) => (
            <div key={col.title} className="p-3 rounded-xl bg-[#F8FAFC] border border-[#E5E7EB] space-y-1.5">
              <p className="font-semibold uppercase tracking-wider text-[10px] text-[#6B7280]">
                {col.title}
              </p>
              {col.list.map((p) => (
                <div key={p.id} className="flex items-center justify-between gap-2">
                  <span className="text-[#111827] truncate">{p.label}</span>
                  {p.configured ? (
                    <CheckCircle2 className="h-3 w-3 text-emerald-600 shrink-0" />
                  ) : (
                    <span className="text-[10px] text-[#9CA3AF] shrink-0">env</span>
                  )}
                </div>
              ))}
            </div>
          ))}
        </div>
      )}

      {agentsQuery.isLoading ? (
        <Skeleton className="h-20 w-full rounded-xl" />
      ) : agents.length === 0 ? (
        <EmptyState
          icon={<Bot className="h-5 w-5" />}
          title="No AI voice agents configured"
          description="Create a voice agent, then press Sync to set it up on the voice server. It stays off until you turn it on."
        />
      ) : (
        <div className="divide-y divide-[#F1F5F9] border border-[#E5E7EB] rounded-xl">
          {agents.map((agent) => (
            <div key={agent.id} className="p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-semibold text-[#111827]">{agent.name}</span>
                  <Badge variant={agent.enabled ? 'success' : 'neutral'}>
                    {agent.enabled ? 'Enabled' : 'Disabled'}
                  </Badge>
                  {agent.dograhWorkflowId ? (
                    <span className="text-[10.5px] font-mono text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-md">
                      Dograh #{agent.dograhWorkflowId}
                    </span>
                  ) : (
                    <span className="text-[10.5px] font-mono text-amber-700 bg-amber-50 px-2 py-0.5 rounded-md">
                      Unlinked workflow
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-[#6B7280] mt-1">
                  {agent.language} · STT: {agent.sttProvider} · LLM: {agent.llmProvider} · TTS: {agent.voiceProvider} ({agent.voiceId}) · v{agent.versions[0]?.version ?? 1} · {agent._count.executions} run(s)
                </p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {agent.dograhWorkflowId && (
                  <Button
                    size="sm"
                    variant="secondary"
                    className="h-7 px-2.5 text-emerald-700 border-emerald-200 bg-emerald-50/70 hover:bg-emerald-100/80"
                    title={`Open Dograh #${agent.dograhWorkflowId} live browser WebRTC test`}
                    onClick={() => {
                      const base = (providers?.dograhUiUrl || 'http://localhost:3010').replace(/\/+$/, '');
                      window.open(`${base}/workflow/${agent.dograhWorkflowId}`, '_blank', 'noopener,noreferrer');
                    }}
                  >
                    <Mic className="h-3 w-3" /> Test in Browser <ExternalLink className="h-2.5 w-2.5 opacity-70" />
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="secondary"
                  className="h-7 px-2.5"
                  onClick={() => toggleMutation.mutate({ id: agent.id, enabled: !agent.enabled })}
                >
                  <Power className="h-3 w-3" /> {agent.enabled ? 'Disable' : 'Enable'}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2 text-rose-600 hover:bg-rose-50"
                  onClick={() => deleteMutation.mutate(agent.id)}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}

      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Create Dograh AI Voice Agent"
        description="New agents default to disabled. Non-commercial voice IDs are automatically blocked."
        footer={
          <>
            <Button size="sm" variant="secondary" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              loading={createMutation.isPending}
              disabled={!form.name.trim()}
              onClick={() => createMutation.mutate()}
              className="bg-[#059669] hover:bg-[#047857] text-white border-0"
            >
              Save Voice Agent
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="Agent Name"
              placeholder="Outbound Qualification Bot"
              value={form.name}
              onChange={(e) => setForm((s) => ({ ...s, name: e.target.value }))}
            />
            {/* Customers get their own workflow with Sync; the voice server is shared */}
            {isPlatformAdmin && (
              <Input
                label="Dograh Workflow ID (optional)"
                placeholder="e.g. 12"
                type="number"
                value={form.dograhWorkflowId}
                onChange={(e) => setForm((s) => ({ ...s, dograhWorkflowId: e.target.value }))}
              />
            )}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <Input
              label="Language"
              value={form.language}
              onChange={(e) => setForm((s) => ({ ...s, language: e.target.value }))}
            />
            <Input
              label="Voice ID (commercial-safe)"
              value={form.voiceId}
              onChange={(e) => setForm((s) => ({ ...s, voiceId: e.target.value }))}
            />
          </div>

          <div className="grid grid-cols-3 gap-2">
            <div>
              <label className="block text-[11px] font-semibold text-[#374151] mb-1">STT</label>
              <select
                value={form.sttProvider}
                onChange={(e) => setForm((s) => ({ ...s, sttProvider: e.target.value }))}
                className="w-full h-8 px-2 rounded-lg border border-[#E5E7EB] text-xs"
              >
                <option value="faster-whisper">faster-whisper</option>
                <option value="deepgram">Deepgram</option>
                <option value="openai-whisper-cloud">OpenAI Audio</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#374151] mb-1">LLM</label>
              <select
                value={form.llmProvider}
                onChange={(e) => setForm((s) => ({ ...s, llmProvider: e.target.value }))}
                className="w-full h-8 px-2 rounded-lg border border-[#E5E7EB] text-xs"
              >
                <option value="neqtra-gateway">NEQTRA Gateway</option>
                <option value="ollama">Ollama (Local)</option>
                <option value="openai-compatible">OpenAI-Compat</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[#374151] mb-1">TTS</label>
              <select
                value={form.voiceProvider}
                onChange={(e) => setForm((s) => ({ ...s, voiceProvider: e.target.value }))}
                className="w-full h-8 px-2 rounded-lg border border-[#E5E7EB] text-xs"
              >
                <option value="piper">Piper TTS</option>
                <option value="elevenlabs">ElevenLabs</option>
                <option value="cartesia">Cartesia</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#374151] mb-1">
              Approved Script &amp; Qualification Instructions
            </label>
            <textarea
              rows={4}
              value={form.systemScript}
              onChange={(e) => setForm((s) => ({ ...s, systemScript: e.target.value }))}
              className="w-full p-2.5 rounded-xl border border-[#E5E7EB] text-xs"
            />
          </div>
        </div>
      </Modal>
    </Card>
  );
}
