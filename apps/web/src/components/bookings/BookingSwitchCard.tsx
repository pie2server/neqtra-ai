import { Link } from 'react-router-dom';
import type { BookingSettings } from '../../lib/bookings';
import { Card } from '../ui/Primitives';
import { CopyLink } from './CopyLink';
import { saveSettings, Switch, useSaveBookings } from './fields';

export function BookingSwitchCard({ settings }: { settings: BookingSettings }) {
  const toggle = useSaveBookings(
    (enabled: boolean) => saveSettings({ enabled }),
    settings.enabled ? 'Bookings are off' : 'Bookings are on'
  );
  return (
    <Card className="p-5 space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-[#111827]">Let customers book</h2>
          <p className="text-xs text-[#6B7280] mt-0.5">
            {settings.calendar
              ? `Free times come from ${settings.calendar}.`
              : 'Needs Google Calendar, so guests only see times when you are free.'}
          </p>
        </div>
        {settings.calendar ? (
          <Switch
            label="Let customers book"
            checked={settings.enabled}
            disabled={toggle.isPending}
            onChange={(enabled) => toggle.mutate(enabled)}
          />
        ) : (
          <Link
            to="/app/integrations"
            className="text-xs font-semibold text-[#2563EB] hover:underline shrink-0"
          >
            Connect
          </Link>
        )}
      </div>
      {settings.enabled && settings.calendar && (
        <div>
          <div className="flex items-center gap-2">
            <code className="text-xs text-[#111827] truncate">{settings.url}</code>
            <CopyLink url={settings.url} label="booking page" />
          </div>
          {!settings.urlIsPublic && (
            <p className="text-xs text-[#B45309]">
              This link only opens on this computer until Neqtra is put online. Your agent won’t
              send it.
            </p>
          )}
        </div>
      )}
    </Card>
  );
}
