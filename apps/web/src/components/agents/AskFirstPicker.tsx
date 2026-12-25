/** Complaints and unclear replies always wait; refusals and opt-outs get no reply. So neither is a choice. */
const TYPES = [
  ['INTERESTED', 'Interested'],
  ['MEETING_REQUEST', 'Wants a meeting'],
  ['REQUESTING_PRICING', 'Asks for prices'],
  ['REQUESTING_INFO', 'Asks for information'],
  ['TECHNICAL_QUESTION', 'Technical question'],
  ['FOLLOW_UP_LATER', 'Not now, maybe later'],
  ['EXISTING_CUSTOMER', 'Existing customer'],
  ['PARTNERSHIP_INQUIRY', 'Partnership'],
] as const;

export function AskFirstPicker({
  value,
  onChange,
}: {
  value: string[];
  onChange: (value: string[]) => void;
}) {
  return (
    <fieldset>
      <legend className="text-xs font-medium text-[var(--cb-text,#14202a)]">Ask me first for</legend>
      <p className="mt-0.5 text-[11px] text-[var(--cb-muted,#4c5a65)]">
        Everything else is sent automatically. Complaints and unclear replies always wait for you.
      </p>
      <div className="mt-2 grid grid-cols-1 gap-x-4 sm:grid-cols-2">
        {TYPES.map(([key, label]) => (
          <label key={key} className="flex min-h-9 cursor-pointer items-center gap-2 text-xs text-[var(--cb-text,#14202a)]">
            <input
              type="checkbox"
              checked={value.includes(key)}
              onChange={(e) => onChange(e.target.checked ? [...value, key] : value.filter((v) => v !== key))}
              className="h-4 w-4 accent-[var(--cb-primary,#2a6f9a)]"
            />
            {label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
