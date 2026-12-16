/**
 * Conversation rules shared by every outbound and inbound path (AI replies, approvals, manual
 * replies, the external API, sequences, mailbox sync and provider webhooks).
 */

/** No AI reply is generated for, queued into or delivered into a conversation in these states. */
export const CLOSED_CONVERSATION_STATUSES = ['CLOSED', 'RESOLVED', 'ARCHIVED'] as const;

export function isConversationClosed(status: string): boolean {
  return (CLOSED_CONVERSATION_STATUSES as readonly string[]).includes(status);
}

/**
 * Reopening rule for a new customer message, shared by every inbound path (AI lifecycle, provider
 * webhooks, mailbox sync). Closed, resolved, archived, snoozed and waiting-for-customer threads
 * reopen as OPEN; states that still need the team (OPEN, PENDING, WAITING_FOR_TEAM,
 * AWAITING_APPROVAL, FOLLOW_UP_REQUIRED) are kept. The assignee is never changed, so a
 * conversation a person took over stays with that person after reopening.
 */
export function statusAfterCustomerReply<S extends string>(status: S): S | 'OPEN' {
  return isConversationClosed(status) || status === 'SNOOZED' || status === 'WAITING_FOR_CUSTOMER'
    ? 'OPEN'
    : status;
}

/**
 * A conversation assigned to a person is under human takeover: automatic AI replies stop.
 * Control returns to AI only by unassigning it (POST /conversations/:id/assign with null),
 * which is audited by a ConversationAssignment row and an activity event.
 */
export function isHumanTakeover(conversation: { assignedToId: string | null }): boolean {
  return conversation.assignedToId !== null;
}
