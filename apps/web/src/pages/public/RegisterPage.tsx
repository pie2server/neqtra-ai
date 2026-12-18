import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import type { AuthUserDTO } from '@neqtra/types';
import { api, apiFieldError, ApiClientError } from '../../lib/api';
import { useAuthStore } from '../../store/auth';
import { useToastStore } from '../../store/toast';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Card } from '../../components/ui/Primitives';

const registerSchema = z.object({
  fullName: z.string().min(2, 'Full name is required'),
  // Not asked when joining from an invite; the server ignores it then.
  organizationName: z.string().optional(),
  email: z.string().email('Enter a valid work email'),
  password: z.string().min(8, 'Password must be at least 8 characters'),
});

type RegisterForm = z.infer<typeof registerSchema>;
const orgNameRequired = (v: RegisterForm) => (v.organizationName ?? '').trim().length >= 2;

export function RegisterPage() {
  const navigate = useNavigate();
  const setSession = useAuthStore((s) => s.setSession);
  const pushToast = useToastStore((s) => s.push);
  const [serverError, setServerError] = useState<string | null>(null);
  const [params] = useSearchParams();
  const inviteToken = params.get('invite') ?? undefined;
  const invite = useQuery({
    queryKey: ['invite-preview', inviteToken],
    queryFn: () =>
      api.get<{ email: string; organizationName: string }>(
        `/team/invitations/preview?token=${encodeURIComponent(inviteToken!)}`
      ),
    enabled: Boolean(inviteToken),
    retry: false,
  });

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<RegisterForm>({
    resolver: zodResolver(registerSchema),
    values: invite.data ? { fullName: '', email: invite.data.email, password: '', organizationName: '' } : undefined,
    resetOptions: { keepDirtyValues: true },
  });

  const onSubmit = async (values: RegisterForm) => {
    setServerError(null);
    if (!inviteToken && !orgNameRequired(values)) {
      setError('organizationName', { message: 'Organization name is required' }, { shouldFocus: true });
      return;
    }
    try {
      const data = await api.post<{
        user: AuthUserDTO;
        accessToken: string;
        refreshToken: string;
      }>('/auth/register', inviteToken ? { ...values, organizationName: undefined, inviteToken } : values);
      setSession(data);
      if (inviteToken) {
        pushToast({ title: `You joined ${invite.data?.organizationName ?? 'the organization'}`, variant: 'success' });
        navigate('/app');
        return;
      }
      pushToast({
        title: 'Workspace created',
        description: `Welcome to Neqtra AI, ${data.user.fullName}. Let's set up your first agent.`,
        variant: 'success',
      });
      navigate('/app/setup');
    } catch (err) {
      const passwordError = apiFieldError(err, 'password');
      if (passwordError) {
        setError('password', { message: passwordError }, { shouldFocus: true });
        return;
      }
      setServerError(err instanceof ApiClientError ? err.message : 'Unable to create account');
    }
  };

  return (
    <div className="min-h-[calc(100vh-4rem)] flex items-center justify-center bg-[#F8F9FB] px-4 py-12">
      <div className="w-full max-w-md">
        <div className="text-center mb-6">
          <h1 className="text-2xl font-display font-bold text-[#111827]">
            Create your Neqtra AI account
          </h1>
          <p className="text-xs text-[#6B7280] mt-1">
            Provision an isolated multi-tenant workspace in seconds.
          </p>
        </div>

        <Card className="p-6">
          <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
            {serverError && (
              <div className="p-3 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#B91C1C]">
                {serverError}
              </div>
            )}
            <Input
              label="Full Name"
              placeholder="Alex Rivera"
              error={errors.fullName?.message}
              {...register('fullName')}
            />
            {inviteToken ? (
              <p className="text-xs text-[#374151]">
                {invite.isError
                  ? 'This invitation link is invalid, expired or already used.'
                  : invite.data
                    ? `You're joining ${invite.data.organizationName}.`
                    : 'Checking the invitation…'}
              </p>
            ) : (
              <Input
                label="Organization / Agency Name"
                placeholder="Acme Revenue Labs"
                error={errors.organizationName?.message}
                {...register('organizationName')}
              />
            )}
            <Input
              label="Work Email"
              type="email"
              placeholder="alex@acmelabs.com"
              error={errors.email?.message}
              readOnly={Boolean(invite.data)}
              {...register('email')}
            />
            <Input
              label="Password"
              type="password"
              placeholder="At least 8 characters"
              error={errors.password?.message}
              {...register('password')}
            />
            <Button type="submit" loading={isSubmitting} className="w-full">
              {inviteToken ? 'Create account and join' : 'Create Workspace'}
            </Button>
          </form>
        </Card>

        <p className="text-xs text-center text-[#6B7280] mt-5">
          Already have an account?{' '}
          <Link to="/login" className="text-[#111827] font-semibold hover:underline">
            Sign in
          </Link>
        </p>
      </div>
    </div>
  );
}
