import { useMemo, useState, useDeferredValue } from 'react';
import { DialogOverlay } from '../../components/ui/Modal';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Plus,
  DollarSign,
  TrendingUp,
  AlertTriangle,
  Activity,
  Search,
  GripVertical,
  Building2,
  X,
} from 'lucide-react';
import { api, ApiClientError } from '../../lib/api';
import { useAuthStore } from '../../store/auth';
import { useToastStore } from '../../store/toast';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Badge, Skeleton } from '../../components/ui/Primitives';
import { ContactAvatar } from '../../components/sales/SalesPrimitives';
import { CorbelCount } from '../../components/charts/CorbelCharts';
import { useCorbelPalette } from '../../styles/corbel-shell-theme';

interface PipelineStageDTO {
  id: string;
  name: string;
  position: number;
  probability: number;
  color: string;
  isWon: boolean;
  isLost: boolean;
  leadCount: number;
  matchingCount: number;
  totalValueCents: number;
  expectedRevenueCents: number;
  leads: Array<{
    id: string;
    score: number;
    dealValueCents: number;
    contact: { firstName: string; lastName: string | null; email: string | null; company: string | null };
    owner: { id: string; fullName: string } | null;
    dealHealth?: {
      status: 'HEALTHY' | 'STALE' | 'AT_RISK' | 'CLOSED';
      daysSinceActivity: number;
      reason: string;
    };
  }>;
}

interface PipelineDTO {
  id: string;
  name: string;
  isDefault: boolean;
  totalDealValueCents: number;
  expectedRevenueCents: number;
  atRiskCount?: number;
  staleCount?: number;
  stages: PipelineStageDTO[];
}

export function PipelinePage() {
  const queryClient = useQueryClient();
  const { activeOrgId, activeWorkspaceId } = useAuthStore();
  const pushToast = useToastStore((s) => s.push);
  const [palette] = useCorbelPalette();

  const [selectedPipelineId, setSelectedPipelineId] = useState<string | null>(null);
  const [draggingLeadId, setDraggingLeadId] = useState<string | null>(null);
  const [dragOverStageId, setDragOverStageId] = useState<string | null>(null);
  const [newStageOpen, setNewStageOpen] = useState(false);
  const [stageName, setStageName] = useState('');
  const [stageProb, setStageProb] = useState('40');
  const [attentionOnly, setAttentionOnly] = useState(false);
  const [search, setSearch] = useState('');

  const normalizedSearch = useDeferredValue(search.trim().toLowerCase());

  const pipelinesQuery = useQuery({
    queryKey: ['pipelines', activeOrgId, activeWorkspaceId, normalizedSearch, attentionOnly],
    queryFn: () => {
      const qs = new URLSearchParams({ search: normalizedSearch, attention: String(attentionOnly) });
      return api.get<PipelineDTO[]>(`/pipelines?${qs.toString()}`);
    },
    // Keep the board while a search loads, but never show another workspace's deals
    placeholderData: (previous, query) =>
      query?.queryKey[1] === activeOrgId && query?.queryKey[2] === activeWorkspaceId ? previous : undefined,
    enabled: Boolean(activeOrgId),
  });

  const activePipeline =
    pipelinesQuery.data?.find((p) => p.id === selectedPipelineId) ?? pipelinesQuery.data?.[0];

  const totalDealsCount = useMemo(
    () => (activePipeline?.stages ?? []).reduce((sum, s) => sum + s.leadCount, 0),
    [activePipeline]
  );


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

  const attentionCount = (activePipeline?.atRiskCount ?? 0) + (activePipeline?.staleCount ?? 0);

  return (
    <div data-palette={palette} className="cb-scope space-y-5 pb-4">
      {/* Header */}
      <div data-corbel-hero="" className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-display font-bold text-[var(--cb-text)] tracking-[-0.025em]">
            Sales Pipeline
          </h1>
          <p className="text-xs text-[var(--cb-muted)] mt-0.5">
            Drag and drop deals across stages with real-time AI deal health and weighted revenue.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <div className="flex items-center h-9 w-56 sm:w-64 rounded-full border border-[var(--cb-line-2,rgba(20,32,42,0.14))] bg-surface/80 px-3 gap-2 focus-within:bg-surface transition-colors">
            <Search className="h-3.5 w-3.5 text-[var(--cb-faint)] shrink-0" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter deals, company, owner..."
              className="flex-1 min-w-0 bg-transparent text-xs text-[var(--cb-text)] placeholder:text-[var(--cb-faint)] focus:outline-none"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="text-[var(--cb-faint)] hover:text-[var(--cb-text)]"
                aria-label="Clear filter"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          {pipelinesQuery.data && pipelinesQuery.data.length > 1 && (
            <select
              value={activePipeline?.id ?? ''}
              onChange={(e) => setSelectedPipelineId(e.target.value)}
              className="h-9 rounded-full border border-[var(--cb-line-2,rgba(20,32,42,0.14))] bg-surface/85 px-3.5 text-xs font-semibold text-[var(--cb-text)] focus:outline-none"
            >
              {pipelinesQuery.data.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          )}

          <button
            type="button"
            onClick={() => setNewStageOpen(true)}
            className="inline-flex items-center gap-1.5 h-9 px-4 rounded-full bg-[var(--cb-pill)] text-[var(--cb-on-pill)] text-xs font-semibold hover:opacity-90 transition-opacity shadow-sm"
          >
            <Plus className="h-3.5 w-3.5" /> Add Stage
          </button>
        </div>
      </div>

      {/* Pipeline KPIs (Corbel Pastel Tiles) */}
      {activePipeline && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="cb-tile cb-sky p-5 flex flex-col justify-between gap-2">
            <p className="text-xs font-semibold opacity-80 flex items-center gap-1.5">
              <DollarSign className="h-3.5 w-3.5" /> Total Pipeline Value
            </p>
            <p className="text-[28px] font-bold leading-none tracking-[-0.03em] tabular-nums">
              <CorbelCount
                value={activePipeline.totalDealValueCents / 100}
                format={(n) => `$${Math.round(n).toLocaleString()}`}
              />
            </p>
            <p className="text-[11.5px] opacity-75">
              {totalDealsCount} active deal{totalDealsCount === 1 ? '' : 's'} in board
            </p>
          </div>

          <div className="cb-tile cb-mint p-5 flex flex-col justify-between gap-2">
            <p className="text-xs font-semibold opacity-80 flex items-center gap-1.5">
              <TrendingUp className="h-3.5 w-3.5" /> Expected Weighted Revenue
            </p>
            <p className="text-[28px] font-bold leading-none tracking-[-0.03em] tabular-nums">
              <CorbelCount
                value={activePipeline.expectedRevenueCents / 100}
                format={(n) => `$${Math.round(n).toLocaleString()}`}
              />
            </p>
            <p className="text-[11.5px] opacity-75">
              Probability-adjusted forecast
            </p>
          </div>

          <div className="cb-tile cb-lemon p-5 flex flex-col justify-between gap-2">
            <p className="text-xs font-semibold opacity-80 flex items-center gap-1.5">
              <Activity className="h-3.5 w-3.5" /> Active Stages
            </p>
            <p className="text-[28px] font-bold leading-none tracking-[-0.03em] tabular-nums">
              {activePipeline.stages.length}
            </p>
            <p className="text-[11.5px] opacity-75">
              AI auto-advances qualified replies
            </p>
          </div>

          <button
            type="button"
            onClick={() => setAttentionOnly((v) => !v)}
            className={`cb-tile cb-coral p-5 text-left flex flex-col justify-between gap-2 transition-all cursor-pointer ${
              attentionOnly ? 'ring-2 ring-[var(--cb-pill)] ring-offset-2' : 'hover:brightness-[0.98]'
            }`}
            title="Click to filter board to At-Risk and Stale deals"
          >
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold opacity-85 flex items-center gap-1.5">
                <AlertTriangle className="h-3.5 w-3.5" /> Deals Needing Attention
              </p>
              {attentionOnly && (
                <span className="text-[10px] font-bold uppercase tracking-wide px-2 py-0.5 rounded-full bg-[var(--cb-pill)] text-[var(--cb-on-pill)]">
                  Filtered
                </span>
              )}
            </div>
            <p className="text-[28px] font-bold leading-none tracking-[-0.03em] tabular-nums">
              {attentionCount}
            </p>
            <p className="text-[11.5px] opacity-80">
              {activePipeline.atRiskCount ?? 0} at risk · {activePipeline.staleCount ?? 0} stale
            </p>
          </button>
        </div>
      )}

      {/* Kanban Board */}
      {pipelinesQuery.isLoading ? (
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          <Skeleton className="h-96 rounded-2xl" />
          <Skeleton className="h-96 rounded-2xl" />
          <Skeleton className="h-96 rounded-2xl" />
          <Skeleton className="h-96 rounded-2xl" />
        </div>
      ) : (
        <div className="flex gap-4 overflow-x-auto pb-4 -mx-1 px-1">
          {activePipeline?.stages.map((stage) => {
            const visibleLeads = stage.leads;
            const isDropTarget = dragOverStageId === stage.id && Boolean(draggingLeadId);

            return (
              <div
                key={stage.id}
                onDragOver={(e) => {
                  e.preventDefault();
                  if (dragOverStageId !== stage.id) setDragOverStageId(stage.id);
                }}
                onDragLeave={() => {
                  if (dragOverStageId === stage.id) setDragOverStageId(null);
                }}
                onDrop={() => {
                  if (draggingLeadId) {
                    moveLeadMutation.mutate({ leadId: draggingLeadId, targetStageId: stage.id });
                  }
                  setDraggingLeadId(null);
                  setDragOverStageId(null);
                }}
                className={`cb-pane w-[292px] shrink-0 flex flex-col max-h-[calc(100vh-20.5rem)] transition-all ${
                  isDropTarget
                    ? 'ring-2 ring-[var(--cb-primary)] bg-surface/90 scale-[1.005]'
                    : ''
                }`}
              >
                {/* Stage Column Header */}
                <div className="p-3.5 border-b border-[var(--cb-line)] space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="h-2.5 w-2.5 rounded-full shrink-0 ring-2 ring-surface shadow-xs"
                        style={{ backgroundColor: stage.color }}
                      />
                      <h3 className="text-[13px] font-semibold text-[var(--cb-text)] truncate">
                        {stage.name}
                      </h3>
                    </div>
                    <span
                      className="rounded-full px-2 py-0.5 text-[11px] font-bold tabular-nums text-[var(--cb-text)]"
                      style={{ background: 'var(--cb-well)' }}
                    >
                      {stage.matchingCount.toLocaleString()}
                    </span>
                  </div>

                  <div className="flex items-center justify-between text-[11px] text-[var(--cb-muted)] tabular-nums">
                    <span className="font-semibold text-[var(--cb-text)]">
                      ${(stage.totalValueCents / 100).toLocaleString()}
                    </span>
                    <span>{stage.probability}% win prob</span>
                  </div>

                  {/* Subtle Probability Bar */}
                  <div className="h-1 w-full rounded-full overflow-hidden" style={{ background: 'var(--cb-well)' }}>
                    <div
                      className="h-full rounded-full transition-all"
                      style={{
                        width: `${Math.min(100, Math.max(4, stage.probability))}%`,
                        backgroundColor: stage.color,
                      }}
                    />
                  </div>
                </div>

                {/* Stage Cards */}
                <div className="p-2.5 space-y-2.5 overflow-y-auto flex-1">
                  {stage.matchingCount > visibleLeads.length && (
                    <p className="text-[11px] text-[var(--cb-muted)] text-center">
                      Showing the {visibleLeads.length} most recent. Search to find others.
                    </p>
                  )}
                  {visibleLeads.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-[var(--cb-line-2,rgba(20,32,42,0.16))] py-8 px-3 text-center">
                      <p className="text-[11.5px] text-[var(--cb-faint)]">
                        {attentionOnly || normalizedSearch
                          ? 'No matching deals in this stage'
                          : 'Drop a deal card here'}
                      </p>
                    </div>
                  ) : (
                    visibleLeads.map((lead) => {
                      const isDragging = draggingLeadId === lead.id;
                      return (
                        <div
                          key={lead.id}
                          draggable
                          onDragStart={() => setDraggingLeadId(lead.id)}
                          onDragEnd={() => {
                            setDraggingLeadId(null);
                            setDragOverStageId(null);
                          }}
                          className={`group rounded-xl border border-[var(--cb-line)] bg-surface/95 hover:bg-surface p-3.5 shadow-[0_1px_2px_rgba(20,32,42,0.04)] hover:shadow-[0_8px_20px_-10px_rgba(20,32,42,0.2)] cursor-grab active:cursor-grabbing transition-all ${
                            isDragging ? 'opacity-50 scale-[0.98]' : ''
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-start gap-1.5 min-w-0">
                              <GripVertical className="h-3.5 w-3.5 text-[var(--cb-faint)] opacity-0 group-hover:opacity-70 transition-opacity mt-0.5 shrink-0 -ml-1" />
                              <Link
                                to={`/app/leads/${lead.id}`}
                                className="text-[13px] font-semibold text-[var(--cb-text)] hover:text-[var(--cb-primary)] truncate transition-colors"
                              >
                                {lead.contact.firstName} {lead.contact.lastName ?? ''}
                              </Link>
                            </div>
                            <span
                              className="shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold tabular-nums text-[var(--cb-text)]"
                              style={{ background: 'var(--cb-well)' }}
                            >
                              ${(lead.dealValueCents / 100).toLocaleString()}
                            </span>
                          </div>

                          <p className="text-[11.5px] text-[var(--cb-muted)] truncate mt-1 flex items-center gap-1">
                            <Building2 className="h-3 w-3 shrink-0 opacity-65" />
                            <span className="truncate">
                              {lead.contact.company ?? lead.contact.email}
                            </span>
                          </p>

                          {lead.dealHealth && lead.dealHealth.status !== 'CLOSED' && (
                            <div className="mt-2.5 flex items-center gap-1.5">
                              <Badge
                                variant={
                                  lead.dealHealth.status === 'AT_RISK'
                                    ? 'danger'
                                    : lead.dealHealth.status === 'STALE'
                                      ? 'warning'
                                      : 'success'
                                }
                                title={lead.dealHealth.reason}
                              >
                                {lead.dealHealth.status === 'AT_RISK'
                                  ? `At Risk · ${lead.dealHealth.daysSinceActivity}d`
                                  : lead.dealHealth.status === 'STALE'
                                    ? `Stale · ${lead.dealHealth.daysSinceActivity}d`
                                    : 'Healthy'}
                              </Badge>
                            </div>
                          )}

                          <div className="flex items-center justify-between mt-3 pt-2.5 border-t border-[var(--cb-line)]">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <ContactAvatar
                                firstName={lead.owner?.fullName ?? 'U'}
                                size="sm"
                              />
                              <span className="text-[11px] text-[var(--cb-muted)] truncate max-w-[115px]">
                                {lead.owner?.fullName ?? 'Unassigned'}
                              </span>
                            </div>
                            <span
                              className="rounded-full px-2 py-0.5 text-[10.5px] font-semibold tabular-nums"
                              style={{
                                background: 'var(--cb-primary-soft)',
                                color: 'var(--cb-primary-ink)',
                              }}
                            >
                              Score {lead.score}
                            </span>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Add Stage Modal */}
      {newStageOpen && (
        <DialogOverlay onClose={() => setNewStageOpen(false)} className="fixed inset-0 z-50 bg-[var(--cb-text,#14202a)]/35 backdrop-blur-xs flex items-center justify-center p-4">
          <div
            className="w-full max-w-sm rounded-2xl border border-[var(--cb-line)] bg-[var(--cb-float,#fbfcfd)] shadow-2xl p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-display font-bold text-[var(--cb-text)]">
                Add Custom Stage
              </h3>
              <button
                type="button"
                onClick={() => setNewStageOpen(false)}
                className="text-[var(--cb-faint)] hover:text-[var(--cb-text)]"
                aria-label="Close"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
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
            <div className="flex justify-end gap-2 pt-1">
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
