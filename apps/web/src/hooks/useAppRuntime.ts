import { useQuery } from '@tanstack/react-query';
import type { EffectiveAppExperienceDTO } from '@neqtra/types';
import { api } from '../lib/api';
import { useAuthStore } from '../store/auth';

/** Plan, switched-on features and look of the open business, as set in the admin area. */
export function useAppRuntime() {
  const { user, activeOrgId } = useAuthStore();
  return useQuery({
    queryKey: ['auth-runtime', activeOrgId],
    queryFn: () =>
      api.get<{
        flags: Record<
          string,
          { enabled: boolean; description: string | null; scope: 'global' | 'organization' }
        >;
        effectiveExperience?: EffectiveAppExperienceDTO;
        organization: {
          id: string;
          name: string;
          status: string;
          planName: string | null;
          creditsRemaining: number | null;
        } | null;
      }>('/auth/runtime'),
    refetchInterval: 30_000,
    enabled: Boolean(user),
  });
}
