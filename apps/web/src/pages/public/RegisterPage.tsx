import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { AlertCircle, ArrowRight, Eye, EyeOff } from 'lucide-react';
import type { AuthUserDTO } from '@neqtra/types';
import { api, apiFieldError, ApiClientError } from '../../lib/api';
import { useAuthStore } from '../../store/auth';
import { useToastStore } from '../../store/toast';
import { Button } from '../../components/ui/Button';

const registerSchema = z.object({
  fullName: z.string().min(2, 'Full name is required'),
  // Not asked when joining from an invite; the server ignores it then.
  organizationName: z.string().optional(),
  email: z.string().email('Enter a valid work email'),
  password: z.string().min(8, 'Password must be at least 8 characters'),
});

type RegisterValues = z.infer<typeof registerSchema>;
const orgNameRequired = (v: RegisterValues) => (v.organizationName ?? '').trim().length >= 2;

function getPasswordStrength(password: string) {
  let score = 0;
  if (password.length >= 8) score += 1;
  if (password.length >= 12) score += 1;
  if (/[A-Z]/.test(password) && /[a-z]/.test(password)) score += 1;
  if (/[0-9]/.test(password) || /[^A-Za-z0-9]/.test(password)) score += 1;
  return score;
}

export function RegisterForm() {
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
  } = useForm<RegisterValues>({
    resolver: zodResolver(registerSchema),
    values: invite.data ? { fullName: '', email: invite.data.email, password: '', organizationName: '' } : undefined,
    resetOptions: { keepDirtyValues: true },
  });

  const passwordValue = watch('password') ?? '';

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

  const onSubmit = async (values: RegisterValues) => {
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
    <>
      <h2 tabIndex={-1}>Create account</h2>
      <p className="la-sub">
        {!inviteToken
          ? 'Let’s get you started.'
          : invite.isError
            ? 'This invitation link is invalid, expired or already used.'
            : invite.data
              ? `You're joining ${invite.data.organizationName}.`
              : 'Checking the invitation…'}
      </p>
      <form onSubmit={handleSubmit(onSubmit)} noValidate>
        {serverError && (
          <div role="alert" className="la-alert">
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{serverError}</span>
          </div>
        )}

        <div className={inviteToken ? undefined : 'la-row'}>
          <div className="la-field">
            <label htmlFor="reg-fullname">Full name</label>
            <div className="la-control">
              <input
                id="reg-fullname"
                type="text"
                autoComplete="name"
                placeholder="Alex Rivera"
                aria-invalid={Boolean(errors.fullName)}
                aria-describedby={errors.fullName ? 'reg-fullname-error' : undefined}
                {...register('fullName')}
              />
            </div>
            {errors.fullName && <p id="reg-fullname-error" className="la-error">{errors.fullName.message}</p>}
          </div>
          {!inviteToken && (
            <div className="la-field">
              <label htmlFor="reg-org">Organization</label>
              <div className="la-control">
                <input
                  id="reg-org"
                  type="text"
                  autoComplete="organization"
                  placeholder="Acme"
                  aria-invalid={Boolean(errors.organizationName)}
                  aria-describedby={errors.organizationName ? 'reg-org-error' : undefined}
                  {...register('organizationName')}
                />
              </div>
              {errors.organizationName && <p id="reg-org-error" className="la-error">{errors.organizationName.message}</p>}
            </div>
          )}
        </div>

        <div className="la-field">
          <label htmlFor="reg-email">Email address</label>
          <div className="la-control">
            <input
              id="reg-email"
              type="email"
              autoComplete="email"
              placeholder="hello@example.com"
              readOnly={Boolean(invite.data)}
              aria-invalid={Boolean(errors.email)}
              aria-describedby={errors.email ? 'reg-email-error' : undefined}
              {...register('email')}
            />
          </div>
          {errors.email && <p id="reg-email-error" className="la-error">{errors.email.message}</p>}
        </div>

        <div className="la-field">
          <label htmlFor="reg-password">Password</label>
          <div className="la-control">
            <input
              id="reg-password"
              type={showPassword ? 'text' : 'password'}
              className="la-has-eye"
              autoComplete="new-password"
              placeholder="••••••••••"
              aria-invalid={Boolean(errors.password)}
              aria-describedby="reg-password-note"
              {...register('password')}
            />
            <button
              type="button"
              className="la-eye"
              onClick={() => setShowPassword((prev) => !prev)}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
            >
              {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
          <p id="reg-password-note" className={errors.password ? 'la-error' : 'la-hint'}>
            {errors.password?.message ?? `8 characters minimum${strengthLabel && ` · ${strengthLabel}`}`}
          </p>
        </div>

        <Button type="submit" size="lg" loading={isSubmitting} className="la-submit">
          <span>{inviteToken ? 'Create account and join' : 'Create account'}</span>
          {!isSubmitting && <ArrowRight className="h-5 w-5" />}
        </Button>
      </form>
      <p className="la-switch">
        Already a member?
        <br />
        <Link to="/login">Sign in</Link>
      </p>
    </>
  );
}
