/**
 * Development outbound-send guard (A-16). Outside production, a message reaches a provider only for
 * organizations listed in OUTBOUND_SEND_ALLOWLIST (comma-separated organization UUIDs). Missing,
 * empty or malformed configuration denies every send. Production is never affected.
 *
 * Read at call time (not in the boot-time env schema) so a bad value denies sends instead of
 * stopping the API.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const OUTBOUND_DISABLED_CODE = 'OUTBOUND_DISABLED_IN_DEVELOPMENT';
export const OUTBOUND_DISABLED_MESSAGE =
  'Outbound sending is disabled outside production for this organization (not in OUTBOUND_SEND_ALLOWLIST). Nothing was sent.';

/** Returns null when the send may proceed, otherwise a short reason (safe to log: no mailbox data). */
export function outboundSendBlockReason(
  organizationId: string,
  e: Record<string, string | undefined> = process.env
): string | null {
  if (e.NODE_ENV === 'production') return null;
  const ids = (e.OUTBOUND_SEND_ALLOWLIST ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (ids.length === 0) return 'allowlist_missing';
  if (!ids.every((id) => UUID.test(id))) return 'allowlist_invalid';
  return ids.some((id) => id.toLowerCase() === organizationId.toLowerCase()) ? null : 'organization_not_allowlisted';
}
