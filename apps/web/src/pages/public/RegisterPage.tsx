import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import {
  AlertCircle,
  ArrowRight,
  Building2,
  Eye,
  EyeOff,
  Lock,
  Mail,
  User,
} from 'lucide-react';
import type { AuthUserDTO } from '@neqtra/types';
import { api, apiFieldError, ApiClientError } from '../../lib/api';
import { useAuthStore } from '../../store/auth';
import { useToastStore } from '../../store/toast';
import { Button } from '../../components/ui/Button';
import { AuthLayout } from '../../components/auth/AuthLayout';
import { cn } from '../../lib/cn';

const registerSchema = z.object({
  fullName: z.string().min(2, 'Full name is required'),
  // Not asked when joining from an invite; the server ignores it then.
  organizationName: z.string().optional(),
  email: z.string().email('Enter a valid work email'),
  password: z.string().min(8, 'Password must be at least 8 characters'),
});

type RegisterForm = z.infer<typeof registerSchema>;
const orgNameRequired = (v: RegisterForm) => (v.organizationName ?? '').trim().length >= 2;

function getPasswordStrength(password: string) {
  let score = 0;
  if (password.length >= 8) score += 1;
  if (password.length >= 12) score += 1;
  if (/[A-Z]/.test(password) && /[a-z]/.test(password)) score += 1;
  if (/[0-9]/.test(password) || /[^A-Za-z0-9]/.test(password)) score += 1;
  return score;
}

function slugifyOrg(name: string) {
  return name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 28);
}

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
  const [showPassword, setShowPassword] = useState(false);

  const {
    register,
    handleSubmit,
    setError,
    watch,
    formState: { errors, isSubmitting },
  } = useForm<RegisterForm>({
    resolver: zodResolver(registerSchema),
    values: invite.data ? { fullName: '', email: invite.data.email, password: '', organizationName: '' } : undefined,
    resetOptions: { keepDirtyValues: true },
  });

  const orgName = watch('organizationName') ?? '';
  const passwordValue = watch('password') ?? '';

  const workspaceSlug = useMemo(() => slugifyOrg(orgName), [orgName]);
  const passwordScore = useMemo(() => getPasswordStrength(passwordValue), [passwordValue]);

  const strengthLabel =
    passwordValue.length === 0
      ? ''
      : passwordScore <= 1
        ? 'Weak'
        : passwordScore === 2
          ? 'Fair'
          : passwordScore === 3
            ? 'Good'
            : 'Strong';

  const strengthColor =
    passwordScore <= 1
      ? 'bg-[#EF4444]'
      : passwordScore === 2
        ? 'bg-[#F59E0B]'
        : passwordScore === 3
          ? 'bg-[#3B82F6]'
          : 'bg-[#10B981]';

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
    <AuthLayout
      mode="register"
      title="Start your 14-day free trial"
      subtitle="14-day free trial · No card needed · Nothing sends without your approval"
      footer={
        <span>
          Already have an account?{' '}
          <Link to="/login" className="text-[#059669] font-semibold hover:text-[#047857] hover:underline">
            Login
          </Link>
        </span>
      }
    >
      <form onSubmit={handleSubmit(onSubmit)} className="space-y-3" noValidate>
        {serverError && (
          <div
            role="alert"
            className="flex items-start gap-2 p-3 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#B91C1C]"
          >
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{serverError}</span>
          </div>
        )}

        {/* Row 1: Full Name + Organization side-by-side to keep single-viewport fit */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1">
            <label htmlFor="reg-fullname" className="block text-xs font-semibold text-[#374151]">
              Full Name
            </label>
            <div className="relative">
              <User className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[#9CA3AF]" />
              <input
                id="reg-fullname"
                type="text"
                autoComplete="name"
                placeholder="Alex Rivera"
                aria-invalid={Boolean(errors.fullName)}
                className={cn(
                  'block w-full h-10 rounded-xl border bg-[#F8FAFC] focus:bg-white pl-9 pr-3 text-sm text-[#0F172A] placeholder:text-[#94A3B8] transition-all focus:outline-none focus:ring-2 focus:ring-[#10B981]/20 focus:border-[#10B981]',
                  errors.fullName
                    ? 'border-[#DC2626] focus:border-[#DC2626] focus:ring-[#DC2626]/15'
                    : 'border-[#E2E8F0] hover:border-[#CBD5E1]'
                )}
                {...register('fullName')}
              />
            </div>
            {errors.fullName && (
              <p className="text-[11px] text-[#DC2626]">{errors.fullName.message}</p>
            )}
          </div>

          {inviteToken ? (
            <p className="self-center text-xs text-[#374151]">
              {invite.isError
                ? 'This invitation link is invalid, expired or already used.'
                : invite.data
                  ? `You're joining ${invite.data.organizationName}.`
                  : 'Checking the invitation…'}
            </p>
          ) : (
            <div className="space-y-1">
              <label htmlFor="reg-org" className="block text-xs font-semibold text-[#374151]">
                Organization
              </label>
              <div className="relative">
                <Building2 className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[#9CA3AF]" />
                <input
                  id="reg-org"
                  type="text"
                  autoComplete="organization"
                  placeholder="Acme Revenue"
                  aria-invalid={Boolean(errors.organizationName)}
                  className={cn(
                    'block w-full h-10 rounded-xl border bg-[#F8FAFC] focus:bg-white pl-9 pr-3 text-sm text-[#0F172A] placeholder:text-[#94A3B8] transition-all focus:outline-none focus:ring-2 focus:ring-[#10B981]/20 focus:border-[#10B981]',
                    errors.organizationName
                      ? 'border-[#DC2626] focus:border-[#DC2626] focus:ring-[#DC2626]/15'
                      : 'border-[#E2E8F0] hover:border-[#CBD5E1]'
                  )}
                  {...register('organizationName')}
                />
              </div>
              {errors.organizationName && (
                <p className="text-[11px] text-[#DC2626]">{errors.organizationName.message}</p>
              )}
            </div>
          )}
        </div>

        {/* Live compact workspace slug preview */}
        {workspaceSlug && !errors.organizationName && (
          <div className="flex items-center gap-1.5 text-[11px] text-[#6B7280] -mt-1">
            <span className="h-1.5 w-1.5 rounded-full bg-[#10B981]" />
            <span>Workspace ID:</span>
            <span className="font-mono font-medium text-[#111827]">{workspaceSlug}</span>
          </div>
        )}

        {/* Row 2: Work Email */}
        <div className="space-y-1">
          <label htmlFor="reg-email" className="block text-xs font-semibold text-[#374151]">
            Work Email
          </label>
          <div className="relative">
            <Mail className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#9CA3AF]" />
            <input
              id="reg-email"
              type="email"
              autoComplete="email"
              placeholder="alex@acmelabs.com"
              readOnly={Boolean(invite.data)}
              aria-invalid={Boolean(errors.email)}
              className={cn(
                'block w-full h-10 rounded-xl border bg-[#F8FAFC] focus:bg-white pl-10 pr-3.5 text-sm text-[#0F172A] placeholder:text-[#94A3B8] transition-all focus:outline-none focus:ring-2 focus:ring-[#10B981]/20 focus:border-[#10B981]',
                errors.email
                  ? 'border-[#DC2626] focus:border-[#DC2626] focus:ring-[#DC2626]/15'
                  : 'border-[#E2E8F0] hover:border-[#CBD5E1]'
              )}
              {...register('email')}
            />
          </div>
          {errors.email && <p className="text-[11px] text-[#DC2626]">{errors.email.message}</p>}
        </div>

        {/* Row 3: Password + compact inline strength bar */}
        <div className="space-y-1">
          <div className="flex items-center justify-between">
            <label htmlFor="reg-password" className="block text-xs font-semibold text-[#374151]">
              Password
            </label>
            {passwordValue.length > 0 && (
              <span className="text-[11px] font-medium text-[#6B7280]">{strengthLabel}</span>
            )}
          </div>
          <div className="relative">
            <Lock className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#9CA3AF]" />
            <input
              id="reg-password"
              type={showPassword ? 'text' : 'password'}
              autoComplete="new-password"
              placeholder="At least 8 characters"
              aria-invalid={Boolean(errors.password)}
              className={cn(
                'block w-full h-10 rounded-xl border bg-[#F8FAFC] focus:bg-white pl-10 pr-10 text-sm text-[#0F172A] placeholder:text-[#94A3B8] transition-all focus:outline-none focus:ring-2 focus:ring-[#10B981]/20 focus:border-[#10B981]',
                errors.password
                  ? 'border-[#DC2626] focus:border-[#DC2626] focus:ring-[#DC2626]/15'
                  : 'border-[#E2E8F0] hover:border-[#CBD5E1]'
              )}
              {...register('password')}
            />
            <button
              type="button"
              onClick={() => setShowPassword((prev) => !prev)}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-[#9CA3AF] hover:text-[#374151] transition-colors"
            >
              {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
          {errors.password && (
            <p className="text-[11px] text-[#DC2626]">{errors.password.message}</p>
          )}
          {passwordValue.length > 0 && (
            <div className="flex items-center gap-1 pt-0.5">
              {[1, 2, 3, 4].map((bar) => (
                <div
                  key={bar}
                  className={cn(
                    'h-1 flex-1 rounded-full transition-colors',
                    passwordScore >= bar ? strengthColor : 'bg-[#E5E7EB]'
                  )}
                />
              ))}
            </div>
          )}
        </div>

        <Button
          type="submit"
          size="lg"
          loading={isSubmitting}
          className="w-full h-10 rounded-xl mt-1 bg-[#10B981] hover:bg-[#059669] text-white shadow-[0_8px_20px_-6px_rgba(16,185,129,0.45)]"
        >
          <span>{inviteToken ? 'Create account and join' : 'Start free'}</span>
          {!isSubmitting && <ArrowRight className="h-4 w-4" />}
        </Button>

        <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 pt-1 text-[11px] font-medium text-[#6B7280]">
          <span className="inline-flex items-center gap-1">
            <span className="h-1.5 w-1.5 rounded-full bg-[#10B981]" />
            14-day free trial
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-1.5 w-1.5 rounded-full bg-[#10B981]" />
            No card needed
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-1.5 w-1.5 rounded-full bg-[#10B981]" />
            Nothing sends without your approval
          </span>
        </div>
      </form>
    </AuthLayout>
  );
}
