import { useEffect } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { useAuthStore } from '../../store/auth';

/** Where notifications lead: switches to the right workspace, then opens the page. */
export function OpenLinkPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [params] = useSearchParams();
  const workspaceId = params.get('workspace');
  const to = params.get('to') ?? '/app';

  const seen = params.get('seen');

  useEffect(() => {
    const { user, activeWorkspaceId, setActiveOrg, setActiveWorkspace } = useAuthStore.getState();
    const org = user?.organizations.find((o) => o.workspaces.some((w) => w.id === workspaceId));
    if (org && activeWorkspaceId !== workspaceId) {
      setActiveOrg(org.id);
      setActiveWorkspace(workspaceId);
    }
    if (seen) {
      void api
        .post(`/notifications/${seen}/read`)
        .then(() => queryClient.invalidateQueries({ queryKey: ['notifications'] }))
        .catch(() => null);
    }
    navigate(to.startsWith('/app') ? to : '/app', { replace: true });
  }, [navigate, queryClient, seen, to, workspaceId]);

  return null;
}
