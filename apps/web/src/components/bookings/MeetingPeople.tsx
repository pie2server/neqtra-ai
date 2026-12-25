import { useState } from 'react';
import { Mail, UserRound } from 'lucide-react';
import { api } from '../../lib/api';
import type { Meeting } from '../../lib/bookings';
import { Button } from '../ui/Button';
import { useSaveBookings } from './fields';
import { HostSelect } from './HostSelect';

/** Who takes an upcoming meeting, and whether the customer has the link. */
export function MeetingPeople({ meeting }: { meeting: Meeting }) {
  const [choosing, setChoosing] = useState(false);
  const [hostId, setHostId] = useState(meeting.host?.id ?? null);
  const assign = useSaveBookings(
    () => api.post(`/meetings/${meeting.id}/assign`, { hostId }),
    'Meeting assigned'
  );
  const send = useSaveBookings(
    () => api.post(`/meetings/${meeting.id}/send-details`),
    `Link sent to ${meeting.guestEmail}`
  );

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#4B5563]">
        <span className="inline-flex items-center gap-1.5 min-w-0 break-words">
          <UserRound className="h-3.5 w-3.5 shrink-0" />
          {meeting.host ? `Assigned to ${meeting.host.fullName}` : 'Not assigned'}
        </span>
        <button
          type="button"
          aria-expanded={choosing}
          onClick={() => setChoosing(!choosing)}
          className="font-medium text-[#2563EB] hover:underline"
        >
          {meeting.host ? 'Change person' : 'Assign'}
        </button>
        {meeting.guestEmail && meeting.meetingUrl && (
          <>
            <span className="inline-flex items-center gap-1.5">
              <Mail className="h-3.5 w-3.5 shrink-0" />
              {meeting.detailsSentAt ? 'Link emailed' : 'Link not emailed yet'}
            </span>
            <button
              type="button"
              disabled={send.isPending}
              onClick={() => send.mutate(undefined)}
              className="font-medium text-[#2563EB] hover:underline disabled:opacity-50"
            >
              {meeting.detailsSentAt ? 'Send again' : 'Send link'}
            </button>
          </>
        )}
      </div>
      {choosing && (
        <div className="flex flex-wrap items-end gap-2">
          <div className="w-full sm:w-72">
            <HostSelect value={hostId} onChange={setHostId} />
          </div>
          <Button
            size="sm"
            disabled={!hostId || hostId === meeting.host?.id}
            loading={assign.isPending}
            onClick={() => assign.mutate(undefined, { onSuccess: () => setChoosing(false) })}
          >
            {meeting.guestEmail ? 'Save and tell customer' : 'Save'}
          </Button>
        </div>
      )}
    </div>
  );
}
