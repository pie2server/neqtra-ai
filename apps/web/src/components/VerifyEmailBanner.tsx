import { useMutation } from '@tanstack/react-query';
import { api, ApiClientError } from '../lib/api';
import { useAuthStore } from '../store/auth';
import { useToastStore } from '../store/toast';

export function VerifyEmailBanner() {
  const { user, impersonation } = useAuthStore();
  const pushToast = useToastStore((s) => s.push);
  const mutation = useMutation({
    mutationFn: () => api.post('/auth/email/send-verification'),
    onSuccess: () => pushToast({ title: 'Email sent', description: `Open the link we sent to ${user?.email}.`, variant: 'success' }),
    onError: (err) =>
      pushToast({
        title: 'No email was sent',
        description: err instanceof ApiClientError ? err.message : 'Try again in a moment.',
        variant: 'error',
      }),
  });
  // Unknown for sessions from before this existed, until the profile is loaded again
  if (impersonation || user?.emailVerified !== false) return null;
  return (
    <div className="bg-amber-50 border-b border-amber-200 text-amber-950 px-4 lg:px-6 py-2 text-xs flex flex-wrap items-center gap-x-3 gap-y-1">
      <span>Confirm your email address, so you can always get back into your account.</span>
      <button
        type="button"
        disabled={mutation.isPending || mutation.isSuccess}
        onClick={() => mutation.mutate()}
        className="font-semibold underline disabled:opacity-60 disabled:no-underline"
      >
        {mutation.isSuccess ? 'Email sent' : 'Send me the link'}
      </button>
    </div>
  );
}
