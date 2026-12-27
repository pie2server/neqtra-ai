import { useEffect, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api, ApiClientError } from '../../lib/api';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Card, Skeleton } from '../../components/ui/Primitives';

const messageOf = (err: unknown) => (err instanceof ApiClientError ? err.message : 'Try again in a moment.');

/** First start of a new server. Works once: afterwards the server no longer has this address. */
export function SetupPage() {
  const status = useQuery({
    queryKey: ['setup'],
    queryFn: () => api.get<{ builtIn: boolean }>('/setup'),
    retry: false,
    refetchOnWindowFocus: false,
  });
  // Stays when the server restarts and the question above gets another answer
  const [recoveryKey, setRecoveryKey] = useState<string | null>(null);

  return (
    <main className="min-h-[100dvh] bg-well px-4 py-12">
      <div className="mx-auto w-full max-w-lg">
        <h1 className="text-2xl font-display font-bold text-ink">{recoveryKey ? 'Neqtra is set up' : 'Set up Neqtra'}</h1>
        {recoveryKey ? (
          <Finished recoveryKey={recoveryKey} />
        ) : status.isLoading ? (
          <Skeleton className="mt-6 h-64 w-full rounded-xl" />
        ) : status.data ? (
          <SetupForm builtIn={status.data.builtIn} onDone={setRecoveryKey} />
        ) : status.error instanceof ApiClientError && status.error.status === 404 ? (
          <p className="mt-2 text-sm text-ink2">
            This server is already set up.{' '}
            <Link to="/login" className="font-semibold text-ink underline">
              Sign in
            </Link>
          </p>
        ) : (
          <p role="alert" className="mt-2 text-sm text-ink2">
            {messageOf(status.error)}{' '}
            <button type="button" className="font-semibold text-ink underline" onClick={() => void status.refetch()}>
              Try again
            </button>
          </p>
        )}
      </div>
    </main>
  );
}

function SetupForm({ builtIn, onDone }: { builtIn: boolean; onDone: (recoveryKey: string) => void }) {
  // The link in the server log has the code after the "#"
  const [code, setCode] = useState(() => window.location.hash.slice(1));
  const [elsewhere, setElsewhere] = useState(!builtIn);
  const [name, setName] = useState('neqtra_ai');
  const [server, setServer] = useState({ host: '', port: '5432', user: '', password: '', encrypted: true });
  const [admin, setAdmin] = useState({ fullName: '', email: '', password: '' });
  const [repeated, setRepeated] = useState('');
  const [oldKey, setOldKey] = useState('');

  const database = { server: elsewhere ? server : null, name };
  const check = useMutation({
    meta: { quiet: true },
    mutationFn: () => api.post<{ database: 'new' | 'empty' }>('/setup/check', { code: code.trim(), database }),
  });
  const save = useMutation({
    meta: { quiet: true },
    mutationFn: () => api.post<{ recoveryKey: string }>('/setup', { code: code.trim(), database, admin, recoveryKey: oldKey.trim() || null }),
    onSuccess: (data) => {
      window.history.replaceState(null, '', '/setup');
      onDone(data.recoveryKey);
    },
  });
  // What was checked is no longer what is on the screen
  const changeDatabase = (change: () => void) => {
    check.reset();
    change();
  };
  const differs = repeated !== '' && repeated !== admin.password;

  return (
    <form
      className="mt-6 space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        if (repeated === admin.password) save.mutate();
      }}
    >
      <Card className="p-5">
        <Input
          label="Setup code"
          required
          autoComplete="off"
          spellCheck={false}
          hint="It is in the log of the server: docker compose logs api"
          value={code}
          onChange={(e) => setCode(e.target.value)}
        />
      </Card>

      <Card className="space-y-4 p-5">
        <h2 className="text-sm font-semibold text-ink">Database</h2>
        {builtIn && (
          <fieldset className="space-y-2.5 text-xs text-ink">
            <legend className="sr-only">Where the database runs</legend>
            {[
              { value: false, title: 'On this server', text: 'Already installed. Nothing else to fill in.' },
              { value: true, title: 'On another server', text: 'Your own PostgreSQL, or one from a cloud provider.' },
            ].map((o) => (
              <label key={o.title} className="flex items-start gap-2.5">
                <input
                  type="radio"
                  name="where"
                  className="mt-0.5"
                  checked={elsewhere === o.value}
                  onChange={() => changeDatabase(() => setElsewhere(o.value))}
                />
                <span>
                  <span className="block font-semibold">{o.title}</span>
                  <span className="block text-ink3">{o.text}</span>
                </span>
              </label>
            ))}
          </fieldset>
        )}
        {elsewhere && (
          <>
            <div className="grid gap-4 sm:grid-cols-[1fr_6rem]">
              <Input label="Address" required placeholder="db.example.com" value={server.host} onChange={(e) => changeDatabase(() => setServer({ ...server, host: e.target.value }))} />
              <Input label="Port" required inputMode="numeric" value={server.port} onChange={(e) => changeDatabase(() => setServer({ ...server, port: e.target.value }))} />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Input label="User name" required autoComplete="off" value={server.user} onChange={(e) => changeDatabase(() => setServer({ ...server, user: e.target.value }))} />
              <Input label="Database password" required type="password" autoComplete="off" value={server.password} onChange={(e) => changeDatabase(() => setServer({ ...server, password: e.target.value }))} />
            </div>
            <label className="flex items-start gap-2.5 text-xs text-ink">
              <input type="checkbox" className="mt-0.5" checked={server.encrypted} onChange={(e) => changeDatabase(() => setServer({ ...server, encrypted: e.target.checked }))} />
              <span>
                <span className="block font-semibold">Encrypt the connection</span>
                <span className="block text-ink3">Only turn this off inside a private network.</span>
              </span>
            </label>
          </>
        )}
        <Input label="Database name" required hint="It is created for you if it does not exist yet." value={name} onChange={(e) => changeDatabase(() => setName(e.target.value))} />
        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" size="sm" variant="secondary" disabled={!code} loading={check.isPending} onClick={() => check.mutate()}>
            Check the database
          </Button>
          <p role="status" className={`text-xs ${check.isError ? 'text-red-700' : 'text-ink2'}`}>
            {check.isError
              ? messageOf(check.error)
              : check.data && (check.data.database === 'new' ? 'It works. The database will be created.' : 'It works. The database is empty and ready.')}
          </p>
        </div>
      </Card>

      <Card className="space-y-4 p-5">
        <div>
          <h2 className="text-sm font-semibold text-ink">Your admin account</h2>
          <p className="mt-0.5 text-xs text-ink3">It controls everything on this server, so choose a strong password.</p>
        </div>
        <Input label="Your name" required autoComplete="name" value={admin.fullName} onChange={(e) => setAdmin({ ...admin, fullName: e.target.value })} />
        <Input label="Email" required type="email" autoComplete="username" value={admin.email} onChange={(e) => setAdmin({ ...admin, email: e.target.value })} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Input label="Password" required minLength={8} type="password" autoComplete="new-password" value={admin.password} onChange={(e) => setAdmin({ ...admin, password: e.target.value })} />
          <Input label="Repeat password" required type="password" autoComplete="new-password" error={differs ? 'The passwords do not match.' : undefined} value={repeated} onChange={(e) => setRepeated(e.target.value)} />
        </div>
      </Card>

      <Card className="p-5">
        <Input
          label="Recovery key of your old server (optional)"
          autoComplete="off"
          spellCheck={false}
          hint="Only when you will restore a backup here. Leave it empty for a new start."
          value={oldKey}
          onChange={(e) => setOldKey(e.target.value)}
        />
      </Card>

      {save.isError && (
        <p role="alert" className="text-xs text-red-700">{messageOf(save.error)}</p>
      )}
      <Button type="submit" loading={save.isPending} className="w-full">
        {save.isPending ? 'Creating the database…' : 'Set up Neqtra'}
      </Button>
    </form>
  );
}

function Finished({ recoveryKey }: { recoveryKey: string }) {
  const [copied, setCopied] = useState(false);
  const [ready, setReady] = useState(false);

  // The app starts now. Once it runs, it no longer knows the address of the setup.
  useEffect(() => {
    if (ready) return;
    const timer = setInterval(() => {
      api.get('/setup').catch((err) => {
        if (err instanceof ApiClientError && err.status === 404) setReady(true);
      });
    }, 2000);
    return () => clearInterval(timer);
  }, [ready]);

  return (
    <Card className="mt-6 space-y-5 p-5">
      <div className="space-y-2 text-xs text-ink2">
        <h2 className="text-sm font-semibold text-ink">Save your recovery key</h2>
        <p>It is shown only now. Keep it outside this server, for example in a password manager. Without it, a restored backup can’t read the saved service keys and connected mailboxes.</p>
        <code className="block break-all rounded-lg border border-line bg-well p-3 text-[11px] text-ink">{recoveryKey}</code>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          onClick={() => {
            void navigator.clipboard.writeText(recoveryKey);
            setCopied(true);
          }}
        >
          {copied ? 'Copied' : 'Copy the key'}
        </Button>
      </div>
      <div className="space-y-3 border-t border-line pt-5 text-xs text-ink2">
        <p>Next, sign in and open <span className="font-semibold text-ink">Service Keys</span> to connect email, payments and the voice server.</p>
        {ready ? (
          <Link to="/login?next=/admin/services" className="btn-go">
            Sign in
          </Link>
        ) : (
          <p role="status">Neqtra is starting…</p>
        )}
      </div>
    </Card>
  );
}
