import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Upload, Download, Users, GitMerge, SlidersHorizontal, Eye } from 'lucide-react';
import { api, apiFieldError, ApiClientError } from '../../lib/api';
import { useAuthStore } from '../../store/auth';
import { useToastStore } from '../../store/toast';
import { Button } from '../../components/ui/Button';
import { Drawer } from '../../components/ui/Drawer';
import { Input } from '../../components/ui/Input';
import { Modal } from '../../components/ui/Modal';
import { Popover } from '../../components/ui/Popover';
import { Badge, Card, EmptyState, Skeleton } from '../../components/ui/Primitives';
import {
  ContactAvatar,
  DataTable,
  FilterDropdown,
  SearchInput,
  StatusBadge,
} from '../../components/sales/SalesPrimitives';

interface LeadRow {
  id: string;
  source: string | null;
  score: number;
  status: string;
  dealValueCents: number;
  lastContactedAt: string | null;
  nextFollowUpAt: string | null;
  contact: {
    firstName: string;
    lastName: string | null;
    email: string | null;
    phone: string | null;
    company: string | null;
    jobTitle: string | null;
  };
  owner: { id: string; fullName: string } | null;
  stage: { id: string; name: string } | null;
}

const DEFAULT_VISIBLE_COLS = {
  company: true,
  stage: true,
  dealValue: true,
  score: true,
  source: true,
};

type VisibleColsState = typeof DEFAULT_VISIBLE_COLS;

function sanitizeVisibleCols(raw: unknown): VisibleColsState {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...DEFAULT_VISIBLE_COLS };
  }
  const rec = raw as Record<string, unknown>;
  return {
    company: typeof rec.company === 'boolean' ? rec.company : DEFAULT_VISIBLE_COLS.company,
    stage: typeof rec.stage === 'boolean' ? rec.stage : DEFAULT_VISIBLE_COLS.stage,
    dealValue: typeof rec.dealValue === 'boolean' ? rec.dealValue : DEFAULT_VISIBLE_COLS.dealValue,
    score: typeof rec.score === 'boolean' ? rec.score : DEFAULT_VISIBLE_COLS.score,
    source: typeof rec.source === 'boolean' ? rec.source : DEFAULT_VISIBLE_COLS.source,
  };
}

export function LeadsPage() {
  const queryClient = useQueryClient();
  const { activeOrgId, activeWorkspaceId, accessToken } = useAuthStore();
  const pushToast = useToastStore((s) => s.push);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [selectedLead, setSelectedLead] = useState<LeadRow | null>(null);
  const [columnsOpen, setColumnsOpen] = useState(false);
  const [visibleCols, setVisibleCols] = useState<VisibleColsState>(DEFAULT_VISIBLE_COLS);
  const [createOpen, setCreateOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [csvText, setCsvText] = useState(
    'firstName,lastName,email,company,jobTitle,source,score,dealValueUsd\n'
  );
  const [form, setForm] = useState({
    firstName: '',
    lastName: '',
    email: '',
    company: '',
    jobTitle: '',
    phone: '',
    source: 'inbound',
    score: '50',
    dealValueUsd: '5000',
  });

  const workspaceQuery = useQuery({
    queryKey: ['workspace-prefs', activeOrgId, activeWorkspaceId],
    queryFn: () =>
      api.get<{ id: string; companyProfile?: { leadColumns?: unknown } | null }>(
        `/workspaces/${activeWorkspaceId}`
      ),
    enabled: Boolean(activeOrgId && activeWorkspaceId),
  });

  useEffect(() => {
    setVisibleCols(sanitizeVisibleCols(workspaceQuery.data?.companyProfile?.leadColumns));
  }, [activeWorkspaceId, workspaceQuery.data]);

  const persistColsMutation = useMutation({
    mutationFn: (nextCols: VisibleColsState) =>
      api.patch(`/workspaces/${activeWorkspaceId}`, {
        companyProfile: { leadColumns: nextCols },
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['workspace-prefs', activeOrgId, activeWorkspaceId] });
    },
    onError: () => {
      pushToast({ title: 'Could not save column preferences', variant: 'warning' });
    },
  });

  const leadsQuery = useQuery({
    queryKey: ['leads', activeOrgId, activeWorkspaceId, search, statusFilter],
    queryFn: () => {
      const p = new URLSearchParams();
      if (search) p.set('search', search);
      if (statusFilter) p.set('status', statusFilter);
      return api.get<LeadRow[]>(`/leads?${p.toString()}`);
    },
    enabled: Boolean(activeOrgId),
  });

  const duplicatesQuery = useQuery({
    queryKey: ['lead-duplicates', activeOrgId, activeWorkspaceId],
    queryFn: () =>
      api.get<Array<{ email: string; leads: Array<{ id: string }> }>>('/leads/duplicates'),
    enabled: Boolean(activeOrgId),
  });

  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  // D13: same rules as the server's lead schema, in words a person can act on.
  const validateLead = () => {
    const errs: Record<string, string> = {};
    if (!form.firstName.trim()) errs.firstName = 'Enter a first name';
    if (form.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) errs.email = 'Enter a valid email address';
    if (!form.email.trim() && !form.phone.trim()) errs.email = 'Enter an email or a phone number';
    const score = Number(form.score);
    if (form.score === '' || !Number.isInteger(score) || score < 0 || score > 100) errs.score = 'Use a whole number from 0 to 100';
    const deal = Number(form.dealValueUsd);
    if (form.dealValueUsd !== '' && (!Number.isFinite(deal) || deal < 0)) errs.dealValueUsd = 'Use an amount of 0 or more';
    setFormErrors(errs);
    return Object.keys(errs).length === 0;
  };

  const createMutation = useMutation({
    mutationFn: () =>
      api.post('/leads', {
        firstName: form.firstName,
        lastName: form.lastName || undefined,
        email: form.email.trim() || undefined,
        company: form.company || undefined,
        jobTitle: form.jobTitle || undefined,
        phone: form.phone || undefined,
        source: form.source,
        score: Number(form.score) || 0,
        dealValueCents: Math.round((Number(form.dealValueUsd) || 0) * 100),
      }),
    onSuccess: () => {
      setCreateOpen(false);
      setFormErrors({});
      setForm({
        firstName: '',
        lastName: '',
        email: '',
        company: '',
        jobTitle: '',
        phone: '',
        source: 'inbound',
        score: '50',
        dealValueUsd: '5000',
      });
      queryClient.invalidateQueries({ queryKey: ['leads'] });
      queryClient.invalidateQueries({ queryKey: ['pipelines'] });
      pushToast({ title: 'Lead created', variant: 'success' });
    },
    onError: (err) => {
      const fieldMap: Record<string, string> = { firstName: 'firstName', email: 'email', score: 'score', dealValueCents: 'dealValueUsd' };
      const serverErrs = Object.fromEntries(
        Object.entries(fieldMap)
          .map(([api, field]) => [field, apiFieldError(err, api)])
          .filter(([, msg]) => msg)
      ) as Record<string, string>;
      if (Object.keys(serverErrs).length) {
        setFormErrors(serverErrs);
        return;
      }
      pushToast({
        title: 'Could not create lead',
        description: err instanceof ApiClientError ? err.message : 'Request failed',
        variant: 'error',
      });
    },
  });

  const bulkStatusMutation = useMutation({
    mutationFn: (status: string) =>
      api.post('/leads/bulk', { leadIds: selectedIds, status }),
    onSuccess: () => {
      setSelectedIds([]);
      queryClient.invalidateQueries({ queryKey: ['leads'] });
      pushToast({ title: 'Bulk update applied', variant: 'success' });
    },
  });

  const importMutation = useMutation({
    mutationFn: () =>
      api.post<{ imported: number; duplicatesDetected: number }>('/leads/import', {
        csv: csvText,
      }),
    onSuccess: (res) => {
      setImportOpen(false);
      queryClient.invalidateQueries({ queryKey: ['leads'] });
      queryClient.invalidateQueries({ queryKey: ['pipelines'] });
      pushToast({
        title: `Imported ${res.imported} leads`,
        description: `${res.duplicatesDetected} duplicate(s) skipped`,
        variant: 'success',
      });
    },
  });

  const mergeMutation = useMutation({
    mutationFn: (payload: { primaryLeadId: string; duplicateLeadId: string }) =>
      api.post('/leads/merge', payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['leads'] });
      queryClient.invalidateQueries({ queryKey: ['lead-duplicates'] });
      pushToast({ title: 'Duplicate leads merged with audit trail', variant: 'success' });
    },
  });

  const handleExport = async () => {
    const res = await fetch('/api/v1/leads/export', {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        ...(activeOrgId ? { 'X-Organization-Id': activeOrgId } : {}),
        ...(activeWorkspaceId ? { 'X-Workspace-Id': activeWorkspaceId } : {}),
      },
    });
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'neqtra-leads.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const toggleSelect = (id: string) =>
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-display font-bold text-[#111827]">Leads CRM</h1>
          <p className="text-xs text-[#6B7280] mt-0.5">
            Track, score, assign, and convert qualified prospects across your workspace.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Popover
            open={columnsOpen}
            onClose={() => setColumnsOpen(false)}
            widthClass="w-52"
            trigger={
              <Button variant="secondary" size="sm" onClick={() => setColumnsOpen((v) => !v)}>
                <SlidersHorizontal className="h-3.5 w-3.5" /> Columns
              </Button>
            }
          >
            <p className="text-[11px] font-semibold text-[#141414] mb-2">Visible columns</p>
            <div className="space-y-1.5 text-xs">
              {(
                [
                  ['company', 'Company & Title'],
                  ['stage', 'Pipeline Stage'],
                  ['dealValue', 'Deal Value'],
                  ['score', 'Lead Score'],
                  ['source', 'Source'],
                ] as const
              ).map(([key, label]) => (
                <label
                  key={key}
                  className="flex items-center justify-between gap-2 px-1.5 py-1 rounded hover:bg-[#F5F5F5] cursor-pointer"
                >
                  <span className="text-[#374151]">{label}</span>
                  <input
                    type="checkbox"
                    checked={visibleCols[key]}
                    onChange={(e) => {
                      const next = { ...visibleCols, [key]: e.target.checked };
                      setVisibleCols(next);
                      if (activeWorkspaceId) {
                        persistColsMutation.mutate(next);
                      }
                    }}
                    className="accent-[#17823E]"
                  />
                </label>
              ))}
            </div>
          </Popover>
          <Button variant="secondary" size="sm" onClick={() => setImportOpen(true)}>
            <Upload className="h-3.5 w-3.5" /> Import CSV
          </Button>
          <Button variant="secondary" size="sm" onClick={handleExport}>
            <Download className="h-3.5 w-3.5" /> Export
          </Button>
          <Button size="sm" onClick={() => setCreateOpen(true)}>
            <Plus className="h-3.5 w-3.5" /> New Lead
          </Button>
        </div>
      </div>

      {/* Duplicate Detection Banner */}
      {duplicatesQuery.data && duplicatesQuery.data.length > 0 && (
        <Card className="p-3.5 bg-[#FFFBEB] border-[#FDE68A] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs text-[#92400E]">
            <GitMerge className="h-4 w-4" />
            <span>
              <strong>{duplicatesQuery.data.length}</strong> duplicate email group(s) detected.
            </span>
          </div>
          <Button
            size="sm"
            variant="secondary"
            loading={mergeMutation.isPending}
            onClick={() => {
              const g = duplicatesQuery.data![0];
              mergeMutation.mutate({
                primaryLeadId: g.leads[0].id,
                duplicateLeadId: g.leads[1].id,
              });
            }}
          >
            Merge First Duplicate
          </Button>
        </Card>
      )}

      <Card className="overflow-hidden">
        <div className="p-4 border-b border-[#E5E7EB] flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <SearchInput
              value={search}
              onChange={setSearch}
              placeholder="Search leads..."
              className="w-64"
            />
            <FilterDropdown
              label="Status"
              value={statusFilter}
              onChange={setStatusFilter}
              options={[
                { label: 'New', value: 'New' },
                { label: 'Contacted', value: 'Contacted' },
                { label: 'Engaged', value: 'Engaged' },
                { label: 'Qualified', value: 'Qualified' },
                { label: 'Meeting Booked', value: 'Meeting Booked' },
                { label: 'Proposal Sent', value: 'Proposal Sent' },
                { label: 'Negotiation', value: 'Negotiation' },
                { label: 'Won', value: 'Won' },
                { label: 'Lost', value: 'Lost' },
              ]}
            />
          </div>

          {selectedIds.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-medium text-[#111827]">
                {selectedIds.length} selected
              </span>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => bulkStatusMutation.mutate('Qualified')}
              >
                Mark Qualified
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => bulkStatusMutation.mutate('Contacted')}
              >
                Mark Contacted
              </Button>
            </div>
          )}
        </div>

        {leadsQuery.isLoading ? (
          <div className="p-6 space-y-3">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </div>
        ) : (
          <DataTable
            rows={leadsQuery.data ?? []}
            empty={
              search || statusFilter ? (
                <EmptyState
                  icon={<Users className="h-5 w-5" />}
                  title="No leads match"
                  description="Try another search or clear the filters."
                  action={
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        setSearch('');
                        setStatusFilter('');
                      }}
                    >
                      Clear search and filters
                    </Button>
                  }
                />
              ) : (
              <EmptyState
                icon={<Users className="h-5 w-5" />}
                title="No leads yet"
                description="Create your first lead or import a CSV to populate your CRM and sales pipeline."
                action={
                  <Button size="sm" onClick={() => setCreateOpen(true)}>
                    Create Lead
                  </Button>
                }
              />
              )
            }
            columns={[
              {
                key: 'select',
                header: '',
                className: 'w-8',
                render: (l) => (
                  <input
                    type="checkbox"
                    checked={selectedIds.includes(l.id)}
                    onChange={() => toggleSelect(l.id)}
                    aria-label={`Select ${l.contact.firstName} ${l.contact.lastName ?? ''}`.trim()}
                  />
                ),
              },
              {
                key: 'lead',
                header: 'Lead',
                render: (l) => (
                  <div className="flex items-center justify-between gap-2">
                    <Link
                      to={`/app/leads/${l.id}`}
                      className="flex items-center gap-2.5 group min-w-0"
                    >
                      <ContactAvatar
                        firstName={l.contact.firstName}
                        lastName={l.contact.lastName}
                        size="sm"
                      />
                      <div className="min-w-0">
                        <p className="font-semibold text-[#111827] group-hover:text-[#17823E] truncate">
                          {l.contact.firstName} {l.contact.lastName ?? ''}
                        </p>
                        <p className="text-[11px] text-[#6B7280] truncate">{l.contact.email ?? l.contact.phone ?? '—'}</p>
                      </div>
                    </Link>
                    <button
                      type="button"
                      onClick={() => setSelectedLead(l)}
                      title="Quick preview"
                      className="h-7 w-7 rounded-md text-[#666666] hover:text-[#141414] hover:bg-[#F5F5F5] flex items-center justify-center shrink-0"
                    >
                      <Eye className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ),
              },
              ...(visibleCols.company
                ? [
                    { key: 'company', header: 'Company', render: (l: LeadRow) => l.contact.company ?? '—' },
                    { key: 'title', header: 'Title', render: (l: LeadRow) => l.contact.jobTitle ?? '—' },
                  ]
                : []),
              ...(visibleCols.stage
                ? [
                    {
                      key: 'status',
                      header: 'Stage',
                      render: (l: LeadRow) => <StatusBadge status={l.stage?.name ?? l.status} />,
                    },
                  ]
                : []),
              ...(visibleCols.score
                ? [
                    {
                      key: 'score',
                      header: 'Score',
                      render: (l: LeadRow) => (
                        <span className="font-mono font-semibold tabular-nums">{l.score}</span>
                      ),
                    },
                  ]
                : []),
              ...(visibleCols.dealValue
                ? [
                    {
                      key: 'value',
                      header: 'Deal Value',
                      render: (l: LeadRow) => (
                        <span className="font-mono tabular-nums">
                          ${(l.dealValueCents / 100).toLocaleString()}
                        </span>
                      ),
                    },
                  ]
                : []),
              {
                key: 'owner',
                header: 'Owner',
                render: (l) => l.owner?.fullName ?? 'Unassigned',
              },
              ...(visibleCols.source
                ? [
                    {
                      key: 'source',
                      header: 'Source',
                      render: (l: LeadRow) => <Badge variant="neutral">{l.source ?? 'manual'}</Badge>,
                    },
                  ]
                : []),
            ]}
          />
        )}
      </Card>

      {/* Lead Quick Preview Drawer */}
      <Drawer
        open={Boolean(selectedLead)}
        onClose={() => setSelectedLead(null)}
        title={
          selectedLead
            ? `${selectedLead.contact.firstName} ${selectedLead.contact.lastName ?? ''}`.trim()
            : 'Lead details'
        }
        subtitle={selectedLead?.contact.email ?? selectedLead?.contact.phone ?? undefined}
      >
        {selectedLead && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 gap-3 p-3 rounded-xl bg-[#FAF8F5] border border-[#E5E5E5]">
              <div>
                <p className="text-[11px] text-[#666666]">Stage</p>
                <p className="font-semibold text-[#141414] mt-0.5">
                  {selectedLead.stage?.name ?? selectedLead.status}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-[#666666]">Score</p>
                <p className="font-semibold text-[#141414] mt-0.5">{selectedLead.score}/100</p>
              </div>
              <div>
                <p className="text-[11px] text-[#666666]">Deal Value</p>
                <p className="font-semibold text-[#141414] mt-0.5">
                  {selectedLead.dealValueCents
                    ? `$${(selectedLead.dealValueCents / 100).toLocaleString()}`
                    : 'Not set'}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-[#666666]">Company</p>
                <p className="font-semibold text-[#141414] mt-0.5">
                  {selectedLead.contact.company || '—'}
                </p>
              </div>
            </div>
            <div>
              <p className="text-[11px] font-semibold text-[#141414] mb-1">Title</p>
              <p className="text-[#4B5563]">{selectedLead.contact.jobTitle || 'No job title recorded'}</p>
            </div>
            <div className="flex items-center justify-between pt-2">
              <div>
                <p className="text-[11px] font-semibold text-[#141414] mb-1">Lead Source</p>
                <p className="text-[#4B5563]">{selectedLead.source || 'Manual / CRM'}</p>
              </div>
              <Link
                to={`/app/leads/${selectedLead.id}`}
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#17823E] hover:underline"
              >
                Open Full Record →
              </Link>
            </div>
          </div>
        )}
      </Drawer>

      {/* Create Lead Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Create Lead"
        maxWidthClass="max-w-md"
        footer={
          <>
            <Button variant="secondary" size="sm" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              loading={createMutation.isPending}
              onClick={() => validateLead() && createMutation.mutate()}
            >
              Create Lead
            </Button>
          </>
        }
      >
        <div className="grid grid-cols-2 gap-3">
          <Input
            label="First Name"
            error={formErrors.firstName}
            value={form.firstName}
            onChange={(e) => setForm({ ...form, firstName: e.target.value })}
          />
          <Input
            label="Last Name"
            value={form.lastName}
            onChange={(e) => setForm({ ...form, lastName: e.target.value })}
          />
          <div className="col-span-2">
            <Input
              label="Email"
              type="email"
              hint="Email or phone is required"
              error={formErrors.email}
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
            />
          </div>
          <Input
            label="Company"
            value={form.company}
            onChange={(e) => setForm({ ...form, company: e.target.value })}
          />
          <Input
            label="Job Title"
            value={form.jobTitle}
            onChange={(e) => setForm({ ...form, jobTitle: e.target.value })}
          />
          <Input
            label="Deal Value (USD)"
            type="number"
            min={0}
            error={formErrors.dealValueUsd}
            value={form.dealValueUsd}
            onChange={(e) => setForm({ ...form, dealValueUsd: e.target.value })}
          />
          <Input
            label="Lead Score (0–100)"
            type="number"
            min={0}
            max={100}
            error={formErrors.score}
            value={form.score}
            onChange={(e) => setForm({ ...form, score: e.target.value })}
          />
        </div>
      </Modal>

      {/* CSV Import Modal */}
      <Modal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        title="Import Leads via CSV"
        maxWidthClass="max-w-lg"
        footer={
          <>
            <Button variant="secondary" size="sm" onClick={() => setImportOpen(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              loading={importMutation.isPending}
              onClick={() => importMutation.mutate()}
            >
              Import CSV
            </Button>
          </>
        }
      >
        <textarea
          rows={6}
          value={csvText}
          onChange={(e) => setCsvText(e.target.value)}
          className="w-full rounded-lg border border-[#E5E7EB] p-3 font-mono text-xs"
        />
      </Modal>
    </div>
  );
}
