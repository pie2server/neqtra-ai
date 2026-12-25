import { useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, Laptop, ShieldCheck } from 'lucide-react';
import type { AuthUserDTO } from '@neqtra/types';
import { api, ApiClientError } from '../../lib/api';
import { useAuthStore } from '../../store/auth';
import { useToastStore } from '../../store/toast';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';
import { Badge, Card, Skeleton } from '../ui/Primitives';

const messageOf = (err: unknown) => (err instanceof ApiClientError ? err.message : 'Try again in a moment.');

export function FormAlert({ error }: { error: unknown }) {
  if (!error) return null;
  return (
    <div role="alert" className="p-3 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#B91C1C]">
      {messageOf(error)}
    </div>
  );
}

const codeInput = {
  label: 'Code from your app',
  autoComplete: 'one-time-code',
  placeholder: '123456',
  maxLength: 40,
} as const;

/** Two-step sign-in. `why` is shown when someone has to turn it on before going further. */
export function TwoFactorCard({ why }: { why?: string }) {
  const { user, setUser } = useAuthStore();
  const queryClient = useQueryClient();
  const pushToast = useToastStore((s) => s.push);
  const [mode, setMode] = useState<'idle' | 'password' | 'disable' | 'renew'>('idle');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [setup, setSetup] = useState<{ secret: string; url: string } | null>(null);
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const enabled = Boolean(user?.twoFactorEnabled);

  const close = () => {
    setMode('idle');
    setPassword('');
    setCode('');
    setSetup(null);
  };
  const reload = async () => {
    setUser((await api.get<{ user: AuthUserDTO }>('/auth/me')).user);
    // Pages that were refused before can load now
    void queryClient.invalidateQueries();
  };

  const setupMutation = useMutation({
    meta: { quiet: true },
    mutationFn: () => api.post<{ secret: string; url: string }>('/auth/two-factor/setup', { password }),
    onSuccess: (data) => {
      setPassword('');
      setSetup(data);
    },
  });
  const enableMutation = useMutation({
    meta: { quiet: true },
    mutationFn: () => api.post<{ recoveryCodes: string[] }>('/auth/two-factor/enable', { code }),
    onSuccess: (data) => {
      close();
      setRecoveryCodes(data.recoveryCodes);
    },
  });
  const changeMutation = useMutation({
    meta: { quiet: true },
    mutationFn: () =>
      api.post<{ recoveryCodes?: string[] }>(
        mode === 'renew' ? '/auth/two-factor/recovery-codes' : '/auth/two-factor/disable',
        { password, code }
      ),
    onSuccess: async (data) => {
      const turnedOff = mode === 'disable';
      close();
      if (data.recoveryCodes) setRecoveryCodes(data.recoveryCodes);
      if (turnedOff) {
        await reload();
        pushToast({ title: 'Two-step sign-in is off', variant: 'warning' });
      }
    },
  });
  const start = (next: typeof mode) => {
    setupMutation.reset();
    enableMutation.reset();
    changeMutation.reset();
    setMode(next);
  };

  return (
    <Card className="p-6 space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-[#141414]">Two-step sign-in</h2>
          <p className="text-xs text-[#666666] mt-0.5">
            {why ?? 'After your password, you also enter a code from an app on your phone.'}
          </p>
        </div>
        <Badge variant={enabled ? 'success' : 'neutral'}>{enabled ? 'On' : 'Off'}</Badge>
      </div>

      {recoveryCodes ? (
        <div className="space-y-3">
          <p className="text-xs text-[#374151]">
            Keep these recovery codes somewhere safe. Each one signs you in once if you lose your phone. They are not
            shown again.
          </p>
          <ul className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1 max-w-md p-4 rounded-lg bg-[#F8F9FB] border border-[#E5E7EB] font-mono text-xs text-[#111827]">
            {recoveryCodes.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              onClick={async () => {
                const copied = await navigator.clipboard.writeText(recoveryCodes.join('\n')).then(
                  () => true,
                  () => false
                );
                pushToast(
                  copied
                    ? { title: 'Recovery codes copied', variant: 'success' }
                    : { title: 'Could not copy. Select the codes and copy them yourself.', variant: 'warning' }
                );
              }}
            >
              <Copy className="h-3.5 w-3.5" /> Copy codes
            </Button>
            <Button
              onClick={() => {
                setRecoveryCodes(null);
                void reload();
              }}
            >
              I saved them
            </Button>
          </div>
        </div>
      ) : setup ? (
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            enableMutation.mutate();
          }}
        >
          <p className="text-xs text-[#374151]">
            Scan this with an authenticator app, such as Google Authenticator or 1Password. Then enter the code it shows.
          </p>
          <div className="flex flex-col sm:flex-row sm:items-center gap-4">
            <div className="p-3 w-fit rounded-xl bg-white border border-[#E5E7EB]">
              <QRCodeSVG value={setup.url} size={148} marginSize={1} title="Scan with your authenticator app" />
            </div>
            <div className="min-w-0">
              <p className="text-xs text-[#666666]">Can’t scan it? Type this key into the app:</p>
              <p className="font-mono text-xs text-[#111827] break-all mt-1">{setup.secret.match(/.{4}/g)?.join(' ')}</p>
            </div>
          </div>
          <div className="space-y-4 max-w-sm">
            <FormAlert error={enableMutation.error} />
            <Input {...codeInput} inputMode="numeric" autoFocus value={code} onChange={(e) => setCode(e.target.value)} />
            <div className="flex gap-2">
              <Button type="submit" loading={enableMutation.isPending} disabled={code.trim().length < 6}>
                Turn on
              </Button>
              <Button type="button" variant="ghost" onClick={close}>
                Cancel
              </Button>
            </div>
          </div>
        </form>
      ) : mode === 'idle' ? (
        <div className="flex flex-wrap gap-2">
          {enabled ? (
            <>
              <Button variant="secondary" onClick={() => start('renew')}>
                New recovery codes
              </Button>
              <Button variant="ghost" onClick={() => start('disable')}>
                Turn off
              </Button>
            </>
          ) : (
            <Button onClick={() => start('password')}>
              <ShieldCheck className="h-3.5 w-3.5" /> Turn on
            </Button>
          )}
        </div>
      ) : (
        <form
          className="space-y-4 max-w-sm"
          onSubmit={(e) => {
            e.preventDefault();
            if (mode === 'password') setupMutation.mutate();
            else changeMutation.mutate();
          }}
        >
          <FormAlert error={setupMutation.error ?? changeMutation.error} />
          <Input
            label="Your password"
            type="password"
            autoComplete="current-password"
            autoFocus
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          {mode !== 'password' && (
            <Input {...codeInput} hint="Or one of your recovery codes" value={code} onChange={(e) => setCode(e.target.value)} />
          )}
          <div className="flex gap-2">
            <Button
              type="submit"
              variant={mode === 'disable' ? 'danger' : undefined}
              loading={setupMutation.isPending || changeMutation.isPending}
              disabled={!password || (mode !== 'password' && code.trim().length < 6)}
            >
              {mode === 'password' ? 'Continue' : mode === 'renew' ? 'Make new codes' : 'Turn off'}
            </Button>
            <Button type="button" variant="ghost" onClick={close}>
              Cancel
            </Button>
          </div>
        </form>
      )}
    </Card>
  );
}

interface SessionRow {
  id: string;
  device: string;
  ipAddress: string | null;
  lastActiveAt: string;
  current: boolean;
}

export function SessionsCard() {
  const queryClient = useQueryClient();
  const pushToast = useToastStore((s) => s.push);
  const query = useQuery({ queryKey: ['auth-sessions'], queryFn: () => api.get<SessionRow[]>('/auth/sessions') });
  const endMutation = useMutation({
    mutationFn: (id: string | null) =>
      id ? api.delete(`/auth/sessions/${id}`) : api.post('/auth/sessions/end-others'),
    onSuccess: () => {
      pushToast({ title: 'Signed out', variant: 'success' });
      void queryClient.invalidateQueries({ queryKey: ['auth-sessions'] });
    },
    onError: (err) => pushToast({ title: 'Could not sign out', description: messageOf(err), variant: 'error' }),
  });
  const sessions = query.data ?? [];

  return (
    <Card className="p-6 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-[#141414]">Signed-in devices</h2>
          <p className="text-xs text-[#666666] mt-0.5">Don’t recognise one? Sign it out and change your password.</p>
        </div>
        {sessions.some((s) => !s.current) && (
          <Button size="sm" variant="secondary" loading={endMutation.isPending} onClick={() => endMutation.mutate(null)}>
            Sign out all others
          </Button>
        )}
      </div>
      {query.isLoading ? (
        <Skeleton className="h-20 w-full" />
      ) : query.isError ? (
        <FormAlert error={query.error} />
      ) : (
        <ul className="divide-y divide-[#E5E7EB] border border-[#E5E7EB] rounded-lg">
          {sessions.map((s) => (
            <li key={s.id} className="p-3.5 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <Laptop className="h-4 w-4 text-[#6B7280] shrink-0" />
                <div className="min-w-0">
                  <p className="text-sm font-medium text-[#111827]">{s.device}</p>
                  <p className="text-xs text-[#6B7280] truncate">
                    {new Date(s.lastActiveAt).toLocaleString()}
                    {s.ipAddress ? ` · ${s.ipAddress}` : ''}
                  </p>
                </div>
              </div>
              {s.current ? (
                <Badge variant="success">This device</Badge>
              ) : (
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={`Sign out ${s.device}`}
                  disabled={endMutation.isPending}
                  onClick={() => endMutation.mutate(s.id)}
                >
                  Sign out
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
