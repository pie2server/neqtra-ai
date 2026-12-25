import { useState } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { AlertCircle, ArrowRight, Eye, EyeOff } from 'lucide-react';
import type { AuthUserDTO } from '@neqtra/types';
import { api, ApiClientError } from '../../lib/api';
import { useAuthStore } from '../../store/auth';
import { useToastStore } from '../../store/toast';
import { Button } from '../../components/ui/Button';

const loginSchema = z.object({
  email: z
    .string()
    .trim()
    .refine(
      (v) => v.toLowerCase() === 'admin' || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v),
      'Enter a valid email address or user ID'
    ),
  password: z.string().min(1, 'Password is required'),
});

type LoginForm = z.infer<typeof loginSchema>;

interface Session {
  user: AuthUserDTO;
  accessToken: string;
  refreshToken: string;
}

/** Only same-origin app paths: "/x" but never "//host" or "/\\host", which browsers treat as other origins. */
export function safeNextPath(next: string | null): string | null {
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\')) return null;
  return next;
}

/** `active` is false while the sign-up form is shown on the same card. */
export function LoginForm({ active }: { active: boolean }) {
  const navigate = useNavigate();
  /** The page someone wanted to open before signing in. */
  const { user, accessToken, setSession } = useAuthStore();
  const pushToast = useToastStore((s) => s.push);
  const [serverError, setServerError] = useState<string | null>(null);
  const [params] = useSearchParams();
  const next = safeNextPath(params.get('next'));
  const [showPassword, setShowPassword] = useState(false);
  /** Proof that the password was right, while the code is asked for. */
  const [challenge, setChallenge] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [checking, setChecking] = useState(false);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<LoginForm>({ resolver: zodResolver(loginSchema) });

  const enter = (data: Session) => {
    setSession(data);
    pushToast({
      title: 'Welcome back',
      description: `Signed in as ${data.user.fullName}`,
      variant: 'success',
    });
    navigate(next ?? (data.user.isPlatformAdmin ? '/admin' : '/app'));
  };

  const onSubmit = async (values: LoginForm) => {
    setServerError(null);
    try {
      const data = await api.post<Session | { twoFactorRequired: true; token: string }>('/auth/login', values);
      if ('twoFactorRequired' in data) setChallenge(data.token);
      else enter(data);
    } catch (err) {
      setServerError(err instanceof ApiClientError ? err.message : 'Unable to sign in');
    }
  };

  const onCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setServerError(null);
    setChecking(true);
    try {
      enter(await api.post<Session>('/auth/login/two-factor', { token: challenge, code }));
    } catch (err) {
      setServerError(err instanceof ApiClientError ? err.message : 'Unable to sign in');
      setCode('');
      // Too late for this sign-in: back to the password
      if (err instanceof ApiClientError && err.status === 401) setChallenge(null);
    } finally {
      setChecking(false);
    }
  };

  if (active && user && accessToken && next) return <Navigate to={next} replace />;

  if (challenge) {
    return (
      <>
        <h2 tabIndex={-1}>Enter your code.</h2>
        <p className="la-sub">Open your authenticator app, or use a recovery code.</p>
        <form onSubmit={onCode} noValidate>
          {serverError && (
            <div role="alert" className="la-alert">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{serverError}</span>
            </div>
          )}
          <div className="la-field">
            <label htmlFor="login-code">Code</label>
            <div className="la-control">
              <input
                id="login-code"
                type="text"
                autoFocus
                autoComplete="one-time-code"
                autoCapitalize="none"
                spellCheck={false}
                maxLength={40}
                placeholder="123456"
                value={code}
                onChange={(e) => setCode(e.target.value)}
              />
            </div>
          </div>
          <Button type="submit" size="lg" loading={checking} disabled={code.trim().length < 6} className="la-submit">
            <span>Sign in</span>
            {!checking && <ArrowRight className="h-5 w-5" />}
          </Button>
        </form>
        <p className="la-switch">
          <button
            type="button"
            className="font-semibold underline"
            onClick={() => {
              setChallenge(null);
              setCode('');
              setServerError(null);
            }}
          >
            Use another account
          </button>
        </p>
      </>
    );
  }

  return (
    <>
      <h2 tabIndex={-1}>Welcome back.</h2>
      <p className="la-sub">Sign in to your workspace.</p>
      <form onSubmit={handleSubmit(onSubmit)} noValidate>
        {serverError && (
          <div role="alert" className="la-alert">
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{serverError}</span>
          </div>
        )}

        <div className="la-field">
          <label htmlFor="login-email">Email address</label>
          <div className="la-control">
            <input
              id="login-email"
              type="text"
              inputMode="email"
              autoCapitalize="none"
              autoComplete="username"
              placeholder="hello@example.com"
              aria-invalid={Boolean(errors.email)}
              aria-describedby={errors.email ? 'login-email-error' : undefined}
              {...register('email')}
            />
          </div>
          {errors.email && <p id="login-email-error" className="la-error">{errors.email.message}</p>}
        </div>

        <div className="la-field">
          <label htmlFor="login-password">Password</label>
          <div className="la-control">
            <input
              id="login-password"
              type={showPassword ? 'text' : 'password'}
              className="la-has-eye"
              autoComplete="current-password"
              placeholder="••••••••••"
              aria-invalid={Boolean(errors.password)}
              aria-describedby={errors.password ? 'login-password-error' : undefined}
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
          {errors.password && <p id="login-password-error" className="la-error">{errors.password.message}</p>}
        </div>
        <div className="la-links">
          <Link to="/forgot-password">Forgot password?</Link>
          <Link to="/contact">Need help?</Link>
        </div>

        <Button type="submit" size="lg" loading={isSubmitting} className="la-submit">
          <span>Sign in</span>
          {!isSubmitting && <ArrowRight className="h-5 w-5" />}
        </Button>
      </form>
      <p className="la-switch">
        New to Neqtra?
        <br />
        <Link to="/register">Create an account</Link>
      </p>
    </>
  );
}
