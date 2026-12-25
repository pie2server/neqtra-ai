import { sendHeyReachMessage, splitHeyReachThreadId } from './heyreach.js';
import type {
  CredentialValidationResult,
  NormalizedCampaign,
  NormalizedContactRecord,
  NormalizedMailbox,
  NormalizedWebhookEvent,
  ProviderAdapter,
  ProviderSendResult,
} from '../core/adapter.js';
import { ProviderHttpError, resilientFetchJson } from '../core/http.js';
import type {
  AvailabilitySlot,
  BookMeetingInput,
  ConnectionTestResult,
  NormalizedEmailMessage,
  SendEmailInput,
} from '../core/types.js';
import { fetchGmailMessages, sendGmailMessage, testGmailConnection } from './gmail.js';
import { fetchOutlookMessages, sendOutlookMessage, testOutlookConnection } from './outlook.js';

function reqFields(
  creds: Record<string, string>,
  fields: string[]
): CredentialValidationResult {
  const missingFields = fields.filter((f) => !creds[f]?.trim());
  return {
    valid: missingFields.length === 0,
    missingFields,
    reason: missingFields.length ? `Missing required credential(s): ${missingFields.join(', ')}` : undefined,
  };
}

function asArray(val: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(val)) return val as Array<Record<string, unknown>>;
  if (val && typeof val === 'object') {
    const obj = val as Record<string, unknown>;
    for (const key of ['data', 'items', 'results', 'campaigns', 'accounts', 'conversations', 'leads', 'contacts', 'persons', 'events', 'collection']) {
      if (Array.isArray(obj[key])) return obj[key] as Array<Record<string, unknown>>;
    }
  }
  return [];
}

function failSendResult(
  providerName: string,
  error: string,
  opts?: { httpStatus?: number; retryable?: boolean; rateLimited?: boolean; outcomeUnknown?: boolean }
): ProviderSendResult {
  return {
    delivered: false,
    deliveryStatus: 'FAILED',
    providerName,
    httpStatus: opts?.httpStatus,
    retryable: opts?.retryable ?? false,
    rateLimited: opts?.rateLimited ?? false,
    ...(opts?.outcomeUnknown ? { outcomeUnknown: true } : {}),
    error,
  };
}

/**
 * Send-path HTTP status classification, shared by Gmail, Outlook, Smartlead, Instantly and Lemlist.
 * Only a status that proves the request was refused before processing is retryable (429, 408).
 * Every 5xx, including 503, leaves the outcome unknown: a gateway or overloaded frontend can
 * answer 5xx after the backend accepted the message, and none of these providers takes an
 * idempotency key, so a resend could deliver a second copy.
 */
export function classifySendStatus(status: number): { retryable: boolean; rateLimited: boolean; outcomeUnknown: boolean } {
  return {
    retryable: status === 429 || status === 408,
    rateLimited: status === 429,
    outcomeUnknown: status >= 500,
  };
}

/** A thrown send error is retryable only if the request provably never reached the provider. */
export function classifySendException(err: unknown): { retryable: boolean; outcomeUnknown: boolean } {
  const code = String(
    (err as { code?: unknown; cause?: { code?: unknown } } | null)?.cause?.code ??
      (err as { code?: unknown } | null)?.code ??
      ''
  );
  const neverConnected = ['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN'].includes(code);
  const blocked = (err as { name?: string } | null)?.name === 'OutboundRequestBlockedError';
  return { retryable: neverConnected, outcomeUnknown: !neverConnected && !blocked };
}

function classifyHttpSendFailure(
  provider: string,
  status: number,
  data: unknown
): ProviderSendResult {
  const errObj = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
  const detail = String(
    errObj.error ?? errObj.message ?? errObj.errorMessage ?? errObj.detail ?? errObj.raw ?? `${provider} HTTP ${status}`
  ).slice(0, 280);
  const authIssue = status === 401 || status === 403 ? ' (Authentication/permission error)' : '';
  return failSendResult(provider, `${detail}${authIssue}`, { httpStatus: status, ...classifySendStatus(status) });
}

async function runProviderSend(
  provider: string,
  fn: () => Promise<ProviderSendResult>
): Promise<ProviderSendResult> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof ProviderHttpError) {
      const throttled = err.rateLimited ? { rateLimited: true, retryable: err.retryable } : {};
      return failSendResult(provider, err.message, { httpStatus: err.status, ...classifySendStatus(err.status), ...throttled });
    }
    return failSendResult(
      provider,
      err instanceof Error ? err.message : `${provider} outbound send failed`,
      classifySendException(err)
    );
  }
}

function defaultWebhookParser(
  payload: Record<string, unknown>,
  defaultChannel: 'email' | 'linkedin' | 'whatsapp' | 'webhook' = 'email'
): NormalizedWebhookEvent | null {
  const rawType = String(payload.eventType ?? payload.event ?? payload.type ?? '').toLowerCase();
  const data =
    (payload.data && typeof payload.data === 'object' ? (payload.data as Record<string, unknown>) : null) ??
    payload;
  const email = String(
    data.lead_email ?? data.from_email ?? data.fromEmail ?? data.email ?? payload.email ?? ''
  )
    .trim()
    .toLowerCase();
  const bodyText = String(
    data.reply_text ?? data.bodyText ?? data.text ?? data.message ?? data.content ?? ''
  ).trim();
  const externalMessageId = String(
    data.message_id ?? data.externalMessageId ?? data.id ?? payload.id ?? ''
  ).trim();

  if (!email && !bodyText && !externalMessageId) return null;

  const isDelivered = rawType.includes('deliver') && !rawType.includes('undeliver') && !rawType.includes('fail');
  const isBounced = rawType.includes('bounce');
  const isFailed =
    rawType.includes('fail') || rawType.includes('undeliver') || rawType.includes('drop') || rawType.includes('reject');

  const eventType: NormalizedWebhookEvent['eventType'] = isBounced
    ? 'message.bounced'
    : isFailed
      ? 'message.failed'
      : isDelivered
        ? 'message.delivered'
        : rawType.includes('book')
          ? 'meeting.booked'
          : rawType.includes('cancel')
            ? 'meeting.cancelled'
            : bodyText
              ? 'message.received'
              : 'provider.event';

  return {
    eventType,
    externalMessageId: externalMessageId || undefined,
    externalThreadId: String(data.thread_id ?? data.conversation_id ?? data.threadId ?? '') || undefined,
    contactEmail: email || undefined,
    contactFirstName: String(data.first_name ?? data.firstName ?? '').trim() || undefined,
    contactLastName: String(data.last_name ?? data.lastName ?? '').trim() || undefined,
    company: String(data.company ?? data.company_name ?? '').trim() || undefined,
    subject: String(data.subject ?? '').trim() || undefined,
    bodyText: bodyText || undefined,
    channel: defaultChannel,
    deliveryStatus: isBounced ? 'BOUNCED' : isFailed ? 'FAILED' : isDelivered ? 'DELIVERED' : undefined,
    failureReason: String(data.reason ?? data.error ?? '').trim() || undefined,
    occurredAt: String(data.timestamp ?? data.created_at ?? new Date().toISOString()),
  };
}

// ============================================================================
// TIER 1 — EMAIL & OUTBOUND PLATFORMS
// ============================================================================

const gmailAdapter: ProviderAdapter = {
  provider: 'GMAIL',
  validateCredentials: (c) => reqFields(c, ['accessToken']),
  testConnection: async (c) => testGmailConnection(c.accessToken || ''),
  listMessages: async (c, limit = 15) => fetchGmailMessages(c.accessToken || '', limit),
  sendMessage: async (c, input: SendEmailInput) =>
    runProviderSend('GMAIL', async () => {
      const check = reqFields(c, ['accessToken']);
      if (!check.valid) return failSendResult('GMAIL', check.reason ?? 'Missing Gmail accessToken');
      const out = await sendGmailMessage({ ...input, accessToken: c.accessToken });
      if (!out?.id) {
        // A 2xx means Gmail accepted it; without an id it cannot be confirmed, so it is not "failed".
        return failSendResult('GMAIL', 'Gmail API returned success without external message ID', { outcomeUnknown: true });
      }
      return {
        delivered: true,
        deliveryStatus: 'SENT',
        externalMessageId: out.id,
        providerName: 'GMAIL',
        httpStatus: 200,
        rawResponse: out as unknown as Record<string, unknown>,
      };
    }),
  parseWebhook: (p) => defaultWebhookParser(p, 'email'),
};

const outlookAdapter: ProviderAdapter = {
  provider: 'OUTLOOK',
  validateCredentials: (c) => reqFields(c, ['accessToken']),
  testConnection: async (c) => testOutlookConnection(c.accessToken || ''),
  listMessages: async (c, limit = 15) => fetchOutlookMessages(c.accessToken || '', limit),
  sendMessage: async (c, input: SendEmailInput) =>
    runProviderSend('OUTLOOK', async () => {
      const check = reqFields(c, ['accessToken']);
      if (!check.valid) return failSendResult('OUTLOOK', check.reason ?? 'Missing Outlook accessToken');
      const out = await sendOutlookMessage({ ...input, accessToken: c.accessToken });
      return {
        delivered: Boolean(out.sent),
        deliveryStatus: out.sent ? 'SENT' : 'FAILED',
        externalMessageId: out.externalMessageId,
        providerName: 'OUTLOOK',
        httpStatus: 202,
      };
    }),
  parseWebhook: (p) => defaultWebhookParser(p, 'email'),
};

const smartleadAdapter: ProviderAdapter = {
  provider: 'SMARTLEAD',
  validateCredentials: (c) => reqFields(c, ['apiKey']),
  async testConnection(c) {
    const check = this.validateCredentials(c);
    if (!check.valid) return { ok: false, latencyMs: 0, error: check.reason };
    const start = Date.now();
    const res = await resilientFetchJson(
      `https://server.smartlead.ai/api/v1/campaigns?api_key=${encodeURIComponent(c.apiKey)}`,
      { provider: 'SMARTLEAD' }
    );
    return res.ok
      ? { ok: true, latencyMs: Date.now() - start, accountName: 'Smartlead Account' }
      : { ok: false, latencyMs: Date.now() - start, error: `Smartlead HTTP ${res.status}` };
  },
  async listCampaigns(c): Promise<NormalizedCampaign[]> {
    const res = await resilientFetchJson(
      `https://server.smartlead.ai/api/v1/campaigns?api_key=${encodeURIComponent(c.apiKey)}`,
      { provider: 'SMARTLEAD' }
    );
    if (!res.ok) throw new Error(`Smartlead campaigns failed (${res.status})`);
    return asArray(res.data).map((item) => ({
      externalId: String(item.id ?? ''),
      name: String(item.name ?? 'Smartlead Campaign'),
      status: String(item.status ?? 'ACTIVE'),
      channel: 'email',
    }));
  },
  async listMailboxes(c): Promise<NormalizedMailbox[]> {
    const res = await resilientFetchJson(
      `https://server.smartlead.ai/api/v1/email-accounts?api_key=${encodeURIComponent(c.apiKey)}`,
      { provider: 'SMARTLEAD' }
    );
    if (!res.ok) throw new Error(`Smartlead mailboxes failed (${res.status})`);
    return asArray(res.data).map((item) => ({
      externalId: String(item.id ?? ''),
      email: String(item.from_email ?? item.email ?? ''),
      displayName: String(item.from_name ?? item.from_email ?? ''),
      warmupStatus: item.warmup_details ? 'enabled' : 'unknown',
      dailyLimit: typeof item.message_per_day === 'number' ? item.message_per_day : undefined,
    }));
  },
  sendMessage: async (c, input: SendEmailInput) =>
    runProviderSend('SMARTLEAD', async () => {
      const check = reqFields(c, ['apiKey']);
      if (!check.valid) return failSendResult('SMARTLEAD', check.reason ?? 'Missing Smartlead apiKey');
      const campaignId = input.campaignId ?? c.campaignId;
      const emailStatsId = input.emailStatsId ?? input.threadId;
      if (!campaignId || !emailStatsId) {
        return failSendResult(
          'SMARTLEAD',
          'Smartlead reply-email-thread requires campaignId and email_stats_id thread context.',
          { retryable: false }
        );
      }
      const res = await resilientFetchJson<{
        id?: string | number;
        message_id?: string;
        data?: { id?: string | number; message_id?: string };
      }>(
        `https://server.smartlead.ai/api/v1/campaigns/${encodeURIComponent(campaignId)}/reply-email-thread?api_key=${encodeURIComponent(c.apiKey)}`,
        {
          provider: 'SMARTLEAD',
          method: 'POST',
          nonIdempotent: true,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email_stats_id: emailStatsId,
            email_body: input.bodyHtml ?? input.bodyText,
            to_email: input.to,
            add_signature: true,
            ...(input.cc?.length ? { cc: input.cc.join(',') } : {}),
            ...(input.bcc?.length ? { bcc: input.bcc.join(',') } : {}),
            ...(input.inReplyTo ? { reply_message_id: input.inReplyTo } : {}),
          }),
          timeoutMs: 15_000,
        }
      );
      if (!res.ok) return classifyHttpSendFailure('SMARTLEAD', res.status, res.data);
      const extId =
        res.data?.message_id ?? res.data?.data?.message_id ?? res.data?.id ?? res.data?.data?.id;
      return {
        delivered: true,
        deliveryStatus: 'SENT',
        externalMessageId: extId !== undefined ? String(extId) : undefined,
        providerName: 'SMARTLEAD',
        httpStatus: res.status,
        rawResponse: res.data as Record<string, unknown>,
      };
    }),
  parseWebhook: (p) => defaultWebhookParser(p, 'email'),
};

const instantlyAdapter: ProviderAdapter = {
  provider: 'INSTANTLY',
  validateCredentials: (c) => reqFields(c, ['apiKey']),
  async testConnection(c) {
    const check = this.validateCredentials(c);
    if (!check.valid) return { ok: false, latencyMs: 0, error: check.reason };
    const start = Date.now();
    const res = await resilientFetchJson('https://api.instantly.ai/api/v2/campaigns?limit=1', {
      provider: 'INSTANTLY',
      headers: { Authorization: `Bearer ${c.apiKey}` },
    });
    return res.ok
      ? { ok: true, latencyMs: Date.now() - start, accountName: 'Instantly Workspace' }
      : { ok: false, latencyMs: Date.now() - start, error: `Instantly HTTP ${res.status}` };
  },
  async listCampaigns(c): Promise<NormalizedCampaign[]> {
    const res = await resilientFetchJson('https://api.instantly.ai/api/v2/campaigns?limit=25', {
      provider: 'INSTANTLY',
      headers: { Authorization: `Bearer ${c.apiKey}` },
    });
    if (!res.ok) throw new Error(`Instantly campaigns failed (${res.status})`);
    return asArray(res.data).map((item) => ({
      externalId: String(item.id ?? ''),
      name: String(item.name ?? 'Instantly Campaign'),
      status: String(item.status ?? 'ACTIVE'),
      channel: 'email',
    }));
  },
  async listMailboxes(c): Promise<NormalizedMailbox[]> {
    const res = await resilientFetchJson('https://api.instantly.ai/api/v2/accounts?limit=25', {
      provider: 'INSTANTLY',
      headers: { Authorization: `Bearer ${c.apiKey}` },
    });
    if (!res.ok) throw new Error(`Instantly accounts failed (${res.status})`);
    return asArray(res.data).map((item) => ({
      externalId: String(item.email ?? ''),
      email: String(item.email ?? ''),
      displayName: String(item.first_name ?? item.email ?? ''),
      warmupStatus: String(item.warmup_status ?? 'unknown'),
      dailyLimit: typeof item.daily_limit === 'number' ? item.daily_limit : undefined,
    }));
  },
  async listMessages(c, limit = 10): Promise<NormalizedEmailMessage[]> {
    const res = await resilientFetchJson(
      `https://api.instantly.ai/api/v2/emails?limit=${limit}&email_type=received`,
      { provider: 'INSTANTLY', headers: { Authorization: `Bearer ${c.apiKey}` } }
    );
    if (!res.ok) throw new Error(`Instantly emails failed (${res.status})`);
    return asArray(res.data).map((m) => ({
      externalMessageId: String(m.id ?? ''),
      externalThreadId: String(m.thread_id ?? m.id ?? ''),
      fromEmail: String(m.from_address_email ?? '').toLowerCase(),
      toEmail: String(m.to_address_email_list ?? ''),
      subject: String(m.subject ?? '(No Subject)'),
      bodyText: String((m.body as { text?: string } | undefined)?.text ?? m.content_preview ?? ''),
      receivedAt: String(m.timestamp_email ?? new Date().toISOString()),
    }));
  },
  sendMessage: async (c, input: SendEmailInput) =>
    runProviderSend('INSTANTLY', async () => {
      const check = reqFields(c, ['apiKey']);
      if (!check.valid) return failSendResult('INSTANTLY', check.reason ?? 'Missing Instantly apiKey');
      const eaccount = input.fromEmail ?? input.senderEmail ?? c.fromEmail ?? c.senderEmail;
      const replyToUuid = input.replyToUuid ?? input.threadId ?? input.inReplyTo;
      if (!eaccount || !replyToUuid) {
        return failSendResult(
          'INSTANTLY',
          'Instantly v2 /api/v2/emails/reply requires sender mailbox (eaccount) and reply_to_uuid.',
          { retryable: false }
        );
      }
      const res = await resilientFetchJson<{
        id?: string;
        uuid?: string;
        send_outcome_unknown?: boolean;
        message?: string;
      }>('https://api.instantly.ai/api/v2/emails/reply', {
        provider: 'INSTANTLY',
        method: 'POST',
        nonIdempotent: true,
        headers: {
          Authorization: `Bearer ${c.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          eaccount,
          reply_to_uuid: replyToUuid,
          subject: input.subject,
          body: {
            text: input.bodyText,
            ...(input.bodyHtml ? { html: input.bodyHtml } : {}),
          },
        }),
        timeoutMs: 15_000,
      });
      if (!res.ok) {
        if (res.data?.send_outcome_unknown) {
          return failSendResult(
            'INSTANTLY',
            'Instantly returned send_outcome_unknown; check Sent folder manually before retrying to prevent duplicate send.',
            { httpStatus: res.status, retryable: false, outcomeUnknown: true }
          );
        }
        return classifyHttpSendFailure('INSTANTLY', res.status, res.data);
      }
      const extId = res.data?.id ?? res.data?.uuid;
      return {
        delivered: true,
        deliveryStatus: 'SENT',
        externalMessageId: extId ? String(extId) : undefined,
        providerName: 'INSTANTLY',
        httpStatus: res.status,
        rawResponse: res.data as Record<string, unknown>,
      };
    }),
  parseWebhook: (p) => defaultWebhookParser(p, 'email'),
};

interface LemlistSenderChannel { type?: string; id?: string; label?: string; aliases?: string[] }

/**
 * The sender for POST /api/inbox/email. Explicit integration settings win (sendUserId,
 * sendUserMailboxId, sendUserEmail); otherwise GET /api/senders is read and a mailbox is chosen
 * only when it is unambiguous: the one whose address or alias is the From address, or the only
 * email mailbox in the team. Anything else is a configuration error, never a guess.
 */
export async function resolveLemlistSender(
  c: Record<string, string>,
  basic: string,
  fromEmail?: string
): Promise<{ sendUserId: string; sendUserMailboxId: string; sendUserEmail: string } | { error: string }> {
  if (c.sendUserId && c.sendUserMailboxId && c.sendUserEmail) {
    return { sendUserId: c.sendUserId, sendUserMailboxId: c.sendUserMailboxId, sendUserEmail: c.sendUserEmail };
  }
  const res = await resilientFetchJson<{ data?: { senders?: { userId?: string; channels?: LemlistSenderChannel[] }[] } }>(
    'https://api.lemlist.com/api/senders',
    { provider: 'LEMLIST', headers: { Authorization: `Basic ${basic}` }, timeoutMs: 10_000 }
  );
  if (!res.ok) return { error: `Lemlist GET /api/senders failed (HTTP ${res.status}); set sendUserId, sendUserMailboxId and sendUserEmail on the integration.` };
  const mailboxes = (res.data?.data?.senders ?? []).flatMap((s) =>
    (s.channels ?? [])
      .filter((ch) => ch.type === 'email' && s.userId && ch.id && ch.label)
      .map((ch) => ({ sendUserId: s.userId!, sendUserMailboxId: ch.id!, label: ch.label!, addresses: [ch.label!, ...(ch.aliases ?? [])] }))
  );
  const from = fromEmail?.trim().toLowerCase();
  const matched = from ? mailboxes.filter((m) => m.addresses.some((a) => a.toLowerCase() === from)) : [];
  const pick = matched.length === 1 ? { ...matched[0], sendUserEmail: fromEmail!.trim() } : mailboxes.length === 1 ? { ...mailboxes[0], sendUserEmail: mailboxes[0].label } : null;
  if (!pick) {
    return {
      error: `Lemlist has ${mailboxes.length} email mailboxes and none is selected; set sendUserId, sendUserMailboxId and sendUserEmail on the integration.`,
    };
  }
  return { sendUserId: pick.sendUserId, sendUserMailboxId: pick.sendUserMailboxId, sendUserEmail: pick.sendUserEmail };
}

const lemlistAdapter: ProviderAdapter = {
  provider: 'LEMLIST',
  validateCredentials: (c) => reqFields(c, ['apiKey']),
  async testConnection(c) {
    const check = this.validateCredentials(c);
    if (!check.valid) return { ok: false, latencyMs: 0, error: check.reason };
    const start = Date.now();
    const basic = Buffer.from(`:${c.apiKey}`).toString('base64');
    const res = await resilientFetchJson('https://api.lemlist.com/api/team', {
      provider: 'LEMLIST',
      headers: { Authorization: `Basic ${basic}` },
    });
    return res.ok
      ? { ok: true, latencyMs: Date.now() - start, accountName: 'Lemlist Team' }
      : { ok: false, latencyMs: Date.now() - start, error: `Lemlist HTTP ${res.status}` };
  },
  async listCampaigns(c): Promise<NormalizedCampaign[]> {
    const basic = Buffer.from(`:${c.apiKey}`).toString('base64');
    const res = await resilientFetchJson('https://api.lemlist.com/api/campaigns', {
      provider: 'LEMLIST',
      headers: { Authorization: `Basic ${basic}` },
    });
    if (!res.ok) throw new Error(`Lemlist campaigns failed (${res.status})`);
    return asArray(res.data).map((item) => ({
      externalId: String(item._id ?? item.id ?? ''),
      name: String(item.name ?? 'Lemlist Campaign'),
      status: String(item.status ?? 'ACTIVE'),
      channel: 'multichannel',
    }));
  },
  sendMessage: async (c, input: SendEmailInput) =>
    runProviderSend('LEMLIST', async () => {
      const check = reqFields(c, ['apiKey']);
      if (!check.valid) return failSendResult('LEMLIST', check.reason ?? 'Missing Lemlist apiKey');
      const basic = Buffer.from(`:${c.apiKey}`).toString('base64');
      const sender = await resolveLemlistSender(c, basic, input.fromEmail ?? input.senderEmail);
      if ('error' in sender) return failSendResult('LEMLIST', sender.error, { retryable: false });
      let contactId = input.contactId;
      if (!contactId && input.to) {
        // GET /api/contacts/{idOrEmail} accepts an email address; the contact id is `_id`.
        const lookup = await resilientFetchJson<{ _id?: string }>(
          `https://api.lemlist.com/api/contacts/${encodeURIComponent(input.to)}`,
          { provider: 'LEMLIST', headers: { Authorization: `Basic ${basic}` }, timeoutMs: 10_000 }
        );
        if (lookup.ok) contactId = lookup.data?._id;
      }
      if (!contactId) {
        return failSendResult(
          'LEMLIST',
          'Lemlist POST /api/inbox/email requires an existing Lemlist contact (no contact with this email).',
          { retryable: false }
        );
      }
      const replyToActivityId = input.replyToActivityId ?? input.threadId;
      const res = await resilientFetchJson<{ ok?: boolean; contactId?: string; error?: string }>(
        'https://api.lemlist.com/api/inbox/email',
        {
          provider: 'LEMLIST',
          method: 'POST',
          nonIdempotent: true,
          headers: {
            Authorization: `Basic ${basic}`,
            'Content-Type': 'application/json',
          },
          // Required by the docs: sendUserId, sendUserEmail, sendUserMailboxId, message, contactId|leadId.
          body: JSON.stringify({
            sendUserId: sender.sendUserId,
            sendUserEmail: sender.sendUserEmail,
            sendUserMailboxId: sender.sendUserMailboxId,
            contactId,
            ...(input.subject ? { subject: input.subject } : {}),
            message: input.bodyHtml ?? input.bodyText,
            ...(replyToActivityId ? { replyToActivityId } : {}),
            ...(input.cc?.length ? { cc: input.cc } : {}),
          }),
          timeoutMs: 15_000,
        }
      );
      if (!res.ok) return classifyHttpSendFailure('LEMLIST', res.status, res.data);
      if (res.data?.ok !== true) {
        // A 2xx without `ok: true` does not say whether the email went out.
        return failSendResult('LEMLIST', 'Lemlist answered without ok: true', { httpStatus: res.status, outcomeUnknown: true });
      }
      return {
        delivered: true,
        deliveryStatus: 'SENT',
        // The send response carries no message id ({ ok, contactId }), only the contact.
        externalMessageId: undefined,
        providerName: 'LEMLIST',
        httpStatus: res.status,
        rawResponse: res.data as Record<string, unknown>,
      };
    }),
  parseWebhook: (p) => defaultWebhookParser(p, 'email'),
};

const emailBisonAdapter: ProviderAdapter = {
  provider: 'EMAIL_BISON',
  validateCredentials: (c) => reqFields(c, ['apiKey']),
  async testConnection(c) {
    const check = this.validateCredentials(c);
    if (!check.valid) return { ok: false, latencyMs: 0, error: check.reason };
    const start = Date.now();
    const base = (c.baseUrl || 'https://app.emailbison.com').replace(/\/$/, '');
    const res = await resilientFetchJson<{ data?: { name?: string; email?: string } }>(`${base}/api/users`, {
      provider: 'EMAIL_BISON',
      headers: { Authorization: `Bearer ${c.apiKey}`, Accept: 'application/json' },
    });
    return res.ok
      ? {
          ok: true,
          latencyMs: Date.now() - start,
          accountName: res.data?.data?.name || 'Email Bison Workspace',
          accountEmail: res.data?.data?.email,
        }
      : { ok: false, latencyMs: Date.now() - start, error: `Email Bison HTTP ${res.status}` };
  },
  async listCampaigns(c): Promise<NormalizedCampaign[]> {
    const base = (c.baseUrl || 'https://app.emailbison.com').replace(/\/$/, '');
    const res = await resilientFetchJson(`${base}/api/campaigns`, {
      provider: 'EMAIL_BISON',
      headers: { Authorization: `Bearer ${c.apiKey}`, Accept: 'application/json' },
    });
    if (!res.ok) throw new Error(`Email Bison campaigns failed (${res.status})`);
    return asArray(res.data).map((item) => ({
      externalId: String(item.id ?? ''),
      name: String(item.name ?? 'Email Bison Campaign'),
      status: String(item.status ?? 'ACTIVE'),
      channel: 'email',
    }));
  },
  async listMailboxes(c): Promise<NormalizedMailbox[]> {
    const base = (c.baseUrl || 'https://app.emailbison.com').replace(/\/$/, '');
    const res = await resilientFetchJson(`${base}/api/sender-emails`, {
      provider: 'EMAIL_BISON',
      headers: { Authorization: `Bearer ${c.apiKey}`, Accept: 'application/json' },
    });
    if (!res.ok) throw new Error(`Email Bison sender emails failed (${res.status})`);
    return asArray(res.data).map((item) => ({
      externalId: String(item.id ?? item.email ?? ''),
      email: String(item.email ?? ''),
      displayName: String(item.name ?? item.email ?? ''),
      warmupStatus: item.warmup_enabled ? 'enabled' : 'disabled',
      dailyLimit: typeof item.daily_limit === 'number' ? item.daily_limit : undefined,
    }));
  },
  async listMessages(c, limit = 15): Promise<NormalizedEmailMessage[]> {
    const base = (c.baseUrl || 'https://app.emailbison.com').replace(/\/$/, '');
    const res = await resilientFetchJson(`${base}/api/replies?per_page=${limit}`, {
      provider: 'EMAIL_BISON',
      headers: { Authorization: `Bearer ${c.apiKey}`, Accept: 'application/json' },
    });
    if (!res.ok) throw new Error(`Email Bison replies failed (${res.status})`);
    return asArray(res.data).map((r) => ({
      externalMessageId: String(r.id ?? ''),
      externalThreadId: String(r.parent_id ?? r.thread_id ?? r.id ?? ''),
      fromEmail: String(r.from_email_address ?? '').toLowerCase(),
      fromName: String(r.from_name ?? ''),
      toEmail: String(r.primary_recipient_address ?? ''),
      subject: String(r.subject ?? '(No Subject)'),
      bodyText: String(r.text_body ?? r.body ?? ''),
      receivedAt: String(r.date_received ?? r.created_at ?? new Date().toISOString()),
    }));
  },
  parseWebhook: (p) => defaultWebhookParser(p, 'email'),
};

const plusvibeAdapter: ProviderAdapter = {
  provider: 'PLUSVIBE',
  validateCredentials: (c) => reqFields(c, ['apiKey']),
  async testConnection(c) {
    const check = this.validateCredentials(c);
    if (!check.valid) return { ok: false, latencyMs: 0, error: check.reason };
    const start = Date.now();
    const base = (c.baseUrl || 'https://api.plusvibe.ai').replace(/\/$/, '');
    const res = await resilientFetchJson(`${base}/api/v1/campaign/list`, {
      provider: 'PLUSVIBE',
      headers: { 'x-api-key': c.apiKey, Authorization: `Bearer ${c.apiKey}` },
    });
    return res.ok
      ? { ok: true, latencyMs: Date.now() - start, accountName: 'PlusVibe Workspace' }
      : { ok: false, latencyMs: Date.now() - start, error: `PlusVibe HTTP ${res.status}` };
  },
  async listCampaigns(c): Promise<NormalizedCampaign[]> {
    const base = (c.baseUrl || 'https://api.plusvibe.ai').replace(/\/$/, '');
    const res = await resilientFetchJson(`${base}/api/v1/campaign/list`, {
      provider: 'PLUSVIBE',
      headers: { 'x-api-key': c.apiKey, Authorization: `Bearer ${c.apiKey}` },
    });
    if (!res.ok) throw new Error(`PlusVibe campaigns failed (${res.status})`);
    return asArray(res.data).map((item) => ({
      externalId: String(item._id ?? item.id ?? ''),
      name: String(item.name ?? 'PlusVibe Campaign'),
      status: String(item.status ?? 'ACTIVE'),
      channel: 'email',
    }));
  },
  parseWebhook: (p) => defaultWebhookParser(p, 'email'),
};

// ============================================================================
// TIER 2 — OFFICIAL LINKEDIN PARTNER APIs (NO UNAUTHORIZED SCRAPING)
// ============================================================================

const heyreachAdapter: ProviderAdapter = {
  provider: 'HEYREACH',
  validateCredentials: (c) => reqFields(c, ['apiKey']),
  async testConnection(c) {
    const check = this.validateCredentials(c);
    if (!check.valid) return { ok: false, latencyMs: 0, error: check.reason };
    const start = Date.now();
    const res = await resilientFetchJson('https://api.heyreach.io/api/public/auth/CheckApiKey', {
      provider: 'HEYREACH',
      headers: { 'X-API-KEY': c.apiKey },
    });
    return res.ok
      ? { ok: true, latencyMs: Date.now() - start, accountName: 'HeyReach Workspace' }
      : { ok: false, latencyMs: Date.now() - start, error: `HeyReach HTTP ${res.status}` };
  },
  async listCampaigns(c): Promise<NormalizedCampaign[]> {
    const res = await resilientFetchJson('https://api.heyreach.io/api/public/campaign/GetAll', {
      provider: 'HEYREACH',
      method: 'POST',
      headers: { 'X-API-KEY': c.apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ offset: 0, limit: 25 }),
    });
    if (!res.ok) throw new Error(`HeyReach campaigns failed (${res.status})`);
    return asArray(res.data).map((item) => ({
      externalId: String(item.id ?? ''),
      name: String(item.name ?? 'HeyReach Campaign'),
      status: String(item.status ?? 'ACTIVE'),
      channel: 'linkedin',
    }));
  },
  sendMessage: async (c, input: SendEmailInput) =>
    runProviderSend('HEYREACH', async () => {
      if (!input.threadId || !splitHeyReachThreadId(input.threadId)) {
        return failSendResult('HEYREACH', 'HeyReach can only answer a conversation that was started in HeyReach.');
      }
      const res = await sendHeyReachMessage(c.apiKey, input.threadId, input.bodyText);
      if (!res.ok) return classifyHttpSendFailure('HEYREACH', res.status, res.data);
      // HeyReach returns no message id
      return { delivered: true, deliveryStatus: 'SENT', providerName: 'HEYREACH', httpStatus: res.status };
    }),
};

const expandiAdapter: ProviderAdapter = {
  provider: 'EXPANDI',
  validateCredentials: (c) => reqFields(c, ['apiKey']),
  async testConnection(c) {
    const check = this.validateCredentials(c);
    if (!check.valid) return { ok: false, latencyMs: 0, error: check.reason };
    const start = Date.now();
    const base = (c.baseUrl || 'https://api.expandi.io/api/v1').replace(/\/$/, '');
    const res = await resilientFetchJson(`${base}/campaigns`, {
      provider: 'EXPANDI',
      headers: { Authorization: `Bearer ${c.apiKey}` },
    });
    return res.ok
      ? { ok: true, latencyMs: Date.now() - start, accountName: 'Expandi Workspace' }
      : { ok: false, latencyMs: Date.now() - start, error: `Expandi HTTP ${res.status}` };
  },
  parseWebhook: (p) => defaultWebhookParser(p, 'linkedin'),
};

const aimfoxAdapter: ProviderAdapter = {
  provider: 'AIMFOX',
  validateCredentials: (c) => reqFields(c, ['apiKey']),
  async testConnection(c) {
    const check = this.validateCredentials(c);
    if (!check.valid) return { ok: false, latencyMs: 0, error: check.reason };
    const start = Date.now();
    const res = await resilientFetchJson('https://api.aimfox.com/api/v2/campaigns', {
      provider: 'AIMFOX',
      headers: { Authorization: `Bearer ${c.apiKey}` },
    });
    return res.ok
      ? { ok: true, latencyMs: Date.now() - start, accountName: 'Aimfox Account' }
      : { ok: false, latencyMs: Date.now() - start, error: `Aimfox HTTP ${res.status}` };
  },
  parseWebhook: (p) => defaultWebhookParser(p, 'linkedin'),
};

const getsalesAdapter: ProviderAdapter = {
  provider: 'GETSALES',
  validateCredentials: (c) => reqFields(c, ['apiKey']),
  async testConnection(c) {
    const check = this.validateCredentials(c);
    if (!check.valid) return { ok: false, latencyMs: 0, error: check.reason };
    const start = Date.now();
    const base = (c.baseUrl || 'https://amazing.getsales.io/flows/api').replace(/\/$/, '');
    const res = await resilientFetchJson(`${base}/flows?limit=1`, {
      provider: 'GETSALES',
      headers: { Authorization: `Bearer ${c.apiKey}` },
    });
    return res.ok
      ? { ok: true, latencyMs: Date.now() - start, accountName: 'GetSales.io Workspace' }
      : { ok: false, latencyMs: Date.now() - start, error: `GetSales HTTP ${res.status}` };
  },
  parseWebhook: (p) => defaultWebhookParser(p, 'linkedin'),
};

// ============================================================================
// TIER 3 — CRM INTEGRATIONS (CONTACT/DEAL SYNC + DEDUP)
// ============================================================================

const hubspotAdapter: ProviderAdapter = {
  provider: 'HUBSPOT',
  validateCredentials: (c) => reqFields(c, ['apiKey']),
  async testConnection(c) {
    const check = this.validateCredentials(c);
    if (!check.valid) return { ok: false, latencyMs: 0, error: check.reason };
    const start = Date.now();
    const res = await resilientFetchJson('https://api.hubapi.com/crm/v3/objects/contacts?limit=1', {
      provider: 'HUBSPOT',
      headers: { Authorization: `Bearer ${c.apiKey}` },
    });
    return res.ok
      ? { ok: true, latencyMs: Date.now() - start, accountName: 'HubSpot Portal' }
      : { ok: false, latencyMs: Date.now() - start, error: `HubSpot HTTP ${res.status}` };
  },
  async listContacts(c, limit = 25): Promise<NormalizedContactRecord[]> {
    const res = await resilientFetchJson(
      `https://api.hubapi.com/crm/v3/objects/contacts?limit=${limit}&properties=email,firstname,lastname,company,jobtitle,phone`,
      { provider: 'HUBSPOT', headers: { Authorization: `Bearer ${c.apiKey}` } }
    );
    if (!res.ok) throw new Error(`HubSpot contacts failed (${res.status})`);
    return asArray(res.data).map((r) => {
      const props = (r.properties as Record<string, unknown>) ?? {};
      return {
        externalId: String(r.id ?? ''),
        email: props.email ? String(props.email).toLowerCase() : undefined,
        firstName: props.firstname ? String(props.firstname) : undefined,
        lastName: props.lastname ? String(props.lastname) : undefined,
        company: props.company ? String(props.company) : undefined,
        jobTitle: props.jobtitle ? String(props.jobtitle) : undefined,
        phone: props.phone ? String(props.phone) : undefined,
        source: 'hubspot',
      };
    });
  },
  async upsertContact(c, contact) {
    const res = await resilientFetchJson<{ id?: string; message?: string }>(
      'https://api.hubapi.com/crm/v3/objects/contacts',
      {
        provider: 'HUBSPOT',
        method: 'POST',
        headers: { Authorization: `Bearer ${c.apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          properties: {
            email: contact.email,
            firstname: contact.firstName ?? '',
            lastname: contact.lastName ?? '',
            company: contact.company ?? '',
            jobtitle: contact.jobTitle ?? '',
          },
        }),
      }
    );
    return res.ok
      ? { ok: true, externalId: res.data?.id }
      : { ok: false, error: res.data?.message || `HubSpot HTTP ${res.status}` };
  },
};

const salesforceAdapter: ProviderAdapter = {
  provider: 'SALESFORCE',
  validateCredentials: (c) => reqFields(c, ['accessToken', 'baseUrl']),
  async testConnection(c) {
    const check = this.validateCredentials(c);
    if (!check.valid) return { ok: false, latencyMs: 0, error: check.reason };
    const start = Date.now();
    const base = c.baseUrl.replace(/\/$/, '');
    const res = await resilientFetchJson(`${base}/services/data/v60.0/limits`, {
      provider: 'SALESFORCE',
      headers: { Authorization: `Bearer ${c.accessToken}` },
    });
    return res.ok
      ? { ok: true, latencyMs: Date.now() - start, accountName: base }
      : { ok: false, latencyMs: Date.now() - start, error: `Salesforce HTTP ${res.status}` };
  },
};

const pipedriveAdapter: ProviderAdapter = {
  provider: 'PIPEDRIVE',
  validateCredentials: (c) => reqFields(c, ['apiKey']),
  async testConnection(c) {
    const check = this.validateCredentials(c);
    if (!check.valid) return { ok: false, latencyMs: 0, error: check.reason };
    const start = Date.now();
    const res = await resilientFetchJson(
      `https://api.pipedrive.com/v1/users/me?api_token=${encodeURIComponent(c.apiKey)}`,
      { provider: 'PIPEDRIVE' }
    );
    return res.ok
      ? { ok: true, latencyMs: Date.now() - start, accountName: 'Pipedrive Account' }
      : { ok: false, latencyMs: Date.now() - start, error: `Pipedrive HTTP ${res.status}` };
  },
  async listContacts(c, limit = 25): Promise<NormalizedContactRecord[]> {
    const res = await resilientFetchJson(
      `https://api.pipedrive.com/v1/persons?limit=${limit}&api_token=${encodeURIComponent(c.apiKey)}`,
      { provider: 'PIPEDRIVE' }
    );
    if (!res.ok) throw new Error(`Pipedrive persons failed (${res.status})`);
    return asArray(res.data).map((p) => ({
      externalId: String(p.id ?? ''),
      firstName: String(p.first_name ?? p.name ?? ''),
      lastName: p.last_name ? String(p.last_name) : undefined,
      email: Array.isArray(p.email) && p.email[0]?.value ? String(p.email[0].value).toLowerCase() : undefined,
      phone: Array.isArray(p.phone) && p.phone[0]?.value ? String(p.phone[0].value) : undefined,
      source: 'pipedrive',
    }));
  },
};

const closeAdapter: ProviderAdapter = {
  provider: 'CLOSE',
  validateCredentials: (c) => reqFields(c, ['apiKey']),
  async testConnection(c) {
    const check = this.validateCredentials(c);
    if (!check.valid) return { ok: false, latencyMs: 0, error: check.reason };
    const start = Date.now();
    const basic = Buffer.from(`${c.apiKey}:`).toString('base64');
    const res = await resilientFetchJson<{ email?: string; first_name?: string }>('https://api.close.com/api/v1/me/', {
      provider: 'CLOSE',
      headers: { Authorization: `Basic ${basic}` },
    });
    return res.ok
      ? { ok: true, latencyMs: Date.now() - start, accountEmail: res.data?.email, accountName: res.data?.first_name || 'Close CRM' }
      : { ok: false, latencyMs: Date.now() - start, error: `Close CRM HTTP ${res.status}` };
  },
  async listContacts(c, limit = 25): Promise<NormalizedContactRecord[]> {
    const basic = Buffer.from(`${c.apiKey}:`).toString('base64');
    const res = await resilientFetchJson(`https://api.close.com/api/v1/contact/?_limit=${limit}`, {
      provider: 'CLOSE',
      headers: { Authorization: `Basic ${basic}` },
    });
    if (!res.ok) throw new Error(`Close contacts failed (${res.status})`);
    return asArray(res.data).map((item) => ({
      externalId: String(item.id ?? ''),
      firstName: String(item.name ?? ''),
      jobTitle: item.title ? String(item.title) : undefined,
      email: Array.isArray(item.emails) && item.emails[0]?.email ? String(item.emails[0].email).toLowerCase() : undefined,
      source: 'close',
    }));
  },
};

const attioAdapter: ProviderAdapter = {
  provider: 'ATTIO',
  validateCredentials: (c) => reqFields(c, ['apiKey']),
  async testConnection(c) {
    const check = this.validateCredentials(c);
    if (!check.valid) return { ok: false, latencyMs: 0, error: check.reason };
    const start = Date.now();
    const res = await resilientFetchJson<{ workspace_name?: string }>('https://api.attio.com/v2/self', {
      provider: 'ATTIO',
      headers: { Authorization: `Bearer ${c.apiKey}` },
    });
    return res.ok
      ? { ok: true, latencyMs: Date.now() - start, accountName: res.data?.workspace_name || 'Attio Workspace' }
      : { ok: false, latencyMs: Date.now() - start, error: `Attio HTTP ${res.status}` };
  },
};

const ghlAdapter: ProviderAdapter = {
  provider: 'GOHIGHLEVEL',
  validateCredentials: (c) => reqFields(c, ['apiKey']),
  async testConnection(c) {
    const check = this.validateCredentials(c);
    if (!check.valid) return { ok: false, latencyMs: 0, error: check.reason };
    const start = Date.now();
    const url = c.baseUrl
      ? `https://services.leadconnectorhq.com/locations/${encodeURIComponent(c.baseUrl)}`
      : 'https://services.leadconnectorhq.com/contacts/?limit=1';
    const res = await resilientFetchJson(url, {
      provider: 'GOHIGHLEVEL',
      headers: { Authorization: `Bearer ${c.apiKey}`, Version: '2021-07-28' },
    });
    return res.ok
      ? { ok: true, latencyMs: Date.now() - start, accountName: 'GoHighLevel Location' }
      : { ok: false, latencyMs: Date.now() - start, error: `GoHighLevel HTTP ${res.status}` };
  },
};

// ============================================================================
// TIER 4 — CALENDAR & SLACK
// ============================================================================

const googleCalendarAdapter: ProviderAdapter = {
  provider: 'GOOGLE_CALENDAR',
  validateCredentials: (c) => reqFields(c, ['accessToken']),
  async testConnection(c) {
    const check = this.validateCredentials(c);
    if (!check.valid) return { ok: false, latencyMs: 0, error: check.reason };
    const start = Date.now();
    const res = await resilientFetchJson(
      'https://www.googleapis.com/calendar/v3/users/me/calendarList?maxResults=1',
      { provider: 'GOOGLE_CALENDAR', headers: { Authorization: `Bearer ${c.accessToken}` } }
    );
    return res.ok
      ? { ok: true, latencyMs: Date.now() - start, accountName: 'Google Calendar' }
      : { ok: false, latencyMs: Date.now() - start, error: `Google Calendar HTTP ${res.status}` };
  },
  async listAvailability(c, range): Promise<AvailabilitySlot[]> {
    const res = await resilientFetchJson<{ calendars?: { primary?: { busy?: Array<{ start: string; end: string }> } } }>(
      'https://www.googleapis.com/calendar/v3/freeBusy',
      {
        provider: 'GOOGLE_CALENDAR',
        method: 'POST',
        headers: { Authorization: `Bearer ${c.accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          timeMin: range.startIso,
          timeMax: range.endIso,
          timeZone: range.timezone ?? 'UTC',
          items: [{ id: 'primary' }],
        }),
      }
    );
    if (!res.ok) throw new Error(`Google Calendar freeBusy failed (${res.status})`);
    const busy = res.data?.calendars?.primary?.busy ?? [];
    return busy.map((b) => ({ start: b.start, end: b.end, available: false }));
  },
  async createCalendarEvent(c, input: BookMeetingInput) {
    const res = await resilientFetchJson<{ id?: string; hangoutLink?: string; htmlLink?: string }>(
      'https://www.googleapis.com/calendar/v3/calendars/primary/events',
      {
        provider: 'GOOGLE_CALENDAR',
        method: 'POST',
        headers: { Authorization: `Bearer ${c.accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          summary: input.title,
          description: input.description,
          start: { dateTime: input.startIso, timeZone: input.timezone },
          end: { dateTime: input.endIso, timeZone: input.timezone },
          attendees: [{ email: input.attendeeEmail }],
        }),
      }
    );
    return res.ok
      ? { ok: true, externalEventId: res.data?.id, meetingUrl: res.data?.hangoutLink ?? res.data?.htmlLink }
      : { ok: false, error: `Google Calendar event creation HTTP ${res.status}` };
  },
};

const microsoftCalendarAdapter: ProviderAdapter = {
  provider: 'MICROSOFT_CALENDAR',
  validateCredentials: (c) => reqFields(c, ['accessToken']),
  async testConnection(c) {
    const check = this.validateCredentials(c);
    if (!check.valid) return { ok: false, latencyMs: 0, error: check.reason };
    const start = Date.now();
    const res = await resilientFetchJson('https://graph.microsoft.com/v1.0/me/calendar', {
      provider: 'MICROSOFT_CALENDAR',
      headers: { Authorization: `Bearer ${c.accessToken}` },
    });
    return res.ok
      ? { ok: true, latencyMs: Date.now() - start, accountName: 'Microsoft 365 Calendar' }
      : { ok: false, latencyMs: Date.now() - start, error: `Microsoft Calendar HTTP ${res.status}` };
  },
  async createCalendarEvent(c, input: BookMeetingInput) {
    const res = await resilientFetchJson<{ id?: string; webLink?: string }>(
      'https://graph.microsoft.com/v1.0/me/events',
      {
        provider: 'MICROSOFT_CALENDAR',
        method: 'POST',
        headers: { Authorization: `Bearer ${c.accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          subject: input.title,
          body: { contentType: 'Text', content: input.description ?? '' },
          start: { dateTime: input.startIso, timeZone: input.timezone },
          end: { dateTime: input.endIso, timeZone: input.timezone },
          attendees: [{ emailAddress: { address: input.attendeeEmail }, type: 'required' }],
        }),
      }
    );
    return res.ok
      ? { ok: true, externalEventId: res.data?.id, meetingUrl: res.data?.webLink }
      : { ok: false, error: `Microsoft Calendar event HTTP ${res.status}` };
  },
};

const calendlyAdapter: ProviderAdapter = {
  provider: 'CALENDLY',
  validateCredentials: (c) => reqFields(c, ['apiKey']),
  async testConnection(c) {
    const check = this.validateCredentials(c);
    if (!check.valid) return { ok: false, latencyMs: 0, error: check.reason };
    const start = Date.now();
    const res = await resilientFetchJson<{ resource?: { email?: string; name?: string } }>(
      'https://api.calendly.com/users/me',
      { provider: 'CALENDLY', headers: { Authorization: `Bearer ${c.apiKey}` } }
    );
    return res.ok
      ? { ok: true, latencyMs: Date.now() - start, accountName: res.data?.resource?.name || 'Calendly User', accountEmail: res.data?.resource?.email }
      : { ok: false, latencyMs: Date.now() - start, error: `Calendly HTTP ${res.status}` };
  },
  parseWebhook: (p) => defaultWebhookParser(p, 'webhook'),
};

const calComAdapter: ProviderAdapter = {
  provider: 'CAL_COM',
  validateCredentials: (c) => reqFields(c, ['apiKey']),
  async testConnection(c) {
    const check = this.validateCredentials(c);
    if (!check.valid) return { ok: false, latencyMs: 0, error: check.reason };
    const start = Date.now();
    const res = await resilientFetchJson<{ user?: { email?: string; name?: string } }>(
      `https://api.cal.com/v1/me?apiKey=${encodeURIComponent(c.apiKey)}`,
      { provider: 'CAL_COM' }
    );
    return res.ok
      ? { ok: true, latencyMs: Date.now() - start, accountName: res.data?.user?.name || 'Cal.com Account', accountEmail: res.data?.user?.email }
      : { ok: false, latencyMs: Date.now() - start, error: `Cal.com HTTP ${res.status}` };
  },
  parseWebhook: (p) => defaultWebhookParser(p, 'webhook'),
};

const slackAdapter: ProviderAdapter = {
  provider: 'SLACK',
  validateCredentials: (c) =>
    c.botToken || c.accessToken || c.apiKey
      ? { valid: true, missingFields: [] }
      : { valid: false, missingFields: ['botToken'], reason: 'Missing Slack botToken' },
  async testConnection(c) {
    const token = c.botToken || c.accessToken || c.apiKey || '';
    if (!token) return { ok: false, latencyMs: 0, error: 'Missing Slack botToken' };
    const start = Date.now();
    const res = await resilientFetchJson<{ ok?: boolean; team?: string; error?: string }>(
      'https://slack.com/api/auth.test',
      { provider: 'SLACK', method: 'POST', headers: { Authorization: `Bearer ${token}` } }
    );
    return res.data?.ok
      ? { ok: true, latencyMs: Date.now() - start, accountName: res.data.team }
      : { ok: false, latencyMs: Date.now() - start, error: res.data?.error ?? `Slack HTTP ${res.status}` };
  },
};

// ============================================================================
// TIER 5 — RESEARCH, ENRICHMENT & AUTOMATION
// ============================================================================

const firecrawlAdapter: ProviderAdapter = {
  provider: 'FIRECRAWL',
  validateCredentials: (c) => reqFields(c, ['apiKey']),
  async testConnection(c) {
    const check = this.validateCredentials(c);
    if (!check.valid) return { ok: false, latencyMs: 0, error: check.reason };
    const start = Date.now();
    const res = await resilientFetchJson('https://api.firecrawl.dev/v1/team/credit-usage', {
      provider: 'FIRECRAWL',
      headers: { Authorization: `Bearer ${c.apiKey}` },
    });
    return res.ok
      ? { ok: true, latencyMs: Date.now() - start, accountName: 'Firecrawl Account' }
      : { ok: false, latencyMs: Date.now() - start, error: `Firecrawl HTTP ${res.status}` };
  },
};

const n8nAdapter: ProviderAdapter = {
  provider: 'N8N',
  validateCredentials: (c) => reqFields(c, ['baseUrl', 'apiKey']),
  async testConnection(c) {
    const check = this.validateCredentials(c);
    if (!check.valid) return { ok: false, latencyMs: 0, error: check.reason };
    const start = Date.now();
    const base = c.baseUrl.replace(/\/$/, '');
    const res = await resilientFetchJson(`${base}/api/v1/workflows?limit=1`, {
      provider: 'N8N',
      headers: { 'X-N8N-API-KEY': c.apiKey },
    });
    return res.ok
      ? { ok: true, latencyMs: Date.now() - start, accountName: base }
      : { ok: false, latencyMs: Date.now() - start, error: `n8n HTTP ${res.status}` };
  },
};

const whatsappAdapter: ProviderAdapter = {
  provider: 'WHATSAPP_BUSINESS',
  validateCredentials: (c) => reqFields(c, ['accessToken', 'phoneNumberId']),
  async testConnection(c) {
    const check = this.validateCredentials(c);
    if (!check.valid) return { ok: false, latencyMs: 0, error: check.reason };
    const start = Date.now();
    const res = await resilientFetchJson(
      `https://graph.facebook.com/v21.0/${encodeURIComponent(c.phoneNumberId)}`,
      { provider: 'WHATSAPP_BUSINESS', headers: { Authorization: `Bearer ${c.accessToken}` } }
    );
    return res.ok
      ? { ok: true, latencyMs: Date.now() - start, externalAccountId: c.phoneNumberId }
      : { ok: false, latencyMs: Date.now() - start, error: `Meta Cloud API HTTP ${res.status}` };
  },
  parseWebhook: (p) => defaultWebhookParser(p, 'whatsapp'),
};

const airscaleAdapter: ProviderAdapter = {
  provider: 'AIRSCALE',
  validateCredentials: (c) => reqFields(c, ['apiKey']),
  async testConnection(c) {
    const check = this.validateCredentials(c);
    if (!check.valid) return { ok: false, latencyMs: 0, error: check.reason };
    const start = Date.now();
    const res = await resilientFetchJson('https://api.airscale.io/v1/credits', {
      provider: 'AIRSCALE',
      headers: { Authorization: `Bearer ${c.apiKey}` },
    });
    return res.ok
      ? { ok: true, latencyMs: Date.now() - start, accountName: 'Airscale Workspace' }
      : { ok: false, latencyMs: Date.now() - start, error: `Airscale HTTP ${res.status}` };
  },
};

const linkedinPartnerAdapter: ProviderAdapter = {
  provider: 'LINKEDIN_PARTNER',
  validateCredentials: () => ({
    valid: false,
    missingFields: ['partnerOAuth'],
    reason: 'LinkedIn official messaging requires approved LinkedIn Partner Program OAuth credentials.',
  }),
  async testConnection(): Promise<ConnectionTestResult> {
    return {
      ok: false,
      latencyMs: 0,
      error:
        'LinkedIn direct messaging requires official LinkedIn Partner Program OAuth credentials. Unauthorized scraping or session cookies are blocked by policy.',
    };
  },
};

const ADAPTERS: Record<string, ProviderAdapter> = {
  GMAIL: gmailAdapter,
  OUTLOOK: outlookAdapter,
  SMARTLEAD: smartleadAdapter,
  INSTANTLY: instantlyAdapter,
  LEMLIST: lemlistAdapter,
  EMAIL_BISON: emailBisonAdapter,
  PLUSVIBE: plusvibeAdapter,
  HEYREACH: heyreachAdapter,
  EXPANDI: expandiAdapter,
  AIMFOX: aimfoxAdapter,
  GETSALES: getsalesAdapter,
  LINKEDIN_PARTNER: linkedinPartnerAdapter,
  HUBSPOT: hubspotAdapter,
  SALESFORCE: salesforceAdapter,
  PIPEDRIVE: pipedriveAdapter,
  CLOSE: closeAdapter,
  ATTIO: attioAdapter,
  GOHIGHLEVEL: ghlAdapter,
  GOOGLE_CALENDAR: googleCalendarAdapter,
  MICROSOFT_CALENDAR: microsoftCalendarAdapter,
  CALENDLY: calendlyAdapter,
  CAL_COM: calComAdapter,
  SLACK: slackAdapter,
  FIRECRAWL: firecrawlAdapter,
  N8N: n8nAdapter,
  WHATSAPP_BUSINESS: whatsappAdapter,
  AIRSCALE: airscaleAdapter,
};

export function getProviderAdapter(provider: string): ProviderAdapter | undefined {
  return ADAPTERS[provider.toUpperCase()];
}

export function listSupportedAdapters(): string[] {
  return Object.keys(ADAPTERS);
}
