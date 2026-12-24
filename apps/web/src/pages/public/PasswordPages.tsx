import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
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

function AuthFrame({ title, subtitle, children }: { title: string; subtitle: string; children: React.ReactNode }) {
  return (
    <div className="min-h-[calc(100vh-4rem)] flex items-center justify-center bg-[#F8F9FB] px-4 py-12">
      <div className="w-full max-w-sm">
        <div className="text-center mb-6">
          <h1 className="text-2xl font-display font-bold text-[#111827]">{title}</h1>
          <p className="text-xs text-[#6B7280] mt-1">{subtitle}</p>
        </div>
        <Card className="p-6">{children}</Card>
        <p className="text-xs text-center text-[#6B7280] mt-5">
          <Link to="/login" className="text-[#111827] font-semibold hover:underline">
            Back to sign in
          </Link>
        </p>
      </div>
    </div>
  );
}

function FormError({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <div role="alert" className="p-3 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#B91C1C]">
      {message}
    </div>
  );
}

const forgotSchema = z.object({ email: z.string().email('Enter a valid email address') });

export function ForgotPasswordPage() {
  const [sent, setSent] = useState<string | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);
  const { register, handleSubmit, formState: { errors, isSubmitting } } = useForm<z.infer<typeof forgotSchema>>({
    resolver: zodResolver(forgotSchema),
  });

  const onSubmit = async (values: z.infer<typeof forgotSchema>) => {
    setServerError(null);
    try {
      const data = await api.post<{ message: string }>('/auth/password/forgot', values);
      setSent(data.message);
    } catch (err) {
      setServerError(err instanceof ApiClientError ? err.message : 'Unable to send the reset link');
    }
  };

  return (
    <AuthFrame title="Reset your password" subtitle="We'll email you a link to choose a new one">
      {sent ? (
        <p role="status" className="text-sm text-[#374151]">
          {sent} The link works for 30 minutes.
        </p>
      ) : (
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
          <FormError message={serverError} />
          <Input label="Work Email" type="email" autoComplete="email" error={errors.email?.message} {...register('email')} />
          <Button type="submit" loading={isSubmitting} className="w-full">
            Send reset link
          </Button>
        </form>
      )}
    </AuthFrame>
  );
}

const resetSchema = z
  .object({
    password: z.string().min(8, 'Password must be at least 8 characters').max(128, 'Password is too long'),
    confirm: z.string(),
  })
  .refine((v) => v.password === v.confirm, { path: ['confirm'], message: 'The passwords do not match' });

export function ResetPasswordPage() {
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const navigate = useNavigate();
  const pushToast = useToastStore((s) => s.push);
  const [serverError, setServerError] = useState<string | null>(null);
  const { register, handleSubmit, setError, formState: { errors, isSubmitting } } = useForm<z.infer<typeof resetSchema>>({
    resolver: zodResolver(resetSchema),
  });

  const onSubmit = async (values: z.infer<typeof resetSchema>) => {
    setServerError(null);
    try {
      await api.post('/auth/password/reset', { token, password: values.password });
      pushToast({ title: 'Password changed', description: 'Sign in with your new password.', variant: 'success' });
      navigate('/login');
    } catch (err) {
      const fieldError = apiFieldError(err, 'password');
      if (fieldError) setError('password', { message: fieldError }, { shouldFocus: true });
      else setServerError(err instanceof ApiClientError ? err.message : 'Unable to reset the password');
    }
  };

  if (!token) {
    return (
      <AuthFrame title="Reset your password" subtitle="This link is incomplete">
        <p className="text-sm text-[#374151]">
          Open the link from your email again, or{' '}
          <Link to="/forgot-password" className="font-semibold underline">
            request a new one
          </Link>
          .
        </p>
      </AuthFrame>
    );
  }

  return (
    <AuthFrame title="Choose a new password" subtitle="This signs you out on every device">
      <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
        <FormError message={serverError} />
        <Input label="New password" type="password" autoComplete="new-password" error={errors.password?.message} {...register('password')} />
        <Input label="Repeat new password" type="password" autoComplete="new-password" error={errors.confirm?.message} {...register('confirm')} />
        <Button type="submit" loading={isSubmitting} className="w-full">
          Set new password
        </Button>
      </form>
    </AuthFrame>
  );
}

/** Opened from the "confirm your email" message, signed in or not. */
export function VerifyEmailPage() {
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const [state, setState] = useState('checking');

  useEffect(() => {
    api
      .post('/auth/email/verify', { token })
      .then(async () => {
        setState('done');
        // Takes the reminder away if this browser is signed in
        const { accessToken, impersonation, setUser } = useAuthStore.getState();
        if (accessToken && !impersonation) setUser((await api.get<{ user: AuthUserDTO }>('/auth/me')).user);
      })
      .catch((err) => setState((s) => (s === 'done' ? s : err instanceof ApiClientError ? err.message : 'Try again in a moment.')));
  }, [token]);

  return (
    <AuthFrame title="Confirm your email" subtitle={state === 'done' ? 'All set' : 'One moment'}>
      {state === 'checking' ? (
        <p role="status" className="text-sm text-[#374151]">Checking your link…</p>
      ) : state === 'done' ? (
        <p role="status" className="text-sm text-[#374151]">
          Your email address is confirmed.{' '}
          <Link to="/app" className="font-semibold underline">
            Open Neqtra
          </Link>
        </p>
      ) : (
        <FormError message={state} />
      )}
    </AuthFrame>
  );
}
