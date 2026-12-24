import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiClientError } from '../../lib/api';
import { useAuthStore } from '../../store/auth';
import { useToastStore } from '../../store/toast';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Badge, Card, Skeleton } from '../../components/ui/Primitives';
import { TablePager } from '../../components/admin/AdminDataTable';

interface Ticket {
  id: string;
  subject: string;
  description: string;
  status: string;
  resolutionNotes: string | null;
  createdAt: string;
}

const STATUS_LABELS: Record<string, string> = {
  OPEN: 'Open',
  IN_PROGRESS: 'In progress',
  WAITING_CUSTOMER: 'Waiting for you',
  RESOLVED: 'Resolved',
  CLOSED: 'Closed',
};
const fieldClass =
  'w-full mt-1 p-2.5 rounded-lg border border-[#E5E7EB] bg-white text-xs font-normal text-[#111827]';

export function SupportPage() {
  const queryClient = useQueryClient();
  const { activeOrgId } = useAuthStore();
  const pushToast = useToastStore((s) => s.push);
  const [page, setPage] = useState(1);
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [severity, setSeverity] = useState('MEDIUM');
  const [replyTo, setReplyTo] = useState<string | null>(null);
  const [message, setMessage] = useState('');

  const ticketsQuery = useQuery({
    queryKey: ['support-tickets', activeOrgId, page],
    queryFn: () => api.getPage<Ticket>(`/support/tickets?page=${page}`),
    enabled: Boolean(activeOrgId),
  });

  const done = (title: string) => {
    pushToast({ title, variant: 'success' });
    void queryClient.invalidateQueries({ queryKey: ['support-tickets'] });
  };
  const onError = (err: unknown) =>
    pushToast({
      title: 'Your message was not sent',
      description: err instanceof ApiClientError ? err.message : 'Try again in a moment.',
      variant: 'error',
    });

  const createMutation = useMutation({
    mutationFn: () => api.post('/support/tickets', { subject, description, severity }),
    onSuccess: () => {
      setSubject('');
      setDescription('');
      setSeverity('MEDIUM');
      setPage(1);
      done('We received your request');
    },
    onError,
  });
  const replyMutation = useMutation({
    mutationFn: (id: string) => api.post(`/support/tickets/${id}/reply`, { message }),
    onSuccess: () => {
      setReplyTo(null);
      setMessage('');
      done('Reply sent');
    },
    onError,
  });

  const tickets = ticketsQuery.data?.data;

  return (
    <div className="space-y-6 max-w-3xl">
      <div>
        <h1 className="text-xl font-display font-bold text-[#111827]">Support</h1>
        <p className="text-xs text-[#6B7280] mt-0.5">Tell us what is wrong. Our answer appears on this page.</p>
      </div>

      <Card className="p-5">
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            createMutation.mutate();
          }}
        >
          <Input label="Subject" value={subject} maxLength={200} onChange={(e) => setSubject(e.target.value)} />
          <label className="block text-xs font-medium text-[#111827]">
            What happened?
            <textarea
              rows={4}
              maxLength={4000}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className={fieldClass}
            />
          </label>
          <label className="block text-xs font-medium text-[#111827]">
            How urgent is it?
            <select value={severity} onChange={(e) => setSeverity(e.target.value)} className={fieldClass}>
              <option value="LOW">Not urgent</option>
              <option value="MEDIUM">Normal</option>
              <option value="HIGH">Urgent: I cannot work</option>
            </select>
          </label>
          <Button
            type="submit"
            size="sm"
            loading={createMutation.isPending}
            disabled={subject.trim().length < 3 || description.trim().length < 5}
          >
            Send request
          </Button>
        </form>
      </Card>

      <Card className="p-5 space-y-3">
        <h2 className="text-sm font-semibold text-[#111827]">Your requests</h2>
        {ticketsQuery.isLoading ? (
          <Skeleton className="h-20 w-full rounded-lg" />
        ) : ticketsQuery.isError ? (
          <p className="text-xs text-[#B91C1C]">Your requests could not be loaded. Please reload the page.</p>
        ) : !tickets?.length ? (
          <p className="text-xs text-[#6B7280]">You have not asked for help yet.</p>
        ) : (
          <ul className="divide-y divide-[#E5E7EB]">
            {tickets.map((t) => (
              <li key={t.id} className="py-4 space-y-2 text-xs">
                <div className="flex items-start justify-between gap-3">
                  <p className="font-semibold text-[#111827] break-words min-w-0">{t.subject}</p>
                  <Badge>{STATUS_LABELS[t.status] ?? t.status}</Badge>
                </div>
                <p className="text-[#4B5563] whitespace-pre-wrap break-words">{t.description}</p>
                {t.resolutionNotes && (
                  <div className="rounded-lg bg-[#F1F5F9] p-3 text-[#111827]">
                    <p className="font-semibold">Our answer</p>
                    <p className="mt-1 whitespace-pre-wrap break-words">{t.resolutionNotes}</p>
                  </div>
                )}
                {t.status !== 'CLOSED' &&
                  (replyTo === t.id ? (
                    <form
                      className="space-y-2"
                      onSubmit={(e) => {
                        e.preventDefault();
                        replyMutation.mutate(t.id);
                      }}
                    >
                      <textarea
                        aria-label={`Reply to ${t.subject}`}
                        rows={3}
                        maxLength={4000}
                        value={message}
                        onChange={(e) => setMessage(e.target.value)}
                        className={fieldClass}
                      />
                      <Button type="submit" size="sm" loading={replyMutation.isPending} disabled={!message.trim()}>
                        Send reply
                      </Button>
                    </form>
                  ) : (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        setMessage('');
                        setReplyTo(t.id);
                      }}
                    >
                      Reply
                    </Button>
                  ))}
              </li>
            ))}
          </ul>
        )}
        {ticketsQuery.data && (
          <TablePager
            page={page}
            totalPages={ticketsQuery.data.meta.totalPages}
            total={ticketsQuery.data.meta.total}
            onPageChange={setPage}
          />
        )}
      </Card>
    </div>
  );
}
