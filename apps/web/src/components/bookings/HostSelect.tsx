import { useTeam } from '../../hooks/useTeam';
import { field, Labelled } from './fields';

/** Chooses the team member who takes a meeting. */
export function HostSelect({
  label = 'Assigned to',
  value,
  automatic,
  onChange,
}: {
  label?: string;
  value: string | null;
  /** The text for "nobody in particular"; left out when a person is needed. */
  automatic?: string;
  onChange: (id: string | null) => void;
}) {
  const team = useTeam();
  return (
    <Labelled label={label}>
      <select
        value={value ?? ''}
        onChange={(e) => onChange(e.target.value || null)}
        className={`${field} w-full`}
      >
        {automatic && <option value="">{automatic}</option>}
        {!automatic && !value && <option value="">Choose a person</option>}
        {team.map((m) => (
          <option key={m.id} value={m.id}>
            {m.fullName} ({m.email})
          </option>
        ))}
      </select>
    </Labelled>
  );
}
