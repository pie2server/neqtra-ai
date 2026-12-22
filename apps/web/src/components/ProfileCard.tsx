import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { UserRound } from 'lucide-react';
import type { AuthUserDTO } from '@neqtra/types';
import { api } from '../lib/api';
import { useAuthStore } from '../store/auth';
import { useToastStore } from '../store/toast';
import { Button } from './ui/Button';
import { Input } from './ui/Input';
import { Card } from './ui/Primitives';

/** What customers see about the person who takes their meeting. */
export function ProfileCard() {
  const { user, setUser } = useAuthStore();
  const pushToast = useToastStore((s) => s.push);
  const [form, setForm] = useState({
    fullName: user?.fullName ?? '',
    jobTitle: user?.jobTitle ?? '',
    phone: user?.phone ?? '',
  });
  const save = useMutation({
    mutationFn: () =>
      api.patch<{ user: AuthUserDTO }>('/auth/me', {
        fullName: form.fullName,
        jobTitle: form.jobTitle.trim() || null,
        phone: form.phone.trim() || null,
      }),
    onSuccess: (res) => {
      setUser(res.user);
      pushToast({ title: 'Your details are saved', variant: 'success' });
    },
    onError: (err) => pushToast({ title: 'Not saved', description: err.message, variant: 'error' }),
  });
  const set = (change: Partial<typeof form>) => setForm((f) => ({ ...f, ...change }));

  return (
    <Card className="p-6 space-y-4">
      <div>
        <div className="flex items-center gap-2">
          <UserRound className="h-4 w-4 text-[#4B5563]" />
          <h2 className="text-sm font-semibold text-[#111827]">Your details</h2>
        </div>
        <p className="text-xs text-[#6B7280] mt-1">
          Customers see these, and {user?.email}, when a meeting is assigned to you.
        </p>
      </div>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <Input
            label="Your name"
            required
            minLength={2}
            maxLength={100}
            value={form.fullName}
            onChange={(e) => set({ fullName: e.target.value })}
          />
          <Input
            label="Job title"
            placeholder="Optional"
            maxLength={80}
            value={form.jobTitle}
            onChange={(e) => set({ jobTitle: e.target.value })}
          />
          <Input
            label="Phone"
            type="tel"
            placeholder="Optional"
            maxLength={25}
            value={form.phone}
            onChange={(e) => set({ phone: e.target.value })}
          />
        </div>
        <Button type="submit" loading={save.isPending}>
          Save my details
        </Button>
      </form>
    </Card>
  );
}
