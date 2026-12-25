import { useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, Check, Copy, Laptop, Smartphone, Wifi } from 'lucide-react';
import { InstallSteps } from '../../components/InstallSteps';
import { Switch } from '../../components/bookings/fields';
import { Button } from '../../components/ui/Button';
import { Card, Skeleton } from '../../components/ui/Primitives';
import { api } from '../../lib/api';
import {
  canNotify,
  changeNotificationTypes,
  currentSubscription,
  isInstalled,
  isIphone,
  isOnline,
  turnOffNotifications,
  turnOnNotifications,
  type PushSettings,
} from '../../lib/phone-app';
import { useToastStore } from '../../store/toast';

const TYPES = [
  ['EMAIL', 'New customer emails', 'Not newsletters, promotions or spam.'],
  ['CALL', 'Calls', 'Calls that your AI receptionist answered.'],
  ['APPROVAL', 'Approvals', 'AI replies and workflow steps waiting for your OK.'],
  ['MEETING', 'Bookings', 'New, moved and cancelled meetings.'],
  ['TEAM', 'Team', 'Work assigned to you, and new team members.'],
  ['PROBLEM', 'Problems', 'Something stopped: a mailbox, auto-reply, a workflow or a payment.'],
  ['WORKFLOW_ALERT', 'Workflow alerts', 'From the “Notify team” step.'],
] as const;
const ALL_TYPES = TYPES.map(([id]) => id as string);

export function PhoneAppPage() {
  return (
    <div className="space-y-6 max-w-5xl">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div className="h-12 w-12 rounded-2xl bg-white border border-[#E5E7EB] shadow-sm flex items-center justify-center p-1.5 shrink-0">
            <img
              src="/icons/icon-green-192.png"
              alt="Neqtra AI App Icon"
              className="h-9 w-9 object-contain"
            />
          </div>
          <div>
            <h1 className="text-xl font-display font-bold text-[#111827]">Phone &amp; Desktop App</h1>
            <p className="text-xs text-[#6B7280] mt-0.5">
              Install Neqtra AI on your home screen or dock with real-time push notifications.
            </p>
          </div>
        </div>
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        <InstallCard />
        <NotificationsCard />
      </div>
    </div>
  );
}

function InstallCard() {
  const isLocalhost = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
  const defaultOrigin = isLocalhost
    ? `${location.protocol}//192.168.1.5:${location.port || '5173'}`
    : location.origin;
  const [phoneUrl, setPhoneUrl] = useState(`${defaultOrigin}/get-app`);
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(phoneUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // clipboard unavailable on plain HTTP in some browsers
    }
  };

  return (
    <Card className="p-6 flex flex-col gap-6 rounded-2xl border-[#E5E7EB]">
      {!isInstalled() && (
        <section className="space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <div className="h-8 w-8 rounded-xl bg-emerald-50 border border-emerald-200/80 text-emerald-700 flex items-center justify-center">
                <Smartphone className="h-4 w-4" />
              </div>
              <div>
                <h2 className="text-sm font-semibold text-[#111827]">On your phone</h2>
                <p className="text-[11px] text-[#6B7280]">
                  {isOnline
                    ? 'Scan with your phone camera to install.'
                    : 'Scan on the same Wi-Fi network to open & install.'}
                </p>
              </div>
            </div>
            {!isOnline && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-[10px] font-semibold text-emerald-700">
                <Wifi className="h-3 w-3" /> Same Wi-Fi
              </span>
            )}
          </div>

          <div className="flex flex-col sm:flex-row items-center gap-4 p-4 rounded-2xl bg-[#F8FAFC] border border-[#E5E7EB]">
            <div className="p-3 rounded-xl bg-white border border-[#E5E7EB] shadow-2xs shrink-0">
              <QRCodeSVG
                value={phoneUrl || `${location.origin}/get-app`}
                size={148}
                marginSize={1}
                fgColor="#064E3B"
                title="Scan to open Neqtra AI on your phone"
              />
            </div>
            <div className="min-w-0 flex-1 space-y-2.5 w-full">
              <p className="text-xs font-medium text-[#111827]">
                Point your iPhone or Android camera at the QR code
              </p>
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={phoneUrl}
                  onChange={(e) => setPhoneUrl(e.target.value)}
                  aria-label="Phone app URL"
                  className="flex-1 min-w-0 h-8 px-2.5 rounded-lg border border-[#E5E7EB] bg-white text-[11px] font-mono text-[#374151] focus:outline-none focus:border-[#10B981]"
                />
                <Button size="sm" variant="secondary" onClick={handleCopy} className="h-8 px-2.5 shrink-0">
                  {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                </Button>
              </div>
              {isLocalhost && (
                <p className="text-[11px] text-[#6B7280] leading-relaxed">
                  Replace the IP above if your computer&apos;s local Wi-Fi IP changes.
                </p>
              )}
            </div>
          </div>
        </section>
      )}

      <section className="space-y-3 pt-4 border-t border-[#F1F5F9] first:pt-0 first:border-t-0">
        <div className="flex items-center gap-2">
          <div className="h-8 w-8 rounded-xl bg-slate-100 border border-slate-200/80 text-slate-700 flex items-center justify-center">
            <Laptop className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-[#111827]">On this device</h2>
            <p className="text-[11px] text-[#6B7280]">Add Neqtra AI to your Dock or desktop apps.</p>
          </div>
        </div>
        <div className="pl-1">
          <InstallSteps />
        </div>
      </section>
    </Card>
  );
}

function NotificationsCard() {
  const queryClient = useQueryClient();
  const pushToast = useToastStore((s) => s.push);
  const { data, error } = useQuery({
    queryKey: ['push-devices'],
    queryFn: async () => ({
      ...(await api.get<PushSettings>('/notifications/push')),
      endpoint: (await currentSubscription())?.endpoint,
    }),
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['push-devices'] });
  const onError = (err: Error) =>
    pushToast({ title: 'That didn’t work', description: err.message, variant: 'error' });

  const thisDevice = data?.devices.find((d) => d.endpoint === data.endpoint);
  const others = data?.devices.filter((d) => d !== thisDevice) ?? [];

  const toggle = useMutation({
    mutationFn: async (on: boolean) => {
      if (on) await turnOnNotifications(data!.publicKey, ALL_TYPES);
      else await turnOffNotifications();
    },
    onSuccess: refresh,
    onError,
  });
  const setTypes = useMutation({
    mutationFn: changeNotificationTypes,
    onSuccess: refresh,
    onError,
  });
  const test = useMutation({
    mutationFn: (id: string) => api.post(`/notifications/push/${id}/test`),
    onSuccess: () => pushToast({ title: 'Test notification sent', variant: 'success' }),
    onError,
    onSettled: refresh,
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`/notifications/push/${id}`),
    onSuccess: refresh,
    onError,
  });

  return (
    <Card className="p-6 space-y-5 rounded-2xl border-[#E5E7EB]">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <div className="h-8 w-8 rounded-xl bg-emerald-50 border border-emerald-200/80 text-emerald-700 flex items-center justify-center shrink-0 mt-0.5">
            <Bell className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-[#111827]">Notifications on this device</h2>
            <p className="text-xs text-[#6B7280] mt-0.5">
              {toggle.isPending && !thisDevice
                ? 'Turning on. The first time can take up to a minute.'
                : canNotify()
                  ? 'They arrive even when Neqtra is closed here.'
                  : isIphone && !isInstalled()
                    ? 'On an iPhone or iPad, add Neqtra to your home screen first, then turn this on there.'
                    : 'This browser can’t show notifications.'}
            </p>
          </div>
        </div>
        {canNotify() && data && (
          <Switch
            label="Notifications on this device"
            checked={Boolean(thisDevice)}
            disabled={toggle.isPending}
            onChange={(on) => toggle.mutate(on)}
          />
        )}
      </div>

      {error ? (
        <p className="text-xs text-[#B91C1C]">{error.message}</p>
      ) : !data ? (
        <Skeleton className="h-16 w-full rounded-xl" />
      ) : (
        thisDevice && (
          <>
            <fieldset className="space-y-2.5 pt-2 border-t border-[#F1F5F9]" disabled={setTypes.isPending}>
              <legend className="text-xs font-semibold text-[#374151] mb-2">Tell me about</legend>
              {TYPES.map(([id, label, hint]) => (
                <label
                  key={id}
                  className="flex items-start gap-2.5 p-2 rounded-xl hover:bg-[#F8FAFC] cursor-pointer text-sm text-[#111827] transition-colors"
                >
                  <input
                    type="checkbox"
                    className="mt-1 accent-[#059669]"
                    checked={thisDevice.types.includes(id)}
                    onChange={(e) =>
                      setTypes.mutate(
                        e.target.checked
                          ? [...thisDevice.types, id]
                          : thisDevice.types.filter((t) => t !== id)
                      )
                    }
                  />
                  <span>
                    <span className="font-medium text-xs">{label}</span>
                    <span className="block text-[11px] text-[#6B7280]">{hint}</span>
                  </span>
                </label>
              ))}
            </fieldset>
            <Button
              size="sm"
              variant="secondary"
              loading={test.isPending}
              onClick={() => test.mutate(thisDevice.id)}
            >
              Send a test notification
            </Button>
          </>
        )
      )}

      {others.length > 0 && (
        <section className="space-y-2.5 border-t border-[#F1F5F9] pt-4">
          <h3 className="text-xs font-semibold text-[#374151]">Your other devices</h3>
          <div className="space-y-2">
            {others.map((d) => (
              <div
                key={d.id}
                className="flex items-center justify-between gap-3 px-3 py-2 rounded-xl bg-[#F8FAFC] border border-[#E5E7EB] text-xs"
              >
                <span className="min-w-0 truncate font-medium text-[#111827]">{d.label}</span>
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-rose-600 hover:bg-rose-50 hover:text-rose-700 h-7 px-2.5"
                  aria-label={`Stop notifications on ${d.label}`}
                  disabled={remove.isPending}
                  onClick={() => remove.mutate(d.id)}
                >
                  Stop
                </Button>
              </div>
            ))}
          </div>
        </section>
      )}
    </Card>
  );
}
