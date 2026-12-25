const CHANNELS = [
  ['email', 'Email'],
  ['linkedin', 'LinkedIn'],
  ['whatsapp', 'WhatsApp'],
] as const;

export function ChannelPicker({
  value,
  onChange,
}: {
  value: string[];
  onChange: (value: string[]) => void;
}) {
  return (
    <fieldset>
      <legend className="text-xs font-medium text-[#374151]">Answers on</legend>
      <div className="mt-1 flex flex-wrap gap-x-5">
        {CHANNELS.map(([key, label]) => (
          <label key={key} className="flex min-h-9 cursor-pointer items-center gap-2 text-xs text-[#111827]">
            <input
              type="checkbox"
              checked={value.includes(key)}
              // An agent without any channel would answer on all of them
              disabled={value.length === 1 && value[0] === key}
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
