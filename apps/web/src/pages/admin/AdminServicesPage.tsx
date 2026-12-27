import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Copy, ExternalLink } from 'lucide-react';
import { api, ApiClientError } from '../../lib/api';
import { useToastStore } from '../../store/toast';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Modal } from '../../components/ui/Modal';
import { Badge, Card } from '../../components/ui/Primitives';
import { ErrorState, LoadingSkeleton } from '../../components/admin/AdminPrimitives';

interface Service {
  id: string;
  name: string;
  purpose: string;
  consoleUrl: string;
  callbackUrl: string | null;
  note: string | null;
  ready: boolean;
  testable: boolean;
  savedHere: boolean;
  fields: Array<{
    name: string;
    label: string;
    secret: boolean;
    hint: string | null;
    isSet: boolean;
    value: string | null;
  }>;
}

export function AdminServicesPage() {
  const queryClient = useQueryClient();
  const pushToast = useToastStore((s) => s.push);
  const [open, setOpen] = useState<Service | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [password, setPassword] = useState('');
  const [copied, setCopied] = useState(false);

  const query = useQuery({
    queryKey: ['admin-services'],
    queryFn: () => api.get<Service[]>('/admin/services'),
  });

  const close = () => {
    setOpen(null);
    setValues({});
    setPassword('');
    setCopied(false);
    changeMutation.reset();
  };
  const messageOf = (err: unknown) => (err instanceof ApiClientError ? err.message : 'Try again in a moment.');

  const changeMutation = useMutation({
    mutationFn: ({ id, remove }: { id: string; remove: boolean }) =>
      remove
        ? api.post(`/admin/services/${id}/remove`, { password })
        : api.put(`/admin/services/${id}`, { password, values: filled }),
    onSuccess: (_, { remove }) => {
      pushToast({ title: remove ? 'Keys removed' : 'Keys saved. They work right away.', variant: 'success' });
      close();
      void queryClient.invalidateQueries({ queryKey: ['admin-services'] });
      void queryClient.invalidateQueries({ queryKey: ['integration-catalog'] });
    },
  });
  const testMutation = useMutation({
    mutationFn: (id: string) => api.post<{ message: string }>(`/admin/services/${id}/test`, {}),
    onSuccess: ({ message }) => pushToast({ title: 'It works', description: message, variant: 'success' }),
    onError: (err) => pushToast({ title: 'That did not work', description: messageOf(err), variant: 'error' }),
  });

  const filled = Object.fromEntries(Object.entries(values).filter(([, v]) => v.trim()));
  const list = query.data ?? [];

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-display font-bold text-ink">Service Keys</h1>
        <p className="text-xs text-ink3 mt-0.5">
          Connect the outside services Neqtra needs, for every customer. Keys are stored encrypted and never shown again.
          {list.length > 0 && ` ${list.filter((s) => s.ready).length} of ${list.length} are set up.`}
        </p>
      </div>

      {query.isError ? (
        <ErrorState onRetry={() => query.refetch()} />
      ) : query.isLoading ? (
        <LoadingSkeleton rows={6} />
      ) : (
        <Card className="divide-y divide-line">
          {list.map((s) => (
            <div key={s.id} className="p-4 flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <p className="text-sm font-semibold text-ink">{s.name}</p>
                  <Badge variant={s.ready ? 'success' : 'neutral'}>{s.ready ? 'Set up' : 'Not set up'}</Badge>
                </div>
                <p className="text-xs text-ink3 mt-0.5">{s.purpose}</p>
              </div>
              <div className="flex items-center gap-2">
                {s.ready && s.testable && (
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`Test ${s.name}`}
                    loading={testMutation.isPending && testMutation.variables === s.id}
                    onClick={() => testMutation.mutate(s.id)}
                  >
                    Test
                  </Button>
                )}
                <Button size="sm" variant="secondary" aria-label={`${s.ready ? 'Change' : 'Set up'} ${s.name}`} onClick={() => setOpen(s)}>
                  {s.ready ? 'Change' : 'Set up'}
                </Button>
              </div>
            </div>
          ))}
        </Card>
      )}

      <Modal
        open={Boolean(open)}
        onClose={close}
        title={open?.name ?? ''}
        description={open?.note ?? open?.purpose}
        footer={
          <>
            {open?.savedHere && (
              <Button
                variant="ghost"
                className="mr-auto text-rose-600"
                disabled={!password || changeMutation.isPending}
                onClick={() =>
                  window.confirm(`Remove the saved ${open.name} keys? What needs them stops working.`) &&
                  changeMutation.mutate({ id: open.id, remove: true })
                }
              >
                Remove keys
              </Button>
            )}
            <Button variant="ghost" onClick={close}>
              Cancel
            </Button>
            <Button
              type="submit"
              form="service-keys"
              loading={changeMutation.isPending}
              disabled={!password || !Object.keys(filled).length}
            >
              Save keys
            </Button>
          </>
        }
      >
        {open && (
          <form
            id="service-keys"
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              changeMutation.mutate({ id: open.id, remove: false });
            }}
          >
            <a
              href={open.consoleUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-xs font-semibold text-ink underline"
            >
              Open {open.name} <ExternalLink className="h-3 w-3" />
            </a>
            {open.callbackUrl && (
              <div className="text-xs text-ink2">
                Add this address there:
                <span className="mt-1.5 flex items-center gap-2">
                  <code className="flex-1 min-w-0 break-all rounded-lg border border-line bg-well px-2.5 py-2 text-[11px]">
                    {open.callbackUrl}
                  </code>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    aria-label="Copy address"
                    onClick={() => {
                      void navigator.clipboard.writeText(open.callbackUrl!);
                      setCopied(true);
                    }}
                  >
                    {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  </Button>
                </span>
              </div>
            )}
            {open.fields.map((f) => (
              <Input
                key={f.name}
                label={f.label}
                type={f.secret ? 'password' : 'text'}
                autoComplete={f.secret ? 'new-password' : 'off'}
                spellCheck={false}
                placeholder={f.value ?? (f.isSet ? 'Saved. Leave empty to keep it.' : '')}
                hint={f.hint ?? undefined}
                value={values[f.name] ?? ''}
                onChange={(e) => setValues({ ...values, [f.name]: e.target.value })}
              />
            ))}
            <Input
              label="Your Neqtra password"
              type="password"
              autoComplete="current-password"
              hint="Asked again, because these keys can move money and read mail."
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            {changeMutation.isError && (
              <p role="alert" className="text-xs font-semibold text-rose-600">
                {messageOf(changeMutation.error)}
              </p>
            )}
          </form>
        )}
      </Modal>
    </div>
  );
}
