import { getCountryCallingCode, parsePhoneNumberFromString, type CountryCode } from 'libphonenumber-js';
import { prisma } from '@neqtra/database';
import { ForbiddenError, NotFoundError } from '@neqtra/shared';
import type { AuthenticatedRequest } from '../../middleware/auth.js';

/** Numbers without a country of their own (toll-free) count by their calling code. */
export function isCountryAllowed(phoneE164: string, allowedCountries: string[]): boolean {
  const parsed = parsePhoneNumberFromString(phoneE164);
  if (!parsed) return false;
  const allowed = allowedCountries.map((c) => c.toUpperCase());
  if (parsed.country) return allowed.includes(parsed.country);
  return allowed.some((c) => {
    try {
      return getCountryCallingCode(c as CountryCode) === parsed.countryCallingCode;
    } catch {
      return false; // not a country code
    }
  });
}

/** Rules every outbound call follows, whether a person or an AI agent places it. */
export async function assertMayCall(input: {
  organizationId: string;
  workspaceId: string;
  phoneE164: string;
  allowedCountries: string[];
}): Promise<void> {
  const { organizationId, workspaceId, phoneE164 } = input;
  const [dnc, consent] = await Promise.all([
    prisma.doNotCallEntry.findUnique({
      where: { organizationId_phoneE164: { organizationId, phoneE164 } },
    }),
    prisma.contactConsent.findUnique({ where: { workspaceId_phoneE164: { workspaceId, phoneE164 } } }),
  ]);
  if (dnc || consent?.status === 'REVOKED') {
    throw new ForbiddenError(`${phoneE164} is on the Do-Not-Call suppression list or withdrew consent.`);
  }
  if (!isCountryAllowed(phoneE164, input.allowedCountries)) {
    throw new ForbiddenError(`Calls to the country of ${phoneE164} are not allowed in Smart Dialer settings.`);
  }
}

/** The number a call shows. Only numbers the platform team has verified, so nobody can pose as someone else. */
export async function findVerifiedCallerId(organizationId: string, id: string) {
  const number = await prisma.phoneNumber.findFirst({
    where: { id, organizationId, status: 'ACTIVE', outboundEnabled: true },
    include: { sipTrunk: true },
  });
  if (!number) {
    throw new ForbiddenError(
      'Selected caller ID is not an active, authorized outbound number for your organization.'
    );
  }
  if (!number.verifiedCallerId) {
    throw new ForbiddenError('This number is waiting for verification. Calls can use it once our team approves it.');
  }
  return number;
}

/** The voice server is shared, so its workflows and phone lines are only for whoever runs the platform. */
export async function assertMayUseVoiceWorkflow(
  req: AuthenticatedRequest,
  workflowId: number | null | undefined
): Promise<void> {
  if (!workflowId || req.auth!.isPlatformAdmin) return;
  const own = await prisma.voiceAgent.count({
    where: { organizationId: req.tenant!.organizationId, dograhWorkflowId: workflowId },
  });
  if (!own) {
    throw new ForbiddenError('That voice workflow is not yours. Save the agent, then press Sync to create one.');
  }
}

/** Contacts and leads named by the browser must belong to the workspace that is calling. */
export async function assertOwnsCallRecords(
  tenant: { organizationId: string; workspaceId: string },
  ids: { dialerLeadId?: string | null; contactId?: string | null; leadId?: string | null }
): Promise<void> {
  const where = (id: string) => ({ where: { id, ...tenant } });
  const [dialerLead, contact, lead] = await Promise.all([
    ids.dialerLeadId ? prisma.dialerLead.count(where(ids.dialerLeadId)) : 1,
    ids.contactId ? prisma.contact.count(where(ids.contactId)) : 1,
    ids.leadId ? prisma.lead.count(where(ids.leadId)) : 1,
  ]);
  if (!dialerLead || !contact || !lead) throw new NotFoundError('Contact');
}
