import type { OrganizationRole } from '@neqtra/types';

/**
 * Who may approve an outbound calling campaign. Deliberately not a role permission:
 * the org owner, or a member the owner explicitly granted (OrganizationMember.voiceCampaignApprover).
 * Agency admins need that grant like anyone else; platform admins get nothing without membership;
 * nobody approves their own campaign or while impersonating.
 */
export function canApproveCampaign(input: {
  role: OrganizationRole | `${OrganizationRole}`;
  voiceCampaignApprover: boolean;
  userId: string;
  createdById: string;
  impersonating: boolean;
}): boolean {
  if (input.impersonating) return false;
  if (input.userId === input.createdById) return false;
  return input.role === 'ORG_OWNER' || input.voiceCampaignApprover;
}
