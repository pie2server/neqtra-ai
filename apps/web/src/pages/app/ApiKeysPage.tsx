import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { KeyRound, Plus, Trash2, Copy, Check } from 'lucide-react';
import { api, ApiClientError } from '../../lib/api';
import { useAuthStore } from '../../store/auth';
import { useToastStore } from '../../store/toast';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Badge, Card } from '../../components/ui/Primitives';
import { Modal } from '../../components/ui/Modal';

export function ApiKeysPage() {
  const queryClient = useQueryClient();
  const { activeOrgId } = useAuthStore();
  const pushToast = useToastStore((s) => s.push);

  const [name, setName] = useState('');
  const [expiresInDays, setExpiresInDays] = useState('');
  const [newKey, setNewKey] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [pendingRevoke, setPendingRevoke] = useState<{ id: string; name: string } | null>(null);

  const keysQuery = useQuery({
    queryKey: ['api-keys', activeOrgId],
    queryFn: () =>
      api.get<Array<{ id: string; name: string; keyPrefix: string; scopes: string[]; expiresAt: string | null; createdAt: string }>>(
        '/api-keys'
      ),
    enabled: Boolean(activeOrgId),
  });

  const createMutation = useMutation({
    mutationFn: () => api.post<{ plaintextKey: string }>('/api-keys', { name, expiresInDays: expiresInDays ? Number(expiresInDays) : null }),
    onSuccess: (res) => {
      setName('');
      setNewKey(res.plaintextKey);
      queryClient.invalidateQueries({ queryKey: ['api-keys'] });
      pushToast({ title: 'API key generated', variant: 'success' });
    },
    onError: (err) =>
      pushToast({
        title: 'No key was made',
        description: err instanceof ApiClientError ? err.message : 'Try again in a moment.',
        variant: 'error',
      }),
  });

  const revokeMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/api-keys/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['api-keys'] });
      setPendingRevoke(null);
      pushToast({ title: 'API key revoked', variant: 'default' });
    },
    onError: () => pushToast({ title: 'Could not revoke the key', variant: 'error' }),
  });

  return (
    <div className="space-y-6 max-w-3xl">
      <div>
        <h1 className="text-xl font-display font-bold text-[#111827]">API Keys</h1>
        <p className="text-xs text-[#6B7280] mt-0.5">
          Keys are hashed with SHA-256 server-side and displayed only once upon creation.
        </p>
      </div>

      <Card className="p-5 space-y-4">
        <div className="flex flex-wrap gap-3 items-end">
          <div className="flex-1 min-w-48">
            <Input
              label="Key Label"
              placeholder="n8n Production Automation"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <label className="text-xs font-semibold text-[var(--cb-text,#14202a)] space-y-1.5">
            <span className="block">Stops working</span>
            <select
              value={expiresInDays}
              onChange={(e) => setExpiresInDays(e.target.value)}
              className="h-9 px-3 rounded-xl border border-[var(--cb-line-2,rgba(20,32,42,0.14))] bg-white text-sm font-normal"
            >
              <option value="">Never</option>
              <option value="30">After 30 days</option>
              <option value="90">After 90 days</option>
              <option value="365">After a year</option>
            </select>
          </label>
          <Button
            loading={createMutation.isPending}
            disabled={name.trim().length < 2}
            onClick={() => createMutation.mutate()}
          >
            <Plus className="h-3.5 w-3.5" /> Generate Key
          </Button>
        </div>

        {newKey && (
          <div className="p-3 rounded-lg bg-[#ECFDF5] border border-[#A7F3D0] flex items-center justify-between gap-2">
            <code className="text-xs text-[#047857] truncate">{newKey}</code>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                navigator.clipboard.writeText(newKey);
                setCopied(true);
                setTimeout(() => setCopied(false), 2000);
              }}
            >
              {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
            </Button>
          </div>
        )}
      </Card>

      <Card className="divide-y divide-[#E5E7EB]">
        {keysQuery.data?.map((k) => (
          <div key={k.id} className="p-4 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <KeyRound className="h-4 w-4 text-[#6B7280]" />
              <div>
                <p className="text-sm font-semibold text-[#111827]">{k.name}</p>
                <p className="text-xs font-mono text-[#6B7280]">{k.keyPrefix}••••••••</p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              {k.expiresAt && (
                <Badge variant={new Date(k.expiresAt) < new Date() ? 'danger' : 'warning'}>
                  {new Date(k.expiresAt) < new Date() ? 'Expired' : 'Until'} {new Date(k.expiresAt).toLocaleDateString()}
                </Badge>
              )}
              <Badge variant="neutral">{k.scopes.length} scopes</Badge>
              <button
                onClick={() => setPendingRevoke({ id: k.id, name: k.name })}
                className="p-1.5 text-[#9CA3AF] hover:text-[#DC2626]"
                aria-label="Revoke API key"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          </div>
        ))}
      </Card>

      <Modal
        open={!!pendingRevoke}
        onClose={() => setPendingRevoke(null)}
        title="Revoke API key"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setPendingRevoke(null)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              loading={revokeMutation.isPending}
              onClick={() => pendingRevoke && revokeMutation.mutate(pendingRevoke.id)}
            >
              Revoke key
            </Button>
          </div>
        }
      >
        <p className="text-sm text-[#374151]">
          Anything using <strong>{pendingRevoke?.name}</strong> stops working immediately. This cannot be undone.
        </p>
      </Modal>
    </div>
  );
}
