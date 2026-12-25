import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import type { AuthUserDTO } from '@neqtra/types';
import { api, ApiClientError } from '../../lib/api';
import { useAuthStore } from '../../store/auth';
import { useToastStore } from '../../store/toast';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Primitives';

interface InvitePreview {
  email: string;
  role: string;
  organizationName: string;
  expiresAt: string;
}

const roleLabel = (role: string) => role.replace('ORG_', '').replace('_', ' ').toLowerCase();

/** D2: landing page for an invite link. Signed in → accept; otherwise create an account or sign in. */
export function InvitePage() {
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const navigate = useNavigate();
  const { user, accessToken, setUser, setActiveOrg } = useAuthStore();
  const pushToast = useToastStore((s) => s.push);
  const [error, setError] = useState<string | null>(null);
  const [accepting, setAccepting] = useState(false);

  const preview = useQuery({
    queryKey: ['invite-preview', token],
    queryFn: () => api.get<InvitePreview>(`/team/invitations/preview?token=${encodeURIComponent(token)}`),
    enabled: token.length >= 10,
    retry: false,
  });

  const accept = async () => {
    setError(null);
    setAccepting(true);
    try {
      const res = await api.post<{ organization: { id: string; name: string } }>('/team/invitations/accept', { token });
      const me = await api.get<{ user: AuthUserDTO }>('/auth/me');
      setUser(me.user);
      setActiveOrg(res.organization.id);
      pushToast({ title: `You joined ${res.organization.name}`, variant: 'success' });
      navigate('/app');
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to accept the invitation');
    } finally {
      setAccepting(false);
    }
  };

  const here = `/invite?token=${encodeURIComponent(token)}`;
  const signedIn = Boolean(user && accessToken);
  const inv = preview.data;

  let body: React.ReactNode;
  if (!token || preview.isError) {
    body = (
      <p className="text-sm text-ink2">
        This invitation link is invalid, expired or already used. Ask the person who invited you for a new one.
      </p>
    );
  } else if (preview.isLoading || !inv) {
    body = <p className="text-sm text-ink3">Checking the invitation…</p>;
  } else if (signedIn && user!.email.toLowerCase() !== inv.email.toLowerCase()) {
    body = (
      <p className="text-sm text-ink2">
        This invitation is for <strong>{inv.email}</strong>, but you're signed in as <strong>{user!.email}</strong>. Sign out and
        sign in with the invited address to accept it.
      </p>
    );
  } else if (signedIn) {
    body = (
      <Button className="w-full" loading={accepting} onClick={accept}>
        Join {inv.organizationName}
      </Button>
    );
  } else {
    body = (
      <div className="space-y-2">
        <Link
          to={`/register?invite=${encodeURIComponent(token)}`}
          className="flex h-10 w-full items-center justify-center rounded-lg bg-strong text-sm font-semibold text-white"
        >
          Create an account
        </Link>
        <Link
          to={`/login?next=${encodeURIComponent(here)}`}
          className="flex h-10 w-full items-center justify-center rounded-lg border border-line text-sm font-semibold text-ink"
        >
          I already have an account
        </Link>
      </div>
    );
  }

  return (
    <div className="min-h-[calc(100vh-4rem)] flex items-center justify-center bg-well px-4 py-12">
      <div className="w-full max-w-sm">
        <div className="text-center mb-6">
          <h1 className="text-2xl font-display font-bold text-ink">
            {inv ? `Join ${inv.organizationName}` : 'Team invitation'}
          </h1>
          {inv && (
            <p className="text-xs text-ink3 mt-1">
              Invited as {roleLabel(inv.role)} · {inv.email}
            </p>
          )}
        </div>
        <Card className="p-6 space-y-4">
          {error && (
            <div role="alert" className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
              {error}
            </div>
          )}
          {body}
        </Card>
      </div>
    </div>
  );
}
