import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { useAuthStore } from '../store/auth';

/** The people in this account, for choosing who something is assigned to. */
export function useTeam() {
  const activeOrgId = useAuthStore((s) => s.activeOrgId);
  const { data } = useQuery({
    queryKey: ['team', activeOrgId],
    queryFn: () =>
      api.get<{ members: Array<{ user: { id: string; fullName: string; email: string } }> }>(
        '/team'
      ),
    enabled: Boolean(activeOrgId),
  });
  return data?.members.map((m) => m.user) ?? [];
}
