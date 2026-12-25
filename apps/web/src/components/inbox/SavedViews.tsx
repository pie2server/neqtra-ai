import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { hasPermission, type InboxFolder } from '@neqtra/types';
import { api } from '../../lib/api';
import { useAuthStore } from '../../store/auth';
import { useToastStore } from '../../store/toast';

export interface InboxView {
  folder: InboxFolder;
  label: string | null;
  search: string;
  channel: '' | 'email' | 'linkedin' | 'whatsapp';
  reply: 'all' | 'needs_reply' | 'waiting_on_lead';
  within: 'any' | '1' | '7' | '30';
}
interface SavedView extends InboxView {
  id: string;
  name: string;
}

/** Named filter combinations, shared by everyone in the workspace. */
export function SavedViews({
  current,
  onOpen,
}: {
  current: InboxView;
  onOpen: (view: InboxView) => void;
}) {
  const queryClient = useQueryClient();
  const pushToast = useToastStore((s) => s.push);
  const { user, activeOrgId, activeWorkspaceId } = useAuthStore();
  const role = user?.organizations.find((o) => o.id === activeOrgId)?.role;
  const canEdit = Boolean(role && hasPermission(role, 'workspace:write'));
  const [name, setName] = useState<string | null>(null);

  const workspaces = useQuery({
    queryKey: ['workspaces', activeOrgId],
    queryFn: () =>
      api.get<Array<{ id: string; companyProfile: { inboxViews?: SavedView[] } | null }>>(
        '/workspaces'
      ),
    enabled: Boolean(activeOrgId),
  });
  const workspace =
    workspaces.data?.find((w) => w.id === activeWorkspaceId) ?? workspaces.data?.[0];
  const views = workspace?.companyProfile?.inboxViews ?? [];

  const save = useMutation({
    mutationFn: (inboxViews: SavedView[]) =>
      api.patch(`/workspaces/${workspace!.id}`, { companyProfile: { inboxViews } }),
    onSuccess: () => {
      setName(null);
      return queryClient.invalidateQueries({ queryKey: ['workspaces', activeOrgId] });
    },
    onError: (err) =>
      pushToast({ title: 'View not saved', description: err.message, variant: 'error' }),
  });

  if (!workspace || (!views.length && !canEdit)) return null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-[var(--cb-muted,#4c5a65)] font-medium">Saved views:</span>
      {views.map((view) => (
        <span
          key={view.id}
          className="inline-flex items-center gap-1 pl-3 pr-2 py-1 rounded-full bg-surface/85 border border-[var(--cb-line,rgba(20,32,42,0.1))] text-[var(--cb-text,#14202a)]"
        >
          <button type="button" onClick={() => onOpen(view)} className="hover:opacity-75">
            {view.name}
          </button>
          {canEdit && (
            <button
              type="button"
              disabled={save.isPending}
              onClick={() => save.mutate(views.filter((v) => v.id !== view.id))}
              aria-label={`Remove view ${view.name}`}
              className="text-[var(--cb-faint,#64748b)] hover:text-[var(--cb-text,#14202a)]"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </span>
      ))}
      {canEdit &&
        (name === null ? (
          <button
            type="button"
            onClick={() => setName('')}
            className="px-3 py-1 rounded-full border border-dashed border-[var(--cb-line-2,rgba(20,32,42,0.22))] text-[var(--cb-muted,#4c5a65)] hover:text-[var(--cb-text,#14202a)]"
          >
            Save these filters
          </button>
        ) : (
          <form
            className="flex items-center gap-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              if (!name.trim()) return;
              save.mutate([...views, { ...current, id: crypto.randomUUID(), name: name.trim() }]);
            }}
          >
            <input
              autoFocus
              value={name}
              maxLength={40}
              onChange={(e) => setName(e.target.value)}
              placeholder="Name this view"
              aria-label="Name this view"
              className="h-7 px-3 rounded-full border border-[var(--cb-line-2,rgba(20,32,42,0.14))] bg-surface/90 text-xs text-[var(--cb-text,#14202a)]"
            />
            <button
              type="submit"
              disabled={save.isPending || !name.trim()}
              className="font-semibold text-[var(--cb-primary-ink,#1d5578)] disabled:opacity-50"
            >
              Save
            </button>
            <button type="button" onClick={() => setName(null)} className="text-[var(--cb-muted,#4c5a65)]">
              Cancel
            </button>
          </form>
        ))}
    </div>
  );
}
