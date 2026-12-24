import { Prisma } from '@neqtra/database';

/**
 * Tables with customer data that the database does not empty by itself when the organization goes.
 * A test compares this list with the database, so a new table can't be forgotten. Children first.
 */
export const LEFT_BEHIND = [
  'AIClassification',
  'AIReplyDraft',
  'ToolExecution',
  'AIUsageBudget',
  'AIProvider',
  'PromptTemplate',
  'LeadScoreHistory',
  'TelephonyCostRecord',
  'TelephonyUsageEvent',
  'VoiceAgentExecution',
  'CallAttempt',
  'CallDisposition',
  'CallEvent',
  'CallRecording',
  'CallSummary',
  'CallTranscript',
  'CallbackTask',
  'CallSession',
  'DialerQueueItem',
  'DialerSession',
  'DialerLead',
  'DialerList',
  'VoiceAgent',
  'PhoneNumberAssignment',
  'PhoneNumber',
  'SipEndpoint',
  'SipTrunk',
  'TelephonyProvider',
  'TelephonyRateCard',
  'CallingPolicy',
  'ContactConsent',
  'DoNotCallEntry',
  'ExternalRecordMapping',
  'OAuthState',
  'SavedReport',
  'WebhookDelivery',
  'WebhookEndpoint',
  'WorkflowEnrollment',
  'WorkflowSequence',
] as const;

/** Kept on purpose: the platform's own books and audit trail. */
export const KEPT = ['AuditLog', 'PaymentTransaction', 'AIUsageRecord', 'WebhookEvent'] as const;

export async function deleteLeftBehind(tx: Prisma.TransactionClient, organizationId: string): Promise<void> {
  for (const table of LEFT_BEHIND) {
    await tx.$executeRaw`DELETE FROM ${Prisma.raw(`"${table}"`)} WHERE "organizationId" = ${organizationId}::uuid`;
  }
}
