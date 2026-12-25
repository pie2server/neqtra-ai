import crypto from 'node:crypto';

export type IntegrationCategory =
  | 'email'
  | 'outreach'
  | 'messaging'
  | 'crm'
  | 'calendar'
  | 'automation'
  | 'webhooks';

export type AuthMethod = 'oauth2' | 'api_key' | 'webhook_secret' | 'smtp';

/** One box in the "paste your key" form. */
export interface CredentialField {
  key: string;
  label: string;
  placeholder?: string;
  secret?: boolean;
}

export interface ProviderCapabilityMeta {
  provider: string;
  name: string;
  category: IntegrationCategory;
  description: string;
  authMethod: AuthMethod;
  requiredEnvVars: string[];
  /** Present when the provider can also be connected by pasting a key. */
  credentialFields?: CredentialField[];
  /** Page where the user creates that key. */
  keyUrl?: string;
  capabilities: {
    syncMessages?: boolean;
    sendMessages?: boolean;
    webhooks?: boolean;
    crmSync?: boolean;
    calendarBooking?: boolean;
    notifications?: boolean;
  };
  limitations?: string;
  setupInstructions: string;
}

export interface ConnectionTestResult {
  ok: boolean;
  accountEmail?: string;
  accountName?: string;
  externalAccountId?: string;
  latencyMs: number;
  error?: string;
  metadata?: Record<string, unknown>;
}

/** Who wrote a LinkedIn message. LinkedIn does not reveal their email address. */
export interface LinkedInPerson {
  profileUrl?: string;
  firstName: string;
  lastName?: string;
  company?: string;
  jobTitle?: string;
}

export interface NormalizedEmailMessage {
  externalMessageId: string;
  externalThreadId: string;
  rfcMessageId?: string;
  fromEmail: string;
  fromName?: string;
  toEmail: string;
  subject: string;
  bodyText: string;
  bodyHtml?: string;
  receivedAt: string;
  labels?: string[];
  /** Where the provider filed it. 'other' covers folders with no Neqtra equivalent. */
  providerFolder?: 'spam' | 'trash' | 'promotions' | 'other';
  isOutbound?: boolean;
  isDraft?: boolean;
  isUnread?: boolean;
  isArchived?: boolean;
  /** Mailing-list headers present (List-Unsubscribe, List-Id, Precedence: bulk). */
  isBulk?: boolean;
  /** Sent by a machine (auto-responder, bounce, notification), so it must never be auto-answered. */
  isAutomated?: boolean;
  /** Receiving server reported a DMARC failure. */
  authFailed?: boolean;
  /** Set when this is a LinkedIn message, which has no addresses and no subject. */
  linkedIn?: LinkedInPerson;
}

type HeaderLookup = (name: string) => string;

export function readMailHeaders(
  hdr: HeaderLookup
): Pick<NormalizedEmailMessage, 'isBulk' | 'isAutomated' | 'authFailed'> {
  return {
    isBulk:
      Boolean(hdr('List-Unsubscribe') || hdr('List-Id')) || /bulk|list/i.test(hdr('Precedence')),
    isAutomated:
      /^\s*auto-/i.test(hdr('Auto-Submitted')) ||
      /auto_reply|bulk|junk|list/i.test(hdr('Precedence')) ||
      Boolean(hdr('X-Autoreply') || hdr('X-Autorespond') || hdr('X-Failed-Recipients')),
    authFailed: /\bdmarc=fail\b/i.test(hdr('Authentication-Results')),
  };
}

/** "Jane Doe <jane@x.com>, bob@y.com" → "jane@x.com" */
export function firstAddress(header: string): string {
  return (/[^\s<>",;]+@[^\s<>",;]+/.exec(header)?.[0] ?? '').toLowerCase();
}

export interface SendEmailInput {
  accessToken: string;
  fromEmail?: string;
  senderEmail?: string;
  to: string;
  cc?: string[];
  bcc?: string[];
  subject: string;
  bodyText: string;
  bodyHtml?: string;
  threadId?: string;
  /** Outlook: provider id of the message being answered. */
  replyToMessageId?: string;
  /** Marks the email as machine-written so other auto-responders don't answer it. */
  automated?: boolean;
  inReplyTo?: string;
  references?: string;
  campaignId?: string;
  emailStatsId?: string;
  replyToUuid?: string;
  contactId?: string;
  replyToActivityId?: string;
  sendUserId?: string;
  idempotencyKey?: string;
}

export interface AvailabilitySlot {
  start: string;
  end: string;
  available: boolean;
}

export interface BookMeetingInput {
  accessToken?: string;
  apiKey?: string;
  calendarId?: string;
  title: string;
  description?: string;
  startIso: string;
  endIso: string;
  timezone: string;
  attendeeEmail: string;
}

/**
 * Generates OAuth 2.0 PKCE code_verifier & S256 code_challenge.
 */
export function generatePkcePair(): { codeVerifier: string; codeChallenge: string } {
  const codeVerifier = crypto.randomBytes(32).toString('base64url');
  const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');
  return { codeVerifier, codeChallenge };
}

/**
 * Signs an outgoing webhook payload with HMAC-SHA256 + timestamp for replay protection.
 */
export function signWebhookPayload(
  payloadString: string,
  secret: string,
  timestampSec = Math.floor(Date.now() / 1000)
): { signatureHeader: string; timestamp: string } {
  const signedPayload = `${timestampSec}.${payloadString}`;
  const hmac = crypto.createHmac('sha256', secret).update(signedPayload).digest('hex');
  return {
    timestamp: String(timestampSec),
    signatureHeader: `t=${timestampSec},v1=${hmac}`,
  };
}

/**
 * Verifies an incoming webhook HMAC-SHA256 signature with configurable replay window (default 5 min).
 */
export function verifyWebhookSignature(
  payloadString: string,
  signatureHeader: string,
  secret: string,
  toleranceSeconds = 300
): { valid: boolean; reason?: string } {
  const parts = Object.fromEntries(
    signatureHeader.split(',').map((kv) => {
      const [k, v] = kv.trim().split('=');
      return [k, v];
    })
  );
  const ts = Number(parts.t);
  const sig = parts.v1;
  if (!Number.isFinite(ts) || !sig) {
    return { valid: false, reason: 'Malformed signature header' };
  }
  const nowSec = Math.floor(Date.now() / 1000);
  if (Math.abs(nowSec - ts) > toleranceSeconds) {
    return { valid: false, reason: 'Webhook timestamp outside replay protection window' };
  }
  const expected = crypto
    .createHmac('sha256', secret)
    .update(`${ts}.${payloadString}`)
    .digest('hex');

  const expectedBuf = Buffer.from(expected, 'hex');
  const actualBuf = Buffer.from(sig, 'hex');
  if (expectedBuf.length !== actualBuf.length) {
    return { valid: false, reason: 'Signature length mismatch' };
  }
  const ok = crypto.timingSafeEqual(expectedBuf, actualBuf);
  return ok ? { valid: true } : { valid: false, reason: 'Invalid HMAC signature' };
}

/**
 * Verifies inbound integration webhooks across supported provider signature schemes
 * using timing-safe comparisons over exact raw HTTP request bytes and replay windows.
 */
export function verifyProviderInboundWebhookSignature(input: {
  provider: string;
  rawBody: Buffer | string;
  headers: Record<string, string | string[] | undefined>;
  secret: string;
  toleranceSeconds?: number;
}): { valid: boolean; scheme: string; reason?: string } {
  const tolerance = input.toleranceSeconds ?? 300;
  const rawStr = Buffer.isBuffer(input.rawBody) ? input.rawBody.toString('utf8') : input.rawBody;
  const getHdr = (name: string): string | undefined => {
    const val = input.headers[name.toLowerCase()];
    return Array.isArray(val) ? val[0] : typeof val === 'string' ? val : undefined;
  };

  // 1. Standard Neqtra t=<ts>,v1=<hex> signature (supported across custom/generic providers)
  const neqtraSig = getHdr('x-neqtra-signature');
  if (neqtraSig) {
    const res = verifyWebhookSignature(rawStr, neqtraSig, input.secret, tolerance);
    return { ...res, scheme: 'neqtra-v1' };
  }

  const provider = input.provider.toUpperCase();

  // 2. Slack signing scheme: X-Slack-Signature: v0=<hex> + X-Slack-Request-Timestamp
  if (provider === 'SLACK') {
    const slackSig = getHdr('x-slack-signature');
    const slackTs = getHdr('x-slack-request-timestamp');
    if (!slackSig || !slackTs) {
      return { valid: false, scheme: 'slack-v0', reason: 'Missing X-Slack-Signature or X-Slack-Request-Timestamp' };
    }
    const tsNum = Number(slackTs);
    if (!Number.isFinite(tsNum) || Math.abs(Math.floor(Date.now() / 1000) - tsNum) > tolerance) {
      return { valid: false, scheme: 'slack-v0', reason: 'Slack timestamp outside replay protection window' };
    }
    const base = `v0:${slackTs}:${rawStr}`;
    const expected = `v0=${crypto.createHmac('sha256', input.secret).update(base).digest('hex')}`;
    const a = Buffer.from(expected, 'utf8');
    const b = Buffer.from(slackSig.trim(), 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return { valid: false, scheme: 'slack-v0', reason: 'Invalid Slack v0 signature' };
    }
    return { valid: true, scheme: 'slack-v0' };
  }

  // 3. HubSpot signature scheme: X-HubSpot-Signature (v2/v1) or X-HubSpot-Signature-v3 + Timestamp
  if (provider === 'HUBSPOT') {
    const hsTs = getHdr('x-hubspot-request-timestamp');
    const hsSigV3 = getHdr('x-hubspot-signature-v3');
    const hsSig = getHdr('x-hubspot-signature');
    if (hsSigV3 && hsTs) {
      const tsNum = Number(hsTs);
      const tsSec = tsNum > 1e12 ? Math.floor(tsNum / 1000) : tsNum;
      if (!Number.isFinite(tsSec) || Math.abs(Math.floor(Date.now() / 1000) - tsSec) > tolerance) {
        return { valid: false, scheme: 'hubspot-v3', reason: 'HubSpot timestamp outside replay protection window' };
      }
      const expectedB64 = crypto
        .createHmac('sha256', input.secret)
        .update(`${rawStr}${hsTs}`)
        .digest('base64');
      const a = Buffer.from(expectedB64, 'utf8');
      const b = Buffer.from(hsSigV3.trim(), 'utf8');
      return a.length === b.length && crypto.timingSafeEqual(a, b)
        ? { valid: true, scheme: 'hubspot-v3' }
        : { valid: false, scheme: 'hubspot-v3', reason: 'Invalid HubSpot v3 signature' };
    }
    if (hsSig) {
      const expectedHex = crypto.createHash('sha256').update(`${input.secret}${rawStr}`).digest('hex');
      const a = Buffer.from(expectedHex, 'hex');
      const b = Buffer.from(hsSig.trim(), 'hex');
      return a.length > 0 && a.length === b.length && crypto.timingSafeEqual(a, b)
        ? { valid: true, scheme: 'hubspot-sha256' }
        : { valid: false, scheme: 'hubspot-sha256', reason: 'Invalid HubSpot signature' };
    }
  }

  // 4. Meta / WhatsApp / Standard sha256=<hex> headers (X-Hub-Signature-256, X-Webhook-Signature, X-Signature-256)
  const shaSig = getHdr('x-hub-signature-256') ?? getHdr('x-webhook-signature') ?? getHdr('x-signature-256');
  if (shaSig) {
    const optionalTs = getHdr('x-webhook-timestamp');
    if (optionalTs) {
      const tsNum = Number(optionalTs);
      if (!Number.isFinite(tsNum) || Math.abs(Math.floor(Date.now() / 1000) - tsNum) > tolerance) {
        return { valid: false, scheme: 'hmac-sha256', reason: 'Webhook timestamp outside replay protection window' };
      }
    }
    const cleanHex = shaSig.trim().replace(/^sha256=/i, '');
    const expectedHex = crypto.createHmac('sha256', input.secret).update(input.rawBody).digest('hex');
    const a = Buffer.from(expectedHex, 'hex');
    const b = Buffer.from(cleanHex, 'hex');
    if (a.length > 0 && a.length === b.length && crypto.timingSafeEqual(a, b)) {
      return { valid: true, scheme: 'hmac-sha256' };
    }
    return { valid: false, scheme: 'hmac-sha256', reason: 'Invalid HMAC-SHA256 webhook signature' };
  }

  return {
    valid: false,
    scheme: 'none',
    reason: 'Missing webhook authentication signature header',
  };
}

/**
 * Resolves CRM bidirectional sync conflicts cleanly without silent overwrites.
 */
export function resolveCrmConflict<T extends Record<string, unknown>>(input: {
  policy: 'NEQTRA_WINS' | 'EXTERNAL_WINS' | 'LATEST_WINS' | 'MANUAL';
  internalRecord: T;
  externalRecord: T;
  internalUpdatedAt: Date;
  externalUpdatedAt: Date;
}): { winner: 'internal' | 'external' | 'manual'; resolved?: T } {
  if (input.policy === 'NEQTRA_WINS') {
    return { winner: 'internal', resolved: input.internalRecord };
  }
  if (input.policy === 'EXTERNAL_WINS') {
    return { winner: 'external', resolved: input.externalRecord };
  }
  if (input.policy === 'LATEST_WINS') {
    return input.internalUpdatedAt >= input.externalUpdatedAt
      ? { winner: 'internal', resolved: input.internalRecord }
      : { winner: 'external', resolved: input.externalRecord };
  }
  return { winner: 'manual' };
}
