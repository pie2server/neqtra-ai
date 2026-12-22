import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { hasPermission } from '@neqtra/types';
import { api } from '../../lib/api';
import { useAuthStore } from '../../store/auth';
import { useToastStore } from '../../store/toast';
import { Button } from '../ui/Button';
import { Card, Skeleton, Switch } from '../ui/Primitives';

interface ReplyRules {
  escalationRules: { keywords: string };
  meetingFlows: {
    noShowEnabled: boolean;
    noShowTemplate: string;
    cancelEnabled: boolean;
    cancelTemplate: string;
  };
}

const DEFAULTS: ReplyRules = {
  escalationRules: { keywords: '' },
  meetingFlows: {
    noShowEnabled: false,
    noShowTemplate:
      'Hi {{firstName}}, looks like we missed each other today. Would another time this week work for you?',
    cancelEnabled: false,
    cancelTemplate:
      'Hi {{firstName}}, thanks for letting me know. I am happy to find another time whenever it suits you.',
  },
};

const FOLLOW_UPS = [
  {
    key: 'noShow',
    title: 'Customer didn’t show up',
    help: 'Written when you press “Didn’t show up” on a past booking.',
  },
  {
    key: 'cancel',
    title: 'Customer cancelled',
    help: 'Written when a customer cancels with the link in their booking page.',
  },
] as const;

/** Rules for this workspace's replies: what a person must see first, and what follows a meeting. */
export function ReplyRulesCard() {
  const queryClient = useQueryClient();
  const pushToast = useToastStore((s) => s.push);
  const { user, activeOrgId, activeWorkspaceId } = useAuthStore();
  const role = user?.organizations.find((o) => o.id === activeOrgId)?.role;
  const canEdit = Boolean(role && hasPermission(role, 'workspace:write'));

  const workspaces = useQuery({
    queryKey: ['workspaces', activeOrgId],
    queryFn: () =>
      api.get<Array<{ id: string; name: string; companyProfile: Partial<ReplyRules> | null }>>(
        '/workspaces'
      ),
    enabled: Boolean(activeOrgId),
  });
  const workspace =
    workspaces.data?.find((w) => w.id === activeWorkspaceId) ?? workspaces.data?.[0];

  const [rules, setRules] = useState(DEFAULTS);
  const workspaceId = workspace?.id;
  useEffect(() => {
    const saved = workspace?.companyProfile;
    setRules({
      escalationRules: { ...DEFAULTS.escalationRules, ...saved?.escalationRules },
      meetingFlows: { ...DEFAULTS.meetingFlows, ...saved?.meetingFlows },
    });
    // Only on opening a workspace: a background refresh must not undo what is being typed
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceId]);

  const save = useMutation({
    mutationFn: () => api.patch(`/workspaces/${workspaceId}`, { companyProfile: rules }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['workspaces', activeOrgId] });
      pushToast({ title: 'Reply rules saved', variant: 'success' });
    },
    onError: (err) => pushToast({ title: 'Not saved', description: err.message, variant: 'error' }),
  });

  if (!workspace) return <Skeleton className="h-64 w-full" />;
  const setFlows = (change: Partial<ReplyRules['meetingFlows']>) =>
    setRules((r) => ({ ...r, meetingFlows: { ...r.meetingFlows, ...change } }));

  return (
    <form
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <Card className="p-6 space-y-4">
        <div>
          <h2 className="text-sm font-semibold text-[#111827]">Always ask me first</h2>
          <p className="text-xs text-[#6B7280] mt-0.5">
            When a customer’s email contains one of these words, the agent’s reply waits for your
            approval, even if it normally sends by itself. Applies to {workspace.name}.
          </p>
        </div>
        <label className="block space-y-1.5">
          <span className="block text-xs font-medium text-[#374151]">Words, separated by commas</span>
          <textarea
            rows={2}
            disabled={!canEdit}
            maxLength={1000}
            placeholder="discount, contract, refund"
            value={rules.escalationRules.keywords}
            onChange={(e) =>
              setRules((r) => ({ ...r, escalationRules: { keywords: e.target.value } }))
            }
            className="w-full rounded-lg border border-[#E5E7EB] p-3 text-sm text-[#111827]"
          />
        </label>
        <p className="text-xs text-[#6B7280]">
          Complaints, requests to stop emailing, and messages the AI is unsure about are never
          answered automatically.
        </p>
      </Card>

      <Card className="p-6 space-y-5">
        <div>
          <h2 className="text-sm font-semibold text-[#111827]">After a missed or cancelled meeting</h2>
          <p className="text-xs text-[#6B7280] mt-0.5">
            The message is put in your approvals. It is sent only when you approve it, and only if
            there is an email conversation with that customer.
          </p>
        </div>
        {FOLLOW_UPS.map(({ key, title, help }) => (
          <div key={key} className="space-y-2">
            <div className="flex items-center justify-between gap-4">
              <div>
                <p className="text-xs font-semibold text-[#111827]">{title}</p>
                <p className="text-xs text-[#6B7280]">{help}</p>
              </div>
              <Switch
                ariaLabel={title}
                disabled={!canEdit}
                checked={rules.meetingFlows[`${key}Enabled`]}
                onChange={(on) => setFlows({ [`${key}Enabled`]: on })}
              />
            </div>
            {rules.meetingFlows[`${key}Enabled`] && (
              <textarea
                rows={3}
                required
                maxLength={2000}
                disabled={!canEdit}
                aria-label={`Message: ${title}`}
                value={rules.meetingFlows[`${key}Template`]}
                onChange={(e) => setFlows({ [`${key}Template`]: e.target.value })}
                className="w-full rounded-lg border border-[#E5E7EB] p-3 text-sm text-[#111827]"
              />
            )}
          </div>
        ))}
      </Card>
      {canEdit && (
        <Button type="submit" loading={save.isPending}>
          Save rules
        </Button>
      )}
    </form>
  );
}
