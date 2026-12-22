import { useState } from 'react';
import { DialogOverlay } from '../../components/ui/Modal';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, DollarSign, TrendingUp } from 'lucide-react';
import { api, ApiClientError } from '../../lib/api';
import { useAuthStore } from '../../store/auth';
import { useToastStore } from '../../store/toast';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Badge, Card, Skeleton } from '../../components/ui/Primitives';
import { ContactAvatar } from '../../components/sales/SalesPrimitives';

interface PipelineStageDTO {
  id: string;
  name: string;
  position: number;
  probability: number;
  color: string;
  isWon: boolean;
  isLost: boolean;
  leadCount: number;
  totalValueCents: number;
  expectedRevenueCents: number;
  leads: Array<{
    id: string;
    score: number;
    dealValueCents: number;
    contact: { firstName: string; lastName: string | null; email: string | null; company: string | null };
    owner: { id: string; fullName: string } | null;
  }>;
}

interface PipelineDTO {
  id: string;
  name: string;
  isDefault: boolean;
  totalDealValueCents: number;
  expectedRevenueCents: number;
  stages: PipelineStageDTO[];
}

export function PipelinePage() {
  const queryClient = useQueryClient();
  const { activeOrgId, activeWorkspaceId } = useAuthStore();
  const pushToast = useToastStore((s) => s.push);

  const [selectedPipelineId, setSelectedPipelineId] = useState<string | null>(null);
  const [draggingLeadId, setDraggingLeadId] = useState<string | null>(null);
  const [newStageOpen, setNewStageOpen] = useState(false);
  const [stageName, setStageName] = useState('');
  const [stageProb, setStageProb] = useState('40');

  const pipelinesQuery = useQuery({
    queryKey: ['pipelines', activeOrgId, activeWorkspaceId],
    queryFn: () => api.get<PipelineDTO[]>('/pipelines'),
    enabled: Boolean(activeOrgId),
  });

  const activePipeline =
    pipelinesQuery.data?.find((p) => p.id === selectedPipelineId) ?? pipelinesQuery.data?.[0];

  const moveLeadMutation = useMutation({
    mutationFn: (payload: { leadId: string; targetStageId: string }) =>
      api.post('/pipelines/move-lead', payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['pipelines'] });
      queryClient.invalidateQueries({ queryKey: ['leads'] });
      pushToast({ title: 'Lead moved to new stage', variant: 'success' });
    },
    onError: (err) => {
      pushToast({
        title: 'Move failed',
        description: err instanceof ApiClientError ? err.message : 'Unable to move lead',
        variant: 'error',
      });
    },
  });

  const createStageMutation = useMutation({
    mutationFn: () =>
      api.post(`/pipelines/${activePipeline!.id}/stages`, {
        name: stageName,
        probability: Number(stageProb) || 25,
      }),
    onSuccess: () => {
      setNewStageOpen(false);
      setStageName('');
      queryClient.invalidateQueries({ queryKey: ['pipelines'] });
      pushToast({ title: 'Pipeline stage created', variant: 'success' });
    },
  });

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-display font-bold text-[#111827]">Sales Pipeline</h1>
          <p className="text-xs text-[#6B7280] mt-0.5">
            Drag and drop leads across stages with real-time deal value and weighted revenue.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {pipelinesQuery.data && pipelinesQuery.data.length > 1 && (
            <select
              value={activePipeline?.id ?? ''}
              onChange={(e) => setSelectedPipelineId(e.target.value)}
              className="h-8 rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-xs font-medium"
            >
              {pipelinesQuery.data.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          )}
          <Button size="sm" variant="secondary" onClick={() => setNewStageOpen(true)}>
            <Plus className="h-3.5 w-3.5" /> Add Stage
          </Button>
        </div>
      </div>

      {/* Pipeline KPIs */}
      {activePipeline && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <Card className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs text-[#6B7280]">Total Pipeline Value</p>
              <p className="text-xl font-display font-bold text-[#111827] mt-1 tabular-nums">
                ${(activePipeline.totalDealValueCents / 100).toLocaleString()}
              </p>
            </div>
            <DollarSign className="h-5 w-5 text-[#6B7280]" />
          </Card>
          <Card className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs text-[#6B7280]">Expected Weighted Revenue</p>
              <p className="text-xl font-display font-bold text-[#059669] mt-1 tabular-nums">
                ${(activePipeline.expectedRevenueCents / 100).toLocaleString()}
              </p>
            </div>
            <TrendingUp className="h-5 w-5 text-[#059669]" />
          </Card>
          <Card className="p-4">
            <p className="text-xs text-[#6B7280]">Active Stages</p>
            <p className="text-xl font-display font-bold text-[#111827] mt-1 tabular-nums">
              {activePipeline.stages.length}
            </p>
          </Card>
        </div>
      )}

      {/* Kanban Board */}
      {pipelinesQuery.isLoading ? (
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          <Skeleton className="h-96" />
          <Skeleton className="h-96" />
          <Skeleton className="h-96" />
          <Skeleton className="h-96" />
        </div>
      ) : (
        <div className="flex gap-4 overflow-x-auto pb-4">
          {activePipeline?.stages.map((stage) => (
            <div
              key={stage.id}
              onDragOver={(e) => e.preventDefault()}
              onDrop={() => {
                if (draggingLeadId) {
                  moveLeadMutation.mutate({ leadId: draggingLeadId, targetStageId: stage.id });
                  setDraggingLeadId(null);
                }
              }}
              className="w-72 shrink-0 bg-[#F1F3F6]/70 border border-[#E5E7EB] rounded-xl flex flex-col max-h-[calc(100vh-19rem)]"
            >
              <div className="p-3 border-b border-[#E5E7EB] bg-white rounded-t-xl">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="h-2.5 w-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: stage.color }}
                    />
                    <h3 className="text-xs font-semibold text-[#111827] truncate">{stage.name}</h3>
                  </div>
                  <Badge variant="neutral">{stage.leadCount}</Badge>
                </div>
                <div className="flex items-center justify-between text-[11px] text-[#6B7280] mt-1.5 tabular-nums">
                  <span>${(stage.totalValueCents / 100).toLocaleString()}</span>
                  <span>{stage.probability}% prob</span>
                </div>
              </div>

              <div className="p-2.5 space-y-2.5 overflow-y-auto flex-1">
                {stage.leads.length === 0 ? (
                  <p className="text-[11px] text-[#9CA3AF] text-center py-6">Drop lead here</p>
                ) : (
                  stage.leads.map((lead) => (
                    <div
                      key={lead.id}
                      draggable
                      onDragStart={() => setDraggingLeadId(lead.id)}
                      className="bg-white border border-[#E5E7EB] rounded-lg p-3 shadow-card cursor-grab active:cursor-grabbing hover:border-[#D1D5DB] transition-colors"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <Link
                          to={`/app/leads/${lead.id}`}
                          className="text-xs font-semibold text-[#111827] hover:text-[#2563EB]"
                        >
                          {lead.contact.firstName} {lead.contact.lastName ?? ''}
                        </Link>
                        <span className="text-[11px] font-mono font-semibold text-[#111827]">
                          ${(lead.dealValueCents / 100).toLocaleString()}
                        </span>
                      </div>
                      <p className="text-[11px] text-[#6B7280] truncate mt-0.5">
                        {lead.contact.company ?? lead.contact.email}
                      </p>
                      <div className="flex items-center justify-between mt-3 pt-2 border-t border-[#F3F4F6]">
                        <div className="flex items-center gap-1.5">
                          <ContactAvatar
                            firstName={lead.owner?.fullName ?? 'U'}
                            size="sm"
                          />
                          <span className="text-[10px] text-[#6B7280] truncate max-w-[110px]">
                            {lead.owner?.fullName ?? 'Unassigned'}
                          </span>
                        </div>
                        <Badge variant="brand">Score {lead.score}</Badge>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Add Stage Modal */}
      {newStageOpen && (
        <DialogOverlay onClose={() => setNewStageOpen(false)} className="fixed inset-0 z-50 bg-[#111827]/35 flex items-center justify-center p-4">
          <div
            className="w-full max-w-sm bg-white border border-[#E5E7EB] rounded-xl shadow-elevated p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-sm font-semibold text-[#111827]">Add Custom Stage</h3>
            <Input
              label="Stage Name"
              placeholder="Security Review"
              value={stageName}
              onChange={(e) => setStageName(e.target.value)}
            />
            <Input
              label="Win Probability (%)"
              type="number"
              value={stageProb}
              onChange={(e) => setStageProb(e.target.value)}
            />
            <div className="flex justify-end gap-2">
              <Button variant="secondary" size="sm" onClick={() => setNewStageOpen(false)}>
                Cancel
              </Button>
              <Button
                size="sm"
                loading={createStageMutation.isPending}
                disabled={!stageName.trim()}
                onClick={() => createStageMutation.mutate()}
              >
                Create Stage
              </Button>
            </div>
          </div>
        </DialogOverlay>
      )}
    </div>
  );
}
