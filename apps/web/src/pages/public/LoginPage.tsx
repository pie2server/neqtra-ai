import { useState } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import type { AuthUserDTO } from '@neqtra/types';
import { api, ApiClientError } from '../../lib/api';
import { useAuthStore } from '../../store/auth';
import { useToastStore } from '../../store/toast';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Card } from '../../components/ui/Primitives';

const loginSchema = z.object({
  email: z.string().email('Enter a valid email address'),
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
  const { user, accessToken, setSession } = useAuthStore();
  const pushToast = useToastStore((s) => s.push);
  const [serverError, setServerError] = useState<string | null>(null);
  const [params] = useSearchParams();
  const next = safeNextPath(params.get('next'));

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
      pushToast({ title: 'Welcome back', description: `Signed in as ${data.user.fullName}`, variant: 'success' });
      navigate(next ?? (data.user.isPlatformAdmin ? '/admin' : '/app'));
    } catch (err) {
      setServerError(err instanceof ApiClientError ? err.message : 'Unable to sign in');
    }
  };

  if (user && accessToken && next) return <Navigate to={next} replace />;

  return (
    <div className="min-h-[calc(100vh-4rem)] flex items-center justify-center bg-[#F8F9FB] px-4 py-12">
      <div className="w-full max-w-sm">
        <div className="text-center mb-6">
          <h1 className="text-2xl font-display font-bold text-[#111827]">Sign in to Neqtra AI</h1>
          <p className="text-xs text-[#6B7280] mt-1">Your AI Sales Team. Always On.</p>
        </div>

        <Card className="p-6">
          {user && accessToken && (
            <div className="mb-4 p-3 rounded-lg bg-[#ECFDF5] border border-[#A7F3D0] text-xs space-y-2">
              <p className="text-[#065F46] font-medium">
                Currently signed in as <strong>{user.email}</strong>
              </p>
              <div className="flex flex-wrap gap-2">
                {user.isPlatformAdmin && (
                  <Link
                    to="/admin"
                    className="px-3 py-1.5 rounded-md bg-[#111827] text-white font-semibold"
                  >
                    Open Admin Dashboard (/admin)
                  </Link>
                )}
                <Link
                  to="/app"
                  className="px-3 py-1.5 rounded-md border border-[#A7F3D0] bg-white text-[#065F46] font-semibold"
                >
                  Open User Dashboard (/app)
                </Link>
              </div>
            </div>
          )}
          <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
            {serverError && (
              <div className="p-3 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#B91C1C]">
                {serverError}
              </div>
            )}
            <Input
              label="Work Email"
              type="email"
              placeholder="alex@company.com"
              error={errors.email?.message}
              {...register('email')}
            />
            <Input
              label="Password"
              type="password"
              placeholder="••••••••"
              error={errors.password?.message}
              {...register('password')}
            />
            <div className="-mt-2 text-right">
              <Link to="/forgot-password" className="text-xs text-[#6B7280] hover:text-[#111827] hover:underline">
                Forgot password?
              </Link>
            </div>
            <Button type="submit" loading={isSubmitting} className="w-full">
              Sign In
            </Button>
          </form>
        </Card>

        <p className="text-xs text-center text-[#6B7280] mt-5">
          New to Neqtra AI?{' '}
          <Link to="/register" className="text-[#111827] font-semibold hover:underline">
            Create an organization
          </Link>
        </p>
      </div>
    </div>
  );
}
