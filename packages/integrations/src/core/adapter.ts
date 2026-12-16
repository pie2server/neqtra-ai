import type {
  AvailabilitySlot,
  BookMeetingInput,
  ConnectionTestResult,
  NormalizedEmailMessage,
  SendEmailInput,
} from './types.js';

export interface CredentialValidationResult {
  valid: boolean;
  missingFields: string[];
  reason?: string;
}

export interface NormalizedCampaign {
  externalId: string;
  name: string;
  status: string;
  channel: 'email' | 'linkedin' | 'multichannel';
}

export interface NormalizedMailbox {
  externalId: string;
  email: string;
  displayName?: string;
  warmupStatus?: string;
  dailyLimit?: number;
}

export interface NormalizedContactRecord {
  externalId: string;
  email?: string;
  firstName?: string;
  lastName?: string;
  company?: string;
  jobTitle?: string;
  phone?: string;
  source: string;
}

export interface NormalizedWebhookEvent {
  eventType:
    | 'message.received'
    | 'message.delivered'
    | 'message.bounced'
    | 'message.failed'
    | 'meeting.booked'
    | 'meeting.cancelled'
    | 'crm.updated'
    | 'provider.event';
  externalMessageId?: string;
  externalThreadId?: string;
  contactEmail?: string;
  contactFirstName?: string;
  contactLastName?: string;
  company?: string;
  subject?: string;
  bodyText?: string;
  channel?: 'email' | 'linkedin' | 'whatsapp' | 'webhook';
  deliveryStatus?: 'DELIVERED' | 'BOUNCED' | 'FAILED';
  failureReason?: string;
  occurredAt?: string;
}

export interface ProviderSendResult {
  delivered: boolean;
  deliveryStatus?: 'SENT' | 'QUEUED' | 'FAILED';
  externalMessageId?: string;
  providerName: string;
  httpStatus?: number;
  retryable?: boolean;
  rateLimited?: boolean;
  /** The provider may have sent the message (5xx other than 503, timeout, dropped connection). Never retry automatically. */
  outcomeUnknown?: boolean;
  error?: string;
  rawResponse?: Record<string, unknown>;
}

export interface ProviderAdapter {
  readonly provider: string;
  validateCredentials(credentials: Record<string, string>): CredentialValidationResult;
  testConnection(credentials: Record<string, string>): Promise<ConnectionTestResult>;
  getAccount?(credentials: Record<string, string>): Promise<ConnectionTestResult>;
  listCampaigns?(credentials: Record<string, string>): Promise<NormalizedCampaign[]>;
  listMailboxes?(credentials: Record<string, string>): Promise<NormalizedMailbox[]>;
  listContacts?(
    credentials: Record<string, string>,
    limit?: number
  ): Promise<NormalizedContactRecord[]>;
  listMessages?(
    credentials: Record<string, string>,
    limit?: number
  ): Promise<NormalizedEmailMessage[]>;
  sendMessage?(
    credentials: Record<string, string>,
    input: SendEmailInput
  ): Promise<ProviderSendResult>;
  upsertContact?(
    credentials: Record<string, string>,
    contact: { email: string; firstName?: string; lastName?: string; company?: string; jobTitle?: string }
  ): Promise<{ ok: boolean; externalId?: string; error?: string }>;
  listAvailability?(
    credentials: Record<string, string>,
    range: { startIso: string; endIso: string; timezone?: string }
  ): Promise<AvailabilitySlot[]>;
  createCalendarEvent?(
    credentials: Record<string, string>,
    input: BookMeetingInput
  ): Promise<{ ok: boolean; externalEventId?: string; meetingUrl?: string; error?: string }>;
  parseWebhook?(
    payload: Record<string, unknown>,
    headers?: Record<string, string | string[] | undefined>
  ): NormalizedWebhookEvent | null;
}
