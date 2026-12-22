import { useState } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { AlertCircle, ArrowRight, Eye, EyeOff, Lock, Mail } from 'lucide-react';
import type { AuthUserDTO } from '@neqtra/types';
import { api, ApiClientError } from '../../lib/api';
import { useAuthStore } from '../../store/auth';
import { useToastStore } from '../../store/toast';
import { Button } from '../../components/ui/Button';
import { AuthLayout } from '../../components/auth/AuthLayout';
import { cn } from '../../lib/cn';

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

/** Only same-origin app paths: "/x" but never "//host" or "/\\host", which browsers treat as other origins. */
export function safeNextPath(next: string | null): string | null {
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\')) return null;
  return next;
}

export function LoginPage() {
  const navigate = useNavigate();
  /** The page someone wanted to open before signing in. */
  const { user, accessToken, setSession } = useAuthStore();
  const pushToast = useToastStore((s) => s.push);
  const [serverError, setServerError] = useState<string | null>(null);
  const [params] = useSearchParams();
  const next = safeNextPath(params.get('next'));
  const [showPassword, setShowPassword] = useState(false);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<LoginForm>({ resolver: zodResolver(loginSchema) });

  const onSubmit = async (values: LoginForm) => {
    setServerError(null);
    try {
      const data = await api.post<{
        user: AuthUserDTO;
        accessToken: string;
        refreshToken: string;
      }>('/auth/login', values);
      setSession(data);
      pushToast({
        title: 'Welcome back',
        description: `Signed in as ${data.user.fullName}`,
        variant: 'success',
      });
      navigate(next ?? (data.user.isPlatformAdmin ? '/admin' : '/app'));
    } catch (err) {
      setServerError(err instanceof ApiClientError ? err.message : 'Unable to sign in');
    }
  };

  if (user && accessToken && next) return <Navigate to={next} replace />;

  return (
    <AuthLayout
      mode="login"
      title="Welcome back"
      subtitle="Login to access your AI sales agents, inbox, and approvals."
      footer={
        <span>
          New to Neqtra AI?{' '}
          <Link to="/register" className="text-[#059669] font-semibold hover:text-[#047857] hover:underline">
            Start free
          </Link>
        </span>
      }
    >
      <form onSubmit={handleSubmit(onSubmit)} className="space-y-3.5" noValidate>
        {serverError && (
          <div
            role="alert"
            className="flex items-start gap-2 p-3 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#B91C1C]"
          >
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{serverError}</span>
          </div>
        )}

        {/* Work Email */}
        <div className="space-y-1">
          <label htmlFor="login-email" className="block text-xs font-semibold text-[#374151]">
            Work Email or User ID
          </label>
          <div className="relative">
            <Mail className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#9CA3AF]" />
            <input
              id="login-email"
              type="text"
              autoComplete="username"
              placeholder="alex@company.com or admin"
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

        {/* Password */}
        <div className="space-y-1">
          <div className="flex items-center justify-between">
            <label htmlFor="login-password" className="block text-xs font-semibold text-[#374151]">
              Password
            </label>
            <Link
              to="/contact"
              className="text-[11px] font-medium text-[#6B7280] hover:text-[#111827] transition-colors"
            >
              Need help?
            </Link>
          </div>
          <div className="relative">
            <Lock className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#9CA3AF]" />
            <input
              id="login-password"
              type={showPassword ? 'text' : 'password'}
              autoComplete="current-password"
              placeholder="Enter your password"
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
        </div>
        <div className="-mt-2 text-right">
          <Link to="/forgot-password" className="text-xs text-[#6B7280] hover:text-[#111827] hover:underline">
            Forgot password?
          </Link>
        </div>

        <Button
          type="submit"
          size="lg"
          loading={isSubmitting}
          className="w-full h-10 rounded-xl mt-1 bg-[#10B981] hover:bg-[#059669] text-white shadow-[0_8px_20px_-6px_rgba(16,185,129,0.45)]"
        >
          <span>Login</span>
          {!isSubmitting && <ArrowRight className="h-4 w-4" />}
        </Button>
      </form>
    </AuthLayout>
  );
}
