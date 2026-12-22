import { useState } from 'react';
import { DialogOverlay } from '../../components/ui/Modal';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Upload, Download, Users, Trash2, Phone } from 'lucide-react';
import { api, ApiClientError } from '../../lib/api';
import { useAuthStore } from '../../store/auth';
import { useToastStore } from '../../store/toast';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Badge, Card, EmptyState, Skeleton } from '../../components/ui/Primitives';
import {
  ConfirmationDialog,
  ContactAvatar,
  DataTable,
  SearchInput,
} from '../../components/sales/SalesPrimitives';

interface ContactRow {
  id: string;
  firstName: string;
  lastName: string | null;
  email: string | null;
  phone: string | null;
  company: string | null;
  jobTitle: string | null;
  location: string | null;
  country: string | null;
  source: string | null;
  tags: string[];
  _count: { leads: number; conversations: number };
}

export function ContactsPage() {
  const queryClient = useQueryClient();
  const { activeOrgId, activeWorkspaceId, accessToken } = useAuthStore();
  const pushToast = useToastStore((s) => s.push);

  const [search, setSearch] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [csvText, setCsvText] = useState(
    'firstName,lastName,email,company,jobTitle,source\n'
  );
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [form, setForm] = useState({
    firstName: '',
    lastName: '',
    email: '',
    phone: '',
    company: '',
    jobTitle: '',
    location: '',
    country: '',
    source: 'manual',
  });

  const contactsQuery = useQuery({
    queryKey: ['contacts', activeOrgId, activeWorkspaceId, search],
    queryFn: () =>
      api.get<ContactRow[]>(
        `/contacts${search ? `?search=${encodeURIComponent(search)}` : ''}`
      ),
    enabled: Boolean(activeOrgId),
  });

  const createMutation = useMutation({
    mutationFn: () =>
      api.post('/contacts', { ...form, email: form.email.trim() || null, phone: form.phone.trim() || null }),
    onSuccess: () => {
      setCreateOpen(false);
      setForm({
        firstName: '',
        lastName: '',
        email: '',
        phone: '',
        company: '',
        jobTitle: '',
        location: '',
        country: '',
        source: 'manual',
      });
      queryClient.invalidateQueries({ queryKey: ['contacts'] });
      pushToast({ title: 'Contact created', variant: 'success' });
    },
    onError: (err) => {
      pushToast({
        title: 'Could not create contact',
        description: err instanceof ApiClientError ? err.message : 'Request failed',
        variant: 'error',
      });
    },
  });

  const importMutation = useMutation({
    mutationFn: () =>
      api.post<{ imported: number; duplicatesSkipped: number }>('/contacts/import', {
        csv: csvText,
      }),
    onSuccess: (res) => {
      setImportOpen(false);
      queryClient.invalidateQueries({ queryKey: ['contacts'] });
      pushToast({
        title: `Imported ${res.imported} contacts`,
        description: `${res.duplicatesSkipped} duplicate(s) skipped`,
        variant: 'success',
      });
    },
    onError: (err) => {
      pushToast({
        title: 'Import failed',
        description: err instanceof ApiClientError ? err.message : 'Invalid CSV',
        variant: 'error',
      });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/contacts/${id}`),
    onSuccess: () => {
      setDeleteId(null);
      queryClient.invalidateQueries({ queryKey: ['contacts'] });
      pushToast({ title: 'Contact archived', variant: 'success' });
    },
  });

  const handleExport = async () => {
    const res = await fetch('/api/v1/contacts/export', {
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
    a.download = 'neqtra-contacts.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-display font-bold text-[#111827]">Contacts</h1>
          <p className="text-xs text-[#6B7280] mt-0.5">
            Tenant-isolated contact directory linked to leads and multi-channel conversations.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="secondary" size="sm" onClick={() => setImportOpen(true)}>
            <Upload className="h-3.5 w-3.5" /> Import CSV
          </Button>
          <Button variant="secondary" size="sm" onClick={handleExport}>
            <Download className="h-3.5 w-3.5" /> Export
          </Button>
          <Button size="sm" onClick={() => setCreateOpen(true)}>
            <Plus className="h-3.5 w-3.5" /> Add Contact
          </Button>
        </div>
      </div>

      <Card className="overflow-hidden">
        <div className="p-4 border-b border-[#E5E7EB] flex items-center justify-between gap-3">
          <SearchInput
            value={search}
            onChange={setSearch}
            placeholder="Search by name, email, or company..."
            className="w-72"
          />
          <Badge variant="neutral">{contactsQuery.data?.length ?? 0} contacts</Badge>
        </div>

        {contactsQuery.isLoading ? (
          <div className="p-6 space-y-3">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </div>
        ) : (
          <DataTable
            rows={contactsQuery.data ?? []}
            empty={
              <EmptyState
                icon={<Users className="h-5 w-5" />}
                title="No contacts found"
                description="Add your first contact manually or import a CSV list."
                action={
                  <Button size="sm" onClick={() => setCreateOpen(true)}>
                    Add Contact
                  </Button>
                }
              />
            }
            columns={[
              {
                key: 'name',
                header: 'Contact',
                render: (c) => (
                  <div className="flex items-center gap-2.5">
                    <ContactAvatar firstName={c.firstName} lastName={c.lastName} size="sm" />
                    <div>
                      <p className="font-semibold text-[#111827]">
                        {c.firstName} {c.lastName ?? ''}
                      </p>
                      <p className="text-[11px] text-[#6B7280]">{c.email ?? c.phone ?? '—'}</p>
                    </div>
                  </div>
                ),
              },
              { key: 'company', header: 'Company', render: (c) => c.company ?? '—' },
              { key: 'title', header: 'Job Title', render: (c) => c.jobTitle ?? '—' },
              {
                key: 'phone',
                header: 'Phone',
                render: (c) =>
                  c.phone ? (
                    <span className="inline-flex items-center gap-1.5">
                      <span>{c.phone}</span>
                      <Link
                        to={`/app/smart-dialer?dial=${encodeURIComponent(c.phone)}&contactId=${encodeURIComponent(c.id)}`}
                        className="inline-flex h-6 w-6 items-center justify-center rounded-md text-[#059669] hover:bg-[#ECFDF5] transition-colors"
                        title={`Call ${c.phone} in Smart Dialer`}
                        aria-label={`Call ${c.firstName}`}
                      >
                        <Phone className="h-3 w-3" />
                      </Link>
                    </span>
                  ) : (
                    '—'
                  ),
              },
              {
                key: 'source',
                header: 'Source',
                render: (c) => <Badge variant="neutral">{c.source ?? 'manual'}</Badge>,
              },
              {
                key: 'links',
                header: 'Activity',
                render: (c) => (
                  <span className="text-[#6B7280]">
                    {c._count.leads} leads · {c._count.conversations} threads
                  </span>
                ),
              },
              {
                key: 'actions',
                header: '',
                className: 'text-right',
                render: (c) => (
                  <button
                    onClick={() => setDeleteId(c.id)}
                    className="p-1 text-[#9CA3AF] hover:text-[#DC2626]"
                    aria-label="Delete contact"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                ),
              },
            ]}
          />
        )}
      </Card>

      {/* Create Contact Modal */}
      {createOpen && (
        <DialogOverlay onClose={() => setCreateOpen(false)} className="fixed inset-0 z-50 bg-[#111827]/35 flex items-center justify-center p-4">
          <div
            className="w-full max-w-md bg-white border border-[#E5E7EB] rounded-xl shadow-elevated p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-sm font-semibold text-[#111827]">Add Contact</h3>
            <div className="grid grid-cols-2 gap-3">
              <Input
                label="First Name"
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
                label="Phone"
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
              />
              <Input
                label="Country"
                value={form.country}
                onChange={(e) => setForm({ ...form, country: e.target.value })}
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" size="sm" onClick={() => setCreateOpen(false)}>
                Cancel
              </Button>
              <Button
                size="sm"
                loading={createMutation.isPending}
                disabled={!form.firstName || (!form.email.trim() && !form.phone.trim())}
                onClick={() => createMutation.mutate()}
              >
                Save Contact
              </Button>
            </div>
          </div>
        </DialogOverlay>
      )}

      {/* CSV Import Modal */}
      {importOpen && (
        <DialogOverlay onClose={() => setImportOpen(false)} className="fixed inset-0 z-50 bg-[#111827]/35 flex items-center justify-center p-4">
          <div
            className="w-full max-w-lg bg-white border border-[#E5E7EB] rounded-xl shadow-elevated p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-sm font-semibold text-[#111827]">Import Contacts via CSV</h3>
            <textarea
              rows={6}
              value={csvText}
              onChange={(e) => setCsvText(e.target.value)}
              className="w-full rounded-lg border border-[#E5E7EB] p-3 font-mono text-xs"
            />
            <div className="flex justify-end gap-2">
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
            </div>
          </div>
        </DialogOverlay>
      )}

      <ConfirmationDialog
        open={Boolean(deleteId)}
        title="Archive Contact"
        description="This contact will be soft-deleted from active views while preserving historical audit logs."
        confirmLabel="Archive"
        danger
        loading={deleteMutation.isPending}
        onCancel={() => setDeleteId(null)}
        onConfirm={() => deleteId && deleteMutation.mutate(deleteId)}
      />
    </div>
  );
}
