import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { api, apiFieldError, ApiClientError } from '../../lib/api';
import { useAuthStore } from '../../store/auth';
import { useToastStore } from '../../store/toast';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';
import { Card } from '../ui/Primitives';

const schema = z
  .object({
    currentPassword: z.string().min(1, 'Enter your current password'),
    newPassword: z.string().min(8, 'Password must be at least 8 characters').max(128, 'Password is too long'),
    confirm: z.string(),
  })
  .refine((v) => v.newPassword === v.confirm, { path: ['confirm'], message: 'The passwords do not match' });
type Form = z.infer<typeof schema>;

/** D8: change password. Other devices are signed out; this one gets fresh tokens. */
export function ChangePasswordCard() {
  const setTokens = useAuthStore((s) => s.setTokens);
  const pushToast = useToastStore((s) => s.push);
  const [serverError, setServerError] = useState<string | null>(null);
  const { register, handleSubmit, reset, setError, formState: { errors, isSubmitting } } = useForm<Form>({
    resolver: zodResolver(schema),
  });

  const onSubmit = async ({ currentPassword, newPassword }: Form) => {
    setServerError(null);
    try {
      const data = await api.post<{ accessToken: string; refreshToken: string }>('/auth/password/change', {
        currentPassword,
        newPassword,
      });
      setTokens(data.accessToken, data.refreshToken);
      reset();
      pushToast({ title: 'Password changed', description: 'Other devices have been signed out.', variant: 'success' });
    } catch (err) {
      if (err instanceof ApiClientError && err.code === 'CURRENT_PASSWORD_INCORRECT') {
        setError('currentPassword', { message: err.message }, { shouldFocus: true });
        return;
      }
      const fieldError = apiFieldError(err, 'newPassword');
      if (fieldError) setError('newPassword', { message: fieldError }, { shouldFocus: true });
      else setServerError(err instanceof ApiClientError ? err.message : 'Unable to change the password');
    }
  };

  return (
    <Card className="p-6 space-y-4">
      <div>
        <h2 className="text-sm font-semibold text-[#141414]">Password</h2>
        <p className="text-xs text-[#666666] mt-0.5">Changing it signs you out on your other devices.</p>
      </div>
      <form onSubmit={handleSubmit(onSubmit)} className="space-y-4 max-w-sm">
        {serverError && (
          <div role="alert" className="p-3 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#B91C1C]">
            {serverError}
          </div>
        )}
        <Input label="Current password" type="password" autoComplete="current-password" error={errors.currentPassword?.message} {...register('currentPassword')} />
        <Input label="New password" type="password" autoComplete="new-password" error={errors.newPassword?.message} {...register('newPassword')} />
        <Input label="Repeat new password" type="password" autoComplete="new-password" error={errors.confirm?.message} {...register('confirm')} />
        <Button type="submit" loading={isSubmitting}>
          Change password
        </Button>
      </form>
    </Card>
  );
}
