import type { ReactNode } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ToggleSwitchGlass } from '../ui/toggle-switch-glass';
import { api } from '../../lib/api';
import type { BookingSettings, DayHours, WorkingHours } from '../../lib/bookings';
import { useToastStore } from '../../store/toast';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONDAY_FIRST = [1, 2, 3, 4, 5, 6, 0];
export const field =
  'h-9 rounded-lg border border-[#E5E7EB] bg-white px-2 text-sm font-normal text-[#111827]';
export const NINE_TO_FIVE = { start: '09:00', end: '17:00' };

export const hoursInvalid = (hours: DayHours) => Boolean(hours && hours.end <= hours.start);

/** Saves booking settings or meeting types, then refreshes everything that depends on them. */
export function useSaveBookings<T>(save: (input: T) => Promise<unknown>, done = 'Saved') {
  const queryClient = useQueryClient();
  const pushToast = useToastStore((s) => s.push);
  return useMutation({
    mutationFn: save,
    onSuccess: async () => {
      queryClient.invalidateQueries({ queryKey: ['meetings'] });
      await queryClient.invalidateQueries({ queryKey: ['booking-settings'] });
      pushToast({ title: done, variant: 'success' });
    },
    onError: (err) => pushToast({ title: 'Not saved', description: err.message, variant: 'error' }),
  });
}

export const saveSettings = (change: Partial<BookingSettings>) =>
  api.patch<BookingSettings>('/meetings/settings', change);

export function Labelled({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block space-y-1.5 text-xs font-medium text-[#374151]">
      <span>{label}</span>
      {children}
    </label>
  );
}

export function Choice({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: number;
  options: Array<[number, string]>;
  onChange: (value: number) => void;
}) {
  return (
    <Labelled label={label}>
      <select
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className={`${field} w-full`}
      >
        {options.map(([v, text]) => (
          <option key={v} value={v}>
            {text}
          </option>
        ))}
      </select>
    </Labelled>
  );
}

export function Switch({
  label,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <ToggleSwitchGlass
      isActive={checked}
      onChange={onChange}
      disabled={disabled}
      ariaLabel={label}
      size="sm"
    />
  );
}

export function HoursInputs({
  label,
  hours,
  onChange,
}: {
  label: string;
  hours: NonNullable<DayHours>;
  onChange: (hours: NonNullable<DayHours>) => void;
}) {
  return (
    <>
      <input
        type="time"
        required
        aria-label={`${label} from`}
        value={hours.start}
        onChange={(e) => onChange({ ...hours, start: e.target.value })}
        className={`${field} min-w-0 flex-1`}
      />
      <span className="text-xs text-[#6B7280]">to</span>
      <input
        type="time"
        required
        aria-label={`${label} until`}
        value={hours.end}
        onChange={(e) => onChange({ ...hours, end: e.target.value })}
        className={`${field} min-w-0 flex-1`}
      />
    </>
  );
}

export function WeekHours({
  value,
  onChange,
}: {
  value: WorkingHours;
  onChange: (value: WorkingHours) => void;
}) {
  const setDay = (day: number, hours: DayHours) =>
    onChange(value.map((h, i) => (i === day ? hours : h)));
  return (
    <div className="space-y-2">
      {MONDAY_FIRST.map((day) => {
        const hours = value[day];
        return (
          <div key={day} className="flex flex-wrap sm:flex-nowrap items-center gap-2 min-h-9">
            <label className="flex items-center gap-2 w-full sm:w-28 text-xs text-[#111827]">
              <input
                type="checkbox"
                checked={Boolean(hours)}
                onChange={(e) => setDay(day, e.target.checked ? NINE_TO_FIVE : null)}
              />
              {DAYS[day]}
            </label>
            {hours ? (
              <HoursInputs label={DAYS[day]} hours={hours} onChange={(h) => setDay(day, h)} />
            ) : (
              <span className="text-xs text-[#9CA3AF]">Not available</span>
            )}
          </div>
        );
      })}
      {value.some(hoursInvalid) && (
        <p className="text-xs text-[#DC2626]">The end time must be after the start time.</p>
      )}
    </div>
  );
}
