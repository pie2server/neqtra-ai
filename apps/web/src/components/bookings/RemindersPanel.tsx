import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { BookingSettings } from '../../lib/bookings';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';
import { Card } from '../ui/Primitives';
import { Labelled, saveSettings, Switch, useSaveBookings } from './fields';

const TIMES: Array<[number, string]> = [
  [2880, '2 days before'],
  [1440, '1 day before'],
  [180, '3 hours before'],
  [60, '1 hour before'],
  [15, '15 minutes before'],
];
const EXAMPLE: Record<string, string> = {
  name: 'Priya',
  meeting: 'Intro call',
  time: 'Tuesday 5 January at 10:00 (Asia/Kolkata)',
  link: 'https://meet.google.com/…',
  host: 'Raj Kumar, Sales manager',
};
const preview = (text: string) => text.replace(/\{(\w+)\}/g, (all, key) => EXAMPLE[key] ?? all);

export function RemindersPanel({ settings }: { settings: BookingSettings }) {
  const [draft, setDraft] = useState<Partial<BookingSettings>>({});
  const form = { ...settings, ...draft };
  const set = (change: Partial<BookingSettings>) => setDraft((d) => ({ ...d, ...change }));
  const save = useSaveBookings(saveSettings);
  const toggle = useSaveBookings(
    (remindersOn: boolean) => saveSettings({ remindersOn }),
    settings.remindersOn ? 'Reminders are off' : 'Reminders are on'
  );

  const toggleDetails = useSaveBookings(
    (sendDetails: boolean) => saveSettings({ sendDetails }),
    settings.sendDetails ? 'Switched off' : 'Switched on'
  );

  return (
    <div className="space-y-5">
      <Card className="p-5 flex items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-ink">Email the meeting link</h2>
          <p className="text-xs text-ink3 mt-0.5">
            {settings.mailbox
              ? `As soon as a meeting is booked, the customer gets the video link and the name, email and phone of the person it is assigned to, from ${settings.mailbox}.`
              : 'Needs a connected Gmail or Outlook mailbox. Until then customers only get the invitation from Google.'}{' '}
            <Link to="/app/settings" className="font-medium text-blue-600 hover:underline">
              Edit your own details
            </Link>
          </p>
        </div>
        {settings.mailbox && (
          <Switch
            label="Email the meeting link"
            checked={settings.sendDetails}
            disabled={toggleDetails.isPending}
            onChange={(on) => toggleDetails.mutate(on)}
          />
        )}
      </Card>
      <Card className="p-5 space-y-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-ink">Email reminders to guests</h2>
            <p className="text-xs text-ink3 mt-0.5">
              {settings.mailbox
                ? `Sent from ${settings.mailbox} while Neqtra is running.`
                : 'Needs a connected Gmail or Outlook mailbox.'}
            </p>
          </div>
          {settings.mailbox ? (
            <Switch
              label="Email reminders to guests"
              checked={settings.remindersOn}
              disabled={toggle.isPending}
              onChange={(on) => toggle.mutate(on)}
            />
          ) : (
            <Link
              to="/app/integrations"
              className="text-xs font-semibold text-blue-600 hover:underline"
            >
              Connect
            </Link>
          )}
        </div>
        <form
          className="grid grid-cols-1 lg:grid-cols-2 gap-5"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate(draft, { onSuccess: () => setDraft({}) });
          }}
        >
          <div className="space-y-4 min-w-0">
            <fieldset className="space-y-2">
              <legend className="text-xs font-medium text-ink2 mb-1.5">When</legend>
              {TIMES.map(([minutes, label]) => {
                const checked = form.reminderMinutes.includes(minutes);
                return (
                  <label key={minutes} className="flex items-center gap-2 text-xs text-ink">
                    <input
                      type="checkbox"
                      checked={checked}
                      // At least one, at most four
                      disabled={form.reminderMinutes.length === (checked ? 1 : 4)}
                      onChange={() =>
                        set({
                          reminderMinutes: checked
                            ? form.reminderMinutes.filter((m) => m !== minutes)
                            : [...form.reminderMinutes, minutes],
                        })
                      }
                    />
                    {label}
                  </label>
                );
              })}
            </fieldset>
            <Input
              label="Subject"
              required
              maxLength={150}
              value={form.reminderSubject}
              onChange={(e) => set({ reminderSubject: e.target.value })}
            />
            <Labelled label="Message">
              <textarea
                rows={9}
                required
                maxLength={2000}
                value={form.reminderText}
                onChange={(e) => set({ reminderText: e.target.value })}
                className="block w-full rounded-lg border border-line p-3 text-sm font-normal text-ink"
              />
            </Labelled>
            <p className="text-xs text-ink3">
              {'{name}, {meeting}, {time}, {link} and {host} are filled in for each guest.'}
            </p>
            <Button type="submit" disabled={!Object.keys(draft).length} loading={save.isPending}>
              Save changes
            </Button>
          </div>
          <div className="space-y-1.5 min-w-0">
            <p className="text-xs font-medium text-ink2">Example</p>
            <div className="rounded-lg border border-line bg-well p-4 space-y-3 break-words">
              <p className="text-sm font-semibold text-ink">
                {preview(form.reminderSubject)}
              </p>
              <p className="text-sm text-ink2 whitespace-pre-wrap">
                {preview(form.reminderText)}
              </p>
            </div>
          </div>
        </form>
      </Card>
    </div>
  );
}
