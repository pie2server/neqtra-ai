/** Test-only: lets an organization created by a test send through the (fake) provider under the A-16 guard. */
export function allowOutbound(organizationId: string) {
  const current = process.env.OUTBOUND_SEND_ALLOWLIST;
  process.env.OUTBOUND_SEND_ALLOWLIST = current ? `${current},${organizationId}` : organizationId;
}
