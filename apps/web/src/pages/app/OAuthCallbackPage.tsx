import { useEffect, useRef } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { api, ApiClientError } from '../../lib/api';
import { takeReturnPath } from '../../lib/integrations';
import { useToastStore } from '../../store/toast';

/** Finishes one-click sign-in after the provider sends the user back. */
export function OAuthCallbackPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const pushToast = useToastStore((s) => s.push);
  const started = useRef(false);

  useEffect(() => {
    // The code works only once, and effects run twice in development
    if (started.current) return;
    started.current = true;

    const finish = async () => {
      const state = params.get('state');
      const code = params.get('code');
      try {
        if (params.get('error') || !state || !code) {
          const cancelled = /denied|cancel/i.test(params.get('error') ?? '');
          pushToast({
            title: cancelled ? 'Connection cancelled' : 'Could not connect',
            description: cancelled ? undefined : (params.get('error') ?? 'Please try again.'),
            variant: 'warning',
          });
          return;
        }
        const res = await api.post<{ name: string; displayName: string }>(
          '/integrations/oauth/complete',
          { state, code }
        );
        queryClient.invalidateQueries({ queryKey: ['integrations'] });
        queryClient.invalidateQueries({ queryKey: ['integrations-list'] });
        pushToast({
          title: `${res.name} connected`,
          description: res.displayName,
          variant: 'success',
        });
      } catch (err) {
        pushToast({
          title: 'Could not connect',
          description: err instanceof ApiClientError ? err.message : 'Please try again.',
          variant: 'error',
        });
      } finally {
        navigate(takeReturnPath(), { replace: true });
      }
    };
    void finish();
  }, [params, navigate, queryClient, pushToast]);

  return (
    <div className="py-24 flex flex-col items-center gap-3 text-sm text-[#4B5563]" role="status">
      <Loader2 className="h-5 w-5 animate-spin" />
      Finishing the connection…
    </div>
  );
}
