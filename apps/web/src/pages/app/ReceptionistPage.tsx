import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PhoneIncoming } from 'lucide-react';
import { hasPermission } from '@neqtra/types';
import { api, ApiClientError } from '../../lib/api';
import { useAuthStore } from '../../store/auth';
import { useToastStore } from '../../store/toast';
import { TablePager } from '../../components/admin/AdminDataTable';
import { CallDetailDrawer } from '../../components/dialer/CallDetailDrawer';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Modal } from '../../components/ui/Modal';
import { Badge, Card, EmptyState, Skeleton } from '../../components/ui/Primitives';

interface Receptionist {
  id: string;
  name: string;
  businessName: string;
  greeting: string;
  businessInfo: string;
  instructions: string;
  urgentInfo: string;
  fallbackNumber: string | null;
  language: string;
  useKnowledge: boolean;
  enabled: boolean;
  phoneNumberId: string | null;
  number: string | null;
  answering: boolean;
  problem: string | null;
}
type Form = Omit<Receptionist, 'id' | 'number' | 'answering' | 'problem'>;

interface PhoneNumber {
  id: string;
  e164Number: string;
  friendlyName: string;
}

interface Call {
  id: string;
  fromNumber: string;
  startedAt: string;
  durationSec: number;
  summary: { summaryText: string; detectedIntent: string | null } | null;
}

const fieldClass =
  'w-full mt-1.5 p-2.5 rounded-lg border border-[#E5E7EB] bg-white text-xs font-normal text-[#111827]';
const labelClass = 'block text-xs font-semibold text-[#111827]';
const messageOf = (err: unknown) => (err instanceof ApiClientError ? err.message : 'Try again in a moment.');

export function ReceptionistPage() {
  const queryClient = useQueryClient();
  const { activeOrgId, activeWorkspaceId, user } = useAuthStore();
  const pushToast = useToastStore((s) => s.push);
  const org = user?.organizations.find((o) => o.id === activeOrgId);
  const mayChange = Boolean(org && hasPermission(org.role, 'agents:activate'));

  const [editing, setEditing] = useState<{ id: string | null; form: Form } | null>(null);
  const [deleting, setDeleting] = useState<Receptionist | null>(null);
  const [openCall, setOpenCall] = useState<string | null>(null);
  const [page, setPage] = useState(1);

  const listQuery = useQuery({
    queryKey: ['receptionists', activeWorkspaceId],
    queryFn: () => api.get<Receptionist[]>('/receptionists'),
    enabled: Boolean(activeWorkspaceId),
  });
  const callsQuery = useQuery({
    queryKey: ['receptionist-calls', activeWorkspaceId, page],
    queryFn: () => api.getPage<Call>(`/dialer/calls?direction=INBOUND&page=${page}`),
    enabled: Boolean(activeWorkspaceId),
    refetchInterval: 30_000,
  });

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['receptionists'] });
  const toggleMutation = useMutation({
    mutationFn: ({ id, number: _n, answering: _a, problem: _p, ...form }: Receptionist) =>
      api.put<Receptionist>(`/receptionists/${id}`, { ...form, enabled: !form.enabled }),
    onSuccess: (r) => {
      pushToast({ title: r.enabled ? `${r.name} is turned on` : `${r.name} is turned off`, variant: 'success' });
      void refresh();
    },
  });
  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/receptionists/${id}`),
    onSuccess: () => {
      setDeleting(null);
      pushToast({ title: 'Receptionist deleted', variant: 'success' });
      void refresh();
    },
  });

  const startNew = () =>
    setEditing({
      id: null,
      form: {
        name: 'Maya',
        businessName: org?.name ?? '',
        greeting: `Thanks for calling ${org?.name ?? 'us'}.`,
        businessInfo: '',
        instructions: '',
        urgentInfo: '',
        fallbackNumber: null,
        language: 'English',
        useKnowledge: false,
        enabled: true,
        phoneNumberId: null,
      },
    });

  const list = listQuery.data ?? [];
  const calls = callsQuery.data?.data ?? [];

  return (
    <div className="space-y-6 max-w-4xl">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-display font-bold text-[#111827]">AI Receptionist</h1>
          <p className="text-xs text-[#6B7280] mt-0.5">
            It answers your phone day and night, tells callers what they want to know, and takes messages.
          </p>
        </div>
        {mayChange && !editing && list.length > 0 && (
          <Button size="sm" variant="secondary" onClick={startNew}>
            Add receptionist
          </Button>
        )}
      </div>

      {editing ? (
        <ReceptionistForm
          key={editing.id ?? 'new'}
          id={editing.id}
          initial={editing.form}
          onClose={() => setEditing(null)}
        />
      ) : listQuery.isLoading ? (
        <Skeleton className="h-28 w-full rounded-xl" />
      ) : listQuery.isError ? (
        <p className="text-xs text-[#B91C1C]">Your receptionist could not be loaded. Please reload the page.</p>
      ) : list.length === 0 ? (
        <Card className="p-6">
          <EmptyState
            icon={<PhoneIncoming className="h-5 w-5" />}
            title="Nobody answers for you yet"
            description="Describe your business, choose a phone number, and the AI picks up every call."
            action={
              mayChange ? (
                <Button size="sm" onClick={startNew}>
                  Set up your receptionist
                </Button>
              ) : undefined
            }
          />
        </Card>
      ) : (
        list.map((r) => (
          <Card key={r.id} className="p-5 flex flex-wrap items-center justify-between gap-4">
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-sm font-semibold text-[#111827]">{r.name}</p>
                <Badge variant={r.answering ? 'success' : r.enabled ? 'warning' : 'neutral'}>
                  {r.answering ? 'Answering calls' : r.enabled ? 'Not answering yet' : 'Off'}
                </Badge>
              </div>
              <p className="text-xs text-[#4B5563]">
                {r.businessName} · {r.number ?? 'No phone number'}
              </p>
              {r.enabled && r.problem && <p className="text-xs text-[#92400E]">{r.problem}</p>}
            </div>
            {mayChange && (
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  aria-label={`Turn ${r.enabled ? 'off' : 'on'} ${r.name}`}
                  loading={toggleMutation.isPending && toggleMutation.variables?.id === r.id}
                  onClick={() => toggleMutation.mutate(r)}
                >
                  {r.enabled ? 'Turn off' : 'Turn on'}
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  aria-label={`Edit ${r.name}`}
                  onClick={() => {
                    const { id, number: _n, answering: _a, problem: _p, ...form } = r;
                    setEditing({ id, form });
                  }}
                >
                  Edit
                </Button>
                <Button size="sm" variant="ghost" aria-label={`Delete ${r.name}`} onClick={() => setDeleting(r)}>
                  Delete
                </Button>
              </div>
            )}
          </Card>
        ))
      )}

      <Card className="overflow-hidden">
        <h2 className="px-5 pt-5 pb-3 text-sm font-semibold text-[#111827]">Answered calls</h2>
        {callsQuery.isLoading ? (
          <Skeleton className="mx-5 mb-5 h-20 rounded-lg" />
        ) : callsQuery.isError ? (
          <p className="px-5 pb-5 text-xs text-[#B91C1C]">Your calls could not be loaded. Please reload the page.</p>
        ) : calls.length === 0 ? (
          <p className="px-5 pb-5 text-xs text-[#6B7280]">
            No calls yet. Each call shows up here with a summary and everything that was said.
          </p>
        ) : (
          <ul className="divide-y divide-[#E5E7EB] border-t border-[#E5E7EB]">
            {calls.map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  onClick={() => setOpenCall(c.id)}
                  className="w-full px-5 py-3.5 text-left text-xs hover:bg-[#F8FAFC] focus-visible:outline-2 focus-visible:-outline-offset-2"
                >
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-[#111827]">{c.fromNumber}</span>
                    {c.summary?.detectedIntent === 'URGENT' && <Badge variant="danger">Urgent</Badge>}
                    {c.summary?.detectedIntent === 'CALLBACK_REQUEST' && (
                      <Badge variant="warning">Wants a call back</Badge>
                    )}
                    <span className="ml-auto text-[#6B7280]">
                      {new Date(c.startedAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })} ·{' '}
                      {Math.floor(c.durationSec / 60)}:{String(c.durationSec % 60).padStart(2, '0')}
                    </span>
                  </span>
                  <span className="mt-1 block text-[#4B5563] whitespace-pre-line break-words">
                    {c.summary?.summaryText ?? (c.durationSec ? 'No summary' : 'The caller hung up right away')}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <TablePager
          page={page}
          totalPages={callsQuery.data?.meta.totalPages ?? 1}
          total={callsQuery.data?.meta.total}
          onPageChange={setPage}
        />
      </Card>

      <CallDetailDrawer callId={openCall} onClose={() => setOpenCall(null)} />
      <Modal
        open={Boolean(deleting)}
        onClose={() => setDeleting(null)}
        title={`Delete ${deleting?.name}?`}
        footer={
          <>
            <Button variant="ghost" onClick={() => setDeleting(null)}>
              Cancel
            </Button>
            <Button variant="danger" loading={deleteMutation.isPending} onClick={() => deleteMutation.mutate(deleting!.id)}>
              Delete
            </Button>
          </>
        }
      >
        <p className="text-xs text-[#4B5563]">
          The AI stops answering this number. The calls so far stay in your list.
        </p>
      </Modal>
    </div>
  );
}

function ReceptionistForm({ id, initial, onClose }: { id: string | null; initial: Form; onClose: () => void }) {
  const queryClient = useQueryClient();
  const activeWorkspaceId = useAuthStore((s) => s.activeWorkspaceId);
  const pushToast = useToastStore((s) => s.push);
  const [form, setForm] = useState(initial);
  const [newNumber, setNewNumber] = useState('');
  const set = (change: Partial<Form>) => setForm((f) => ({ ...f, ...change }));

  const numbersQuery = useQuery({
    queryKey: ['dialer-numbers', activeWorkspaceId],
    queryFn: () => api.get<PhoneNumber[]>('/dialer/numbers'),
  });
  const addNumberMutation = useMutation({
    meta: { quiet: true },
    mutationFn: () =>
      api.post<PhoneNumber>('/dialer/numbers', { e164Number: newNumber, friendlyName: 'Receptionist' }),
    onSuccess: async (n) => {
      setNewNumber('');
      await queryClient.invalidateQueries({ queryKey: ['dialer-numbers'] });
      set({ phoneNumberId: n.id });
    },
  });
  const [removing, setRemoving] = useState(false);
  const chosen = numbersQuery.data?.find((n) => n.id === form.phoneNumberId);
  const removeNumberMutation = useMutation({
    mutationFn: (numberId: string) => api.delete(`/dialer/numbers/${numberId}`),
    onSuccess: () => {
      setRemoving(false);
      set({ phoneNumberId: null });
      void queryClient.invalidateQueries({ queryKey: ['dialer-numbers'] });
      void queryClient.invalidateQueries({ queryKey: ['receptionists'] });
    },
  });
  const saveMutation = useMutation({
    meta: { quiet: true },
    mutationFn: () =>
      id ? api.put<Receptionist>(`/receptionists/${id}`, form) : api.post<Receptionist>('/receptionists', form),
    onSuccess: (r) => {
      pushToast({
        title: r.answering ? `${r.name} now answers your calls` : 'Saved',
        description: r.enabled ? (r.problem ?? undefined) : undefined,
        variant: 'success',
      });
      void queryClient.invalidateQueries({ queryKey: ['receptionists'] });
      onClose();
    },
  });

  return (
    <Card className="p-5">
      <form
        className="space-y-5"
        onSubmit={(e) => {
          e.preventDefault();
          saveMutation.mutate();
        }}
      >
        <div className="grid gap-4 sm:grid-cols-3">
          <Input label="Business name" required maxLength={120} value={form.businessName} onChange={(e) => set({ businessName: e.target.value })} />
          <Input label="Receptionist’s name" required maxLength={40} value={form.name} onChange={(e) => set({ name: e.target.value })} />
          <Input label="Language" required maxLength={40} value={form.language} onChange={(e) => set({ language: e.target.value })} />
        </div>

        <div>
          <Input label="First words" required minLength={5} maxLength={300} value={form.greeting} onChange={(e) => set({ greeting: e.target.value })} />
          <p className="mt-2 text-xs text-[#4B5563]">
            Callers hear: “{form.greeting} I’m {form.name}, an AI assistant, and this call is recorded. How can I help you?”
          </p>
        </div>

        <label className={labelClass}>
          About your business
          <textarea
            required
            minLength={20}
            maxLength={12_000}
            rows={9}
            value={form.businessInfo}
            placeholder={'Opening hours, address, services and prices, how to book, and the questions callers ask most.'}
            onChange={(e) => set({ businessInfo: e.target.value })}
            className={fieldClass}
          />
          <span className="mt-1 block font-normal text-[#6B7280]">
            It answers only from this text. What isn’t here, it takes a message for.
          </span>
        </label>

        <label className={labelClass}>
          Urgent calls (optional)
          <textarea
            maxLength={2000}
            rows={3}
            value={form.urgentInfo}
            placeholder="For example: heavy bleeding or a knocked-out tooth is urgent. Tell them to press a clean cloth on it."
            onChange={(e) => set({ urgentInfo: e.target.value })}
            className={fieldClass}
          />
          <span className="mt-1 block font-normal text-[#6B7280]">
            Say what counts as urgent and what callers should hear. Your team gets an alert marked URGENT when the call ends.
          </span>
        </label>

        <label className={labelClass}>
          Extra instructions (optional)
          <textarea
            maxLength={4000}
            rows={3}
            value={form.instructions}
            placeholder="For example: always ask whether it is a new or an existing customer."
            onChange={(e) => set({ instructions: e.target.value })}
            className={fieldClass}
          />
        </label>

        <label className="flex items-start gap-2.5 text-xs text-[#111827]">
          <input
            type="checkbox"
            className="mt-0.5"
            checked={form.useKnowledge}
            onChange={(e) => set({ useKnowledge: e.target.checked })}
          />
          <span>
            <span className="font-semibold">Also look up answers in my Knowledge documents</span>
            <span className="block text-[#6B7280]">Any caller can hear what is in them, so keep private documents out.</span>
          </span>
        </label>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className={labelClass}>
              Phone number it answers
              <select
                value={form.phoneNumberId ?? ''}
                onChange={(e) => set({ phoneNumberId: e.target.value || null })}
                className={fieldClass}
              >
                <option value="">Choose later</option>
                {(numbersQuery.data ?? []).map((n) => (
                  <option key={n.id} value={n.id}>
                    {n.e164Number} · {n.friendlyName}
                  </option>
                ))}
              </select>
            </label>
            {chosen && (
              <button
                type="button"
                onClick={() => setRemoving(true)}
                className="mt-1 min-h-8 text-xs font-medium text-[#B91C1C] hover:underline"
              >
                Remove {chosen.e164Number}
              </button>
            )}
          </div>
          <div className="flex items-end gap-2 self-start">
            <div className="flex-1">
              <Input
                label="Or add a number"
                type="tel"
                placeholder="+91 80 4000 1234"
                value={newNumber}
                onChange={(e) => setNewNumber(e.target.value)}
              />
            </div>
            <Button
              type="button"
              variant="secondary"
              loading={addNumberMutation.isPending}
              disabled={newNumber.trim().length < 8}
              onClick={() => addNumberMutation.mutate()}
            >
              Add
            </Button>
          </div>
        </div>
        {addNumberMutation.isError && (
          <p role="alert" className="text-xs text-[#B91C1C]">{messageOf(addNumberMutation.error)}</p>
        )}
        <p className="text-xs text-[#6B7280]">
          Our team checks and connects each new number. To keep the number your customers already know, ask your phone
          company to forward its calls to this one.
        </p>
        <div>
          <Input
            label="Backup phone (optional)"
            type="tel"
            maxLength={40}
            placeholder="+91 98765 43210"
            value={form.fallbackNumber ?? ''}
            onChange={(e) => set({ fallbackNumber: e.target.value || null })}
          />
          <p className="mt-1 text-xs text-[#6B7280]">
            Rings if the AI ever can’t take a call. Use a phone that doesn’t forward its calls to the number above.
          </p>
        </div>
        <p className="text-xs text-[#6B7280]">Answered calls use 2 AI credits for each started minute.</p>

        {saveMutation.isError && (
          <p role="alert" className="text-xs text-[#B91C1C]">{messageOf(saveMutation.error)}</p>
        )}
        <div className="flex gap-2">
          <Button type="submit" loading={saveMutation.isPending}>
            Save
          </Button>
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
        </div>
      </form>
      <Modal
        open={removing && Boolean(chosen)}
        onClose={() => setRemoving(false)}
        title={`Remove ${chosen?.e164Number}?`}
        footer={
          <>
            <Button variant="ghost" onClick={() => setRemoving(false)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              loading={removeNumberMutation.isPending}
              onClick={() => removeNumberMutation.mutate(chosen!.id)}
            >
              Remove
            </Button>
          </>
        }
      >
        <p className="text-xs text-[#4B5563]">
          The AI stops answering this number right away. To use it again, add it and our team checks it again.
        </p>
      </Modal>
    </Card>
  );
}
