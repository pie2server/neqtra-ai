import { useState } from 'react';
import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import type { AuthUserDTO } from '@neqtra/types';
import { api, ApiClientError } from '../../lib/api';
import { useAuthStore } from '../../store/auth';
import { useToastStore } from '../../store/toast';
import { TablePager } from '../admin/AdminDataTable';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';
import { Modal } from '../ui/Modal';
import { Card, Skeleton, Switch } from '../ui/Primitives';
import { FormAlert } from './SecurityCards';

type Org = AuthUserDTO['organizations'][number];

/** Everyone in the business must use two-step sign-in. */
export function RequireTwoFactorCard({ org }: { org: Org }) {
  const { setUser } = useAuthStore();
  const pushToast = useToastStore((s) => s.push);
  const mutation = useMutation({
    mutationFn: (requireTwoFactor: boolean) => api.patch(`/organizations/${org.id}`, { requireTwoFactor }),
    onSuccess: async (_, on) => {
      setUser((await api.get<{ user: AuthUserDTO }>('/auth/me')).user);
      pushToast({ title: on ? 'Your team now needs two-step sign-in' : 'Two-step sign-in is optional again', variant: 'success' });
    },
    onError: (err) =>
      pushToast({
        title: 'Not changed',
        description: err instanceof ApiClientError ? err.message : 'Try again in a moment.',
        variant: 'error',
      }),
  });
  return (
    <Card className="p-6 flex items-start justify-between gap-4">
      <div>
        <h2 className="text-sm font-semibold text-[#141414]">Two-step sign-in for everyone in {org.name}</h2>
        <p className="text-xs text-[#666666] mt-0.5">
          People without it can’t open {org.name} until they turn it on.
        </p>
      </div>
      <Switch
        checked={Boolean(org.requireTwoFactor)}
        disabled={mutation.isPending}
        onChange={(next) => mutation.mutate(next)}
        ariaLabel={`Require two-step sign-in for everyone in ${org.name}`}
      />
    </Card>
  );
}

interface ActivityRow {
  id: string;
  action: string;
  createdAt: string;
  who: string;
  email: string | null;
  ipAddress: string | null;
}

/** CONTACT_CREATED → "Contact created" */
const readable = (action: string) => {
  const words = action.replace(/^ADMIN_/, 'SUPPORT_').replace(/_/g, ' ').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

export function ActivityCard({ orgId }: { orgId: string }) {
  const [page, setPage] = useState(1);
  const query = useQuery({
    queryKey: ['org-activity', orgId, page],
    queryFn: () => api.getPage<ActivityRow>(`/organizations/${orgId}/activity?page=${page}`),
    placeholderData: keepPreviousData,
  });
  return (
    <Card className="p-6 space-y-4">
      <div>
        <h2 className="text-sm font-semibold text-[#141414]">Activity</h2>
        <p className="text-xs text-[#666666] mt-0.5">Who changed what in your business, newest first.</p>
      </div>
      {query.isLoading ? (
        <Skeleton className="h-40 w-full" />
      ) : query.isError ? (
        <FormAlert error={query.error} />
      ) : !query.data?.data.length ? (
        <p className="text-xs text-[#6B7280]">Nothing recorded yet.</p>
      ) : (
        <>
          <ul className="divide-y divide-[#E5E7EB] border border-[#E5E7EB] rounded-lg">
            {query.data.data.map((a) => (
              <li key={a.id} className="p-3.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-[#111827]">{readable(a.action)}</p>
                  <p className="text-xs text-[#6B7280] truncate">
                    {a.who}
                    {a.email ? ` · ${a.email}` : ''}
                    {a.ipAddress ? ` · ${a.ipAddress}` : ''}
                  </p>
                </div>
                <time dateTime={a.createdAt} className="text-xs text-[#6B7280] tabular-nums">
                  {new Date(a.createdAt).toLocaleString()}
                </time>
              </li>
            ))}
          </ul>
          <TablePager
            page={page}
            totalPages={query.data.meta.totalPages}
            total={query.data.meta.total}
            onPageChange={setPage}
          />
        </>
      )}
    </Card>
  );
}

/** For owners: take the data out, or stop using Neqtra. */
export function OwnerCard({ org }: { org: Org }) {
  const pushToast = useToastStore((s) => s.push);
  const clearSession = useAuthStore((s) => s.clearSession);
  const [closing, setClosing] = useState(false);
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');

  const exportMutation = useMutation({
    mutationFn: () => api.download(`/organizations/${org.id}/export`, 'neqtra-data.json'),
    onError: (err) =>
      pushToast({
        title: 'The download failed',
        description: err instanceof ApiClientError ? err.message : 'Try again in a moment.',
        variant: 'error',
      }),
  });
  const closeMutation = useMutation({
    meta: { quiet: true },
    mutationFn: () => api.post(`/organizations/${org.id}/close`, { name, password }),
    onSuccess: () => {
      clearSession();
      window.location.assign('/');
    },
  });
  const stopClosing = () => {
    setClosing(false);
    setName('');
    setPassword('');
    closeMutation.reset();
  };

  return (
    <Card className="p-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="max-w-md">
          <h2 className="text-sm font-semibold text-[#141414]">Download your data</h2>
          <p className="text-xs text-[#666666] mt-0.5">
            Contacts, leads, conversations, notes, meetings, calls and invoices in one JSON file.
          </p>
        </div>
        <Button variant="secondary" loading={exportMutation.isPending} onClick={() => exportMutation.mutate()}>
          <Download className="h-3.5 w-3.5" /> Download
        </Button>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 pt-5 border-t border-[#E5E7EB]">
        <div className="max-w-md">
          <h2 className="text-sm font-semibold text-[#141414]">Close {org.name}</h2>
          <p className="text-xs text-[#666666] mt-0.5">
            Ends your plan without a refund, stops all messages and calls, and locks everyone out.
          </p>
        </div>
        <Button variant="danger" onClick={() => setClosing(true)}>
          Close organization
        </Button>
      </div>

      <Modal
        open={closing}
        onClose={stopClosing}
        title={`Close ${org.name}?`}
        description="Download your data first if you want to keep it. Our support team can reopen the organization while its data still exists."
        footer={
          <>
            <Button variant="ghost" onClick={stopClosing}>
              Keep it
            </Button>
            <Button
              variant="danger"
              loading={closeMutation.isPending}
              disabled={name.trim() !== org.name || !password}
              onClick={() => closeMutation.mutate()}
            >
              Close organization
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <FormAlert error={closeMutation.error} />
          <Input label={`Type "${org.name}" to confirm`} autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} />
          <Input
            label="Your password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </div>
      </Modal>
    </Card>
  );
}
