import { useState } from 'react';
import { Plus } from 'lucide-react';
import { api } from '../../lib/api';
import type { BookingSettings, MeetingType } from '../../lib/bookings';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';
import { Badge, Card } from '../ui/Primitives';
import { LENGTHS } from './BookMeetingDialog';
import { CopyLink } from './CopyLink';
import { HostSelect } from './HostSelect';
import { Choice, hoursInvalid, Switch, useSaveBookings, WeekHours } from './fields';

type Draft = Omit<MeetingType, 'id' | 'slug' | 'enabled'>;

const EMPTY: Draft = { name: '', description: null, durationMin: 30, workingHours: null, hostId: null };

function TypeForm({
  type,
  settings,
  onDone,
}: {
  type?: MeetingType;
  settings: BookingSettings;
  onDone: () => void;
}) {
  const [draft, setDraft] = useState<Draft>(type ?? EMPTY);
  const [deleting, setDeleting] = useState(false);
  const set = (change: Partial<Draft>) => setDraft((d) => ({ ...d, ...change }));
  const save = useSaveBookings(({ name, description, durationMin, workingHours, hostId }: Draft) => {
    const body = { name, description, durationMin, workingHours, hostId };
    return type
      ? api.patch(`/meetings/types/${type.id}`, body)
      : api.post('/meetings/types', body);
  });
  const remove = useSaveBookings(() => api.delete(`/meetings/types/${type!.id}`), 'Deleted');

  return (
    <form
      className="space-y-4 pt-4"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate(draft, { onSuccess: onDone });
      }}
    >
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Input
          label="Name"
          required
          autoFocus
          minLength={2}
          maxLength={80}
          placeholder="Product demo"
          value={draft.name}
          onChange={(e) => set({ name: e.target.value })}
        />
        <Choice
          label="Length"
          value={draft.durationMin}
          options={[...new Set([...LENGTHS, draft.durationMin])].map((m) => [m, `${m} minutes`])}
          onChange={(durationMin) => set({ durationMin })}
        />
      </div>
      <Input
        label="Short description"
        placeholder="Optional"
        maxLength={500}
        value={draft.description ?? ''}
        onChange={(e) => set({ description: e.target.value || null })}
      />
      <HostSelect
        value={draft.hostId}
        automatic="Whoever handles the customer"
        onChange={(hostId) => set({ hostId })}
      />
      <label className="flex items-center gap-2 text-xs text-[#111827]">
        <input
          type="checkbox"
          checked={Boolean(draft.workingHours)}
          onChange={(e) => set({ workingHours: e.target.checked ? settings.workingHours : null })}
        />
        Use different hours for this meeting type
      </label>
      {draft.workingHours && (
        <WeekHours value={draft.workingHours} onChange={(workingHours) => set({ workingHours })} />
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          type="submit"
          size="sm"
          loading={save.isPending}
          disabled={draft.workingHours?.some(hoursInvalid)}
        >
          {type ? 'Save changes' : 'Add meeting type'}
        </Button>
        <Button size="sm" variant="ghost" onClick={onDone} type="button">
          Close
        </Button>
        {type && settings.types.length > 1 && (
          <Button
            type="button"
            size="sm"
            variant={deleting ? 'danger' : 'ghost'}
            loading={remove.isPending}
            onClick={() => (deleting ? remove.mutate(undefined) : setDeleting(true))}
          >
            {deleting ? 'Delete it and its link' : 'Delete'}
          </Button>
        )}
      </div>
    </form>
  );
}

export function MeetingTypesPanel({ settings }: { settings: BookingSettings }) {
  const [openId, setOpenId] = useState<string | null>(null);
  const change = useSaveBookings(({ id, ...body }: { id: string; enabled?: boolean; first?: true }) =>
    api.patch(`/meetings/types/${id}`, body)
  );
  const offered = settings.types.find((t) => t.enabled);

  return (
    <Card className="divide-y divide-[#E5E7EB]">
      {settings.types.map((type) => (
        <div key={type.id} className="p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm font-semibold text-[#111827] break-words">
                {type.name}{' '}
                {type === offered && settings.types.length > 1 && (
                  <Badge variant="brand">Offered by your agent</Badge>
                )}
              </p>
              <p className="text-xs text-[#6B7280]">
                {type.durationMin} minutes
                {type.workingHours ? ', own hours' : ''}
                {type.enabled ? '' : ', switched off'}
              </p>
            </div>
            <div className="flex items-center gap-2">
              {type.enabled && settings.enabled && (
                <CopyLink url={`${settings.url}/${type.slug}`} label={type.name} />
              )}
              {type.enabled && type !== offered && (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={change.isPending}
                  onClick={() => change.mutate({ id: type.id, first: true })}
                >
                  Let agent offer this
                </Button>
              )}
              <Button
                size="sm"
                variant="secondary"
                aria-expanded={openId === type.id}
                onClick={() => setOpenId(openId === type.id ? null : type.id)}
              >
                Edit
              </Button>
              <Switch
                label={`Offer ${type.name}`}
                checked={type.enabled}
                disabled={change.isPending}
                onChange={(enabled) => change.mutate({ id: type.id, enabled })}
              />
            </div>
          </div>
          {openId === type.id && (
            <TypeForm type={type} settings={settings} onDone={() => setOpenId(null)} />
          )}
        </div>
      ))}
      <div className="p-5">
        {openId === 'new' ? (
          <TypeForm settings={settings} onDone={() => setOpenId(null)} />
        ) : (
          <Button size="sm" variant="secondary" onClick={() => setOpenId('new')}>
            <Plus className="h-3.5 w-3.5" /> New meeting type
          </Button>
        )}
      </div>
    </Card>
  );
}
