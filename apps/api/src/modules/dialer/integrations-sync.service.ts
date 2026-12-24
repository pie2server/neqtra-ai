import { createContact } from '../../lib/contacts.js';
import { prisma, type Prisma } from '@neqtra/database';
import { decryptSecret, NotFoundError } from '@neqtra/shared';
import { signWebhookPayload } from '@neqtra/integrations';
import { env } from '../../config/env.js';
import { resolveFreshOAuthAccessToken } from '../../lib/oauth-refresh.js';
import { realtimeBus } from '../../lib/realtime.js';
import { safeFetchExternalUrl } from '../../lib/ssrf.js';

export const DIALER_WEBHOOK_EVENTS = [
  'call.started',
  'call.answered',
  'call.completed',
  'call.failed',
  'call.transcribed',
  'call.analyzed',
  'lead.qualified',
  'lead.opted_out',
  'meeting.booked',
  'callback.scheduled',
] as const;

export type DialerWebhookEventType = (typeof DIALER_WEBHOOK_EVENTS)[number];

export interface DialerWebhookEnvelope {
  id: string;
  event: string;
  organizationId: string;
  workspaceId: string;
  timestamp: string;
  data: Record<string, unknown>;
}

/**
 * Pure builder for signed n8n / outbound Smart Dialer webhook payloads.
 * Never includes raw API keys, SIP passwords, or permanent public recording URLs.
 */
export function buildDialerWebhookEnvelope(params: {
  event: string;
  idempotencyKey: string;
  organizationId: string;
  workspaceId: string;
  data: Record<string, unknown>;
  now?: Date;
}): DialerWebhookEnvelope {
  return {
    id: params.idempotencyKey,
    event: params.event,
    organizationId: params.organizationId,
    workspaceId: params.workspaceId,
    timestamp: (params.now ?? new Date()).toISOString(),
    data: params.data,
  };
}

/**
 * Formats a concise human-readable Unified Inbox message body for a PHONE channel call activity.
 * Never exposes public recording URLs.
 */
export function buildPhoneMessageBody(input: {
  direction: string;
  mode: string;
  fromNumber: string;
  toNumber: string;
  status: string;
  durationSec: number;
  disposition?: string | null;
  dispositionNotes?: string | null;
  hasRecording?: boolean;
  hasTranscript?: boolean;
  summaryText?: string | null;
  detectedIntent?: string | null;
}): string {
  const arrow = input.direction === 'INBOUND' ? '←' : '→';
  const lines = [
    `${input.direction} CALL (${input.mode}) · ${input.status}`,
    `${input.fromNumber} ${arrow} ${input.toNumber} · ${input.durationSec}s`,
  ];
  if (input.disposition) {
    lines.push(`Disposition: ${input.disposition.replace(/_/g, ' ')}`);
  }
  if (input.dispositionNotes?.trim()) {
    lines.push(`Notes: ${input.dispositionNotes.trim()}`);
  }
  const artifacts: string[] = [];
  if (input.hasRecording) artifacts.push('Private recording available');
  if (input.hasTranscript) artifacts.push('Transcript available');
  if (artifacts.length > 0) {
    lines.push(artifacts.join(' · '));
  }
  if (input.summaryText?.trim()) {
    const intentTag = input.detectedIntent ? ` [${input.detectedIntent}]` : '';
    lines.push(`AI Summary${intentTag}: ${input.summaryText.trim()}`);
  }
  return lines.join('\n');
}

/**
 * Pure builder for HubSpot CRM v3 Calls object payload.
 * Maps NEQTRA CallLifecycleStatus to HubSpot hs_call_status values.
 */
export function buildHubSpotCallPayload(input: {
  direction: 'INBOUND' | 'OUTBOUND';
  mode: string;
  fromNumber: string;
  toNumber: string;
  status: string;
  durationSec: number;
  startedAt: Date;
  disposition?: string | null;
  dispositionNotes?: string | null;
  summaryText?: string | null;
  hubspotContactId?: string | null;
}) {
  const hsStatusMap: Record<string, string> = {
    COMPLETED: 'COMPLETED',
    BUSY: 'BUSY',
    NO_ANSWER: 'NO_ANSWER',
    FAILED: 'FAILED',
    CANCELLED: 'CANCELED',
    REJECTED: 'NO_ANSWER',
    OPTED_OUT: 'COMPLETED',
    RINGING: 'RINGING',
    IN_PROGRESS: 'IN_PROGRESS',
    ANSWERED: 'IN_PROGRESS',
  };

  const bodyLines = [
    `NEQTRA AI Smart Dialer (${input.mode})`,
    `From: ${input.fromNumber} | To: ${input.toNumber}`,
    `Status: ${input.status}`,
    input.disposition ? `Disposition: ${input.disposition.replace(/_/g, ' ')}` : null,
    input.dispositionNotes ? `SDR Notes: ${input.dispositionNotes}` : null,
    input.summaryText ? `AI Summary (inferred): ${input.summaryText}` : null,
  ].filter(Boolean);

  const payload: {
    properties: Record<string, string>;
    associations?: Array<{
      to: { id: string };
      types: Array<{ associationCategory: string; associationTypeId: number }>;
    }>;
  } = {
    properties: {
      hs_timestamp: input.startedAt.toISOString(),
      hs_call_title: `${input.direction === 'INBOUND' ? 'Inbound' : 'Outbound'} call (${input.toNumber})`,
      hs_call_body: bodyLines.join('\n'),
      hs_call_direction: input.direction,
      hs_call_duration: String(Math.max(0, input.durationSec) * 1000),
      hs_call_status: hsStatusMap[input.status] ?? 'CONNECTING',
      hs_call_from_number: input.fromNumber,
      hs_call_to_number: input.toNumber,
    },
  };

  if (input.hubspotContactId) {
    payload.associations = [
      {
        to: { id: input.hubspotContactId },
        types: [{ associationCategory: 'HUBSPOT_DEFINED', associationTypeId: 194 }],
      },
    ];
  }

  return payload;
}

/** Pure builder for GoHighLevel contact call activity note text. */
export function buildGhlCallNoteBody(input: {
  direction: 'INBOUND' | 'OUTBOUND';
  mode: string;
  fromNumber: string;
  toNumber: string;
  status: string;
  durationSec: number;
  disposition?: string | null;
  dispositionNotes?: string | null;
  summaryText?: string | null;
}): string {
  return [
    `[NEQTRA AI ${input.direction} CALL · ${input.mode}]`,
    `${input.fromNumber} → ${input.toNumber} · ${input.status} (${input.durationSec}s)`,
    input.disposition ? `Disposition: ${input.disposition.replace(/_/g, ' ')}` : null,
    input.dispositionNotes ? `Notes: ${input.dispositionNotes}` : null,
    input.summaryText ? `AI Summary (inferred): ${input.summaryText}` : null,
  ]
    .filter(Boolean)
    .join('\n');
}

function normalizeDigits(phone: string): string {
  return phone.replace(/\D/g, '');
}

/**
 * Syncs a persisted CallSession into the existing Unified Inbox using `channel: 'phone'`
 * and records an `ActivityEvent` on the linked Contact/Lead timeline.
 * Never invents fake emails when no matching CRM Contact exists.
 */
export async function syncCallToUnifiedInbox(params: {
  organizationId: string;
  workspaceId: string;
  callSessionId: string;
  actorUserId?: string | null;
}): Promise<
  | { synced: true; conversationId: string; messageId: string; contactId: string }
  | { synced: false; reason: 'no_matching_contact' }
> {
  const call = await prisma.callSession.findFirst({
    where: {
      id: params.callSessionId,
      organizationId: params.organizationId,
      workspaceId: params.workspaceId,
    },
    include: {
      recordings: { where: { deletedAt: null }, select: { id: true } },
      transcript: { select: { id: true } },
      summary: { select: { summaryText: true, detectedIntent: true } },
    },
  });
  if (!call) throw new NotFoundError('CallSession');

  const dialerLead = call.dialerLeadId
    ? await prisma.dialerLead.findFirst({
        where: { id: call.dialerLeadId, organizationId: params.organizationId },
      })
    : null;

  // Resolve real Contact strictly within organization + workspace
  let contact = call.contactId
    ? await prisma.contact.findFirst({
        where: {
          id: call.contactId,
          organizationId: params.organizationId,
          workspaceId: params.workspaceId,
          deletedAt: null,
        },
      })
    : null;

  if (!contact && dialerLead?.contactId) {
    contact = await prisma.contact.findFirst({
      where: {
        id: dialerLead.contactId,
        organizationId: params.organizationId,
        workspaceId: params.workspaceId,
        deletedAt: null,
      },
    });
  }

  if (!contact && dialerLead?.email) {
    contact = await prisma.contact.findFirst({
      where: {
        organizationId: params.organizationId,
        workspaceId: params.workspaceId,
        email: dialerLead.email.toLowerCase(),
        deletedAt: null,
      },
    });
  }

  if (!contact) {
    const targetDigits = normalizeDigits(call.direction === 'INBOUND' ? call.fromNumber : call.toNumber);
    if (targetDigits.length >= 7) {
      const candidates = await prisma.contact.findMany({
        where: {
          organizationId: params.organizationId,
          workspaceId: params.workspaceId,
          phone: { not: null },
          deletedAt: null,
        },
        take: 100,
      });
      contact =
        candidates.find((c) => {
          const d = normalizeDigits(c.phone ?? '');
          return d.length >= 7 && (d === targetDigits || d.endsWith(targetDigits.slice(-10)) || targetDigits.endsWith(d.slice(-10)));
        }) ?? null;
    }
  }

  if (!contact && dialerLead?.email) {
    contact = await createContact({
      organizationId: params.organizationId,
      workspaceId: params.workspaceId,
      firstName: dialerLead.firstName || 'Dialer Lead',
      lastName: dialerLead.lastName || null,
      email: dialerLead.email.toLowerCase(),
      phone: dialerLead.phoneE164,
      company: dialerLead.company,
      country: dialerLead.country,
      source: 'smart_dialer',
    });
  }

  if (!contact) {
    return { synced: false, reason: 'no_matching_contact' };
  }

  const externalThreadId = `phone:${contact.id}`;
  const existingConv = await prisma.conversation.findFirst({
    where: {
      organizationId: params.organizationId,
      workspaceId: params.workspaceId,
      channel: 'phone',
      externalThreadId,
    },
  });

  const isNewConversation = !existingConv;
  const occurredAt = call.endedAt ?? call.answeredAt ?? call.startedAt;
  const direction = call.direction === 'INBOUND' ? 'INBOUND' : 'OUTBOUND';

  const conversation = existingConv
    ? await prisma.conversation.update({
        where: { id: existingConv.id },
        data: {
          lastMessageAt: occurredAt,
          lastMessageDirection: direction,
          ...(direction === 'INBOUND' ? { unreadCount: { increment: 1 } } : {}),
        },
      })
    : await prisma.conversation.create({
        data: {
          organizationId: params.organizationId,
          workspaceId: params.workspaceId,
          contactId: contact.id,
          assignedToId: call.userId ?? null,
          channel: 'phone',
          externalThreadId,
          subject: `Phone Calls · ${call.direction === 'INBOUND' ? call.fromNumber : call.toNumber}`,
          status: 'OPEN',
          lastMessageAt: occurredAt,
          lastMessageDirection: direction,
          unreadCount: direction === 'INBOUND' ? 1 : 0,
        },
      });

  const bodyText = buildPhoneMessageBody({
    direction: call.direction,
    mode: call.mode,
    fromNumber: call.fromNumber,
    toNumber: call.toNumber,
    status: call.status,
    durationSec: call.durationSec,
    disposition: call.disposition,
    dispositionNotes: call.dispositionNotes,
    hasRecording: call.recordings.length > 0,
    hasTranscript: Boolean(call.transcript),
    summaryText: call.summary?.summaryText ?? null,
    detectedIntent: call.summary?.detectedIntent ?? null,
  });

  const idempotencyKey = `dialer_call:${call.id}`;
  const metadata = {
    channel: 'phone',
    callSessionId: call.id,
    callStatus: call.status,
    disposition: call.disposition,
    durationSec: call.durationSec,
    billableSec: call.billableSec,
    hasRecording: call.recordings.length > 0,
    hasTranscript: Boolean(call.transcript),
    detectedIntent: call.summary?.detectedIntent ?? null,
    mode: call.mode,
  } as Prisma.InputJsonValue;

  const existingMsg = await prisma.message.findUnique({ where: { idempotencyKey } });
  const message = existingMsg
    ? await prisma.message.update({
        where: { id: existingMsg.id },
        data: {
          bodyText,
          metadata,
          deliveryStatus: call.status === 'FAILED' ? 'FAILED' : 'SENT',
        },
      })
    : await prisma.message.create({
        data: {
          organizationId: params.organizationId,
          conversationId: conversation.id,
          senderType: direction === 'INBOUND' ? 'CONTACT' : call.mode === 'AI_VOICE' ? 'AI_AGENT' : 'HUMAN_AGENT',
          senderUserId: direction === 'OUTBOUND' ? (call.userId ?? null) : null,
          direction,
          recipientAddress: direction === 'OUTBOUND' ? call.toNumber : call.fromNumber,
          providerName: call.providerName,
          bodyText,
          deliveryStatus: call.status === 'FAILED' ? 'FAILED' : 'SENT',
          externalMessageId: call.id,
          idempotencyKey,
          metadata,
          sentAt: call.startedAt,
          receivedAt: direction === 'INBOUND' ? occurredAt : null,
        },
      });

  if (!existingMsg) {
    await prisma.activityEvent.create({
      data: {
        organizationId: params.organizationId,
        workspaceId: params.workspaceId,
        actorId: params.actorUserId ?? call.userId ?? null,
        contactId: contact.id,
        leadId: dialerLead?.leadId ?? null,
        conversationId: conversation.id,
        eventType: `call.${call.status.toLowerCase()}`,
        title: `${call.direction === 'INBOUND' ? 'Inbound' : 'Outbound'} call (${call.status})`,
        description: `${call.fromNumber} → ${call.toNumber} · ${call.durationSec}s${
          call.disposition ? ` · ${call.disposition.replace(/_/g, ' ')}` : ''
        }`,
        metadata: { callSessionId: call.id, mode: call.mode },
      },
    });
  }

  realtimeBus.emit(
    params.organizationId,
    isNewConversation ? 'conversation.created' : 'message.created',
    {
      conversationId: conversation.id,
      messageId: message.id,
      channel: 'phone',
      callSessionId: call.id,
    },
    params.workspaceId
  );

  return {
    synced: true,
    conversationId: conversation.id,
    messageId: message.id,
    contactId: contact.id,
  };
}

/**
 * Dispatches a signed, idempotent webhook event to every enabled `WebhookEndpoint`
 * subscribed to the event (or `*`). Compatible with n8n webhook nodes using `X-Neqtra-Signature`.
 * Includes bounded retry (up to 3 attempts) and persists `WebhookDelivery`.
 */
export async function dispatchDialerWebhookEvent(params: {
  organizationId: string;
  workspaceId: string;
  event: string;
  entityId: string;
  data: Record<string, unknown>;
  maxAttempts?: number;
  /** Other names under which endpoints may have subscribed to this event. */
  alsoNamed?: readonly string[];
  /** For a workflow step that calls the webhooks itself, whatever they subscribed to. */
  toAll?: boolean;
}): Promise<{
  event: string;
  matchedEndpoints: number;
  deliveries: Array<{
    endpointId: string;
    deliveryId?: string;
    success: boolean;
    skippedDuplicate?: boolean;
    statusCode: number | null;
    attempts: number;
  }>;
}> {
  const endpoints = await prisma.webhookEndpoint.findMany({
    where: {
      organizationId: params.organizationId,
      workspaceId: params.workspaceId,
      isEnabled: true,
      ...(params.toAll
        ? {}
        : { subscribedEvents: { hasSome: [params.event, '*', ...(params.alsoNamed ?? [])] } }),
    },
  });

  const maxAttempts = Math.min(3, Math.max(1, params.maxAttempts ?? 3));
  const deliveries: Array<{
    endpointId: string;
    deliveryId?: string;
    success: boolean;
    skippedDuplicate?: boolean;
    statusCode: number | null;
    attempts: number;
  }> = [];

  for (const endpoint of endpoints) {
    const idempotencyKey = `dialer:${endpoint.id}:${params.event}:${params.entityId}`;
    const existing = await prisma.webhookDelivery.findUnique({ where: { idempotencyKey } });
    if (existing?.success) {
      deliveries.push({
        endpointId: endpoint.id,
        deliveryId: existing.id,
        success: true,
        skippedDuplicate: true,
        statusCode: existing.statusCode,
        attempts: existing.attemptCount,
      });
      continue;
    }

    const secret = decryptSecret(endpoint.encryptedSecret, env.ENCRYPTION_KEY);
    const envelope = buildDialerWebhookEnvelope({
      event: params.event,
      idempotencyKey,
      organizationId: params.organizationId,
      workspaceId: params.workspaceId,
      data: params.data,
    });
    const payloadStr = JSON.stringify(envelope);
    const { signatureHeader } = signWebhookPayload(payloadStr, secret);

    let statusCode: number | null = null;
    let responseBody = '';
    let success = false;
    let attempts = 0;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      attempts = attempt;
      try {
        const { response: resp } = await safeFetchExternalUrl(endpoint.url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Neqtra-Event': params.event,
            'X-Neqtra-Signature': signatureHeader,
            'X-Idempotency-Key': idempotencyKey,
          },
          body: payloadStr,
          timeoutMs: endpoint.timeoutMs,
        });
        statusCode = resp.status;
        responseBody = (await resp.text()).slice(0, 500);
        if (resp.ok) {
          success = true;
          break;
        }
        // Do not retry 4xx client errors other than 429
        if (resp.status >= 400 && resp.status < 500 && resp.status !== 429) {
          break;
        }
      } catch (err) {
        responseBody = err instanceof Error ? err.message : 'Delivery failed';
      }
      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 150 * attempt));
      }
    }

    const saved = existing
      ? await prisma.webhookDelivery.update({
          where: { id: existing.id },
          data: {
            statusCode,
            responseBody,
            attemptCount: existing.attemptCount + attempts,
            success,
            deliveredAt: success ? new Date() : null,
          },
        })
      : await prisma.webhookDelivery.create({
          data: {
            organizationId: params.organizationId,
            endpointId: endpoint.id,
            eventType: params.event,
            idempotencyKey,
            payload: envelope as unknown as Prisma.InputJsonValue,
            statusCode,
            responseBody,
            attemptCount: attempts,
            success,
            deliveredAt: success ? new Date() : null,
          },
        });

    deliveries.push({
      endpointId: endpoint.id,
      deliveryId: saved.id,
      success,
      statusCode,
      attempts,
    });
  }

  return {
    event: params.event,
    matchedEndpoints: endpoints.length,
    deliveries,
  };
}

/**
 * Synchronizes a completed/updated CallSession to connected HubSpot and GoHighLevel integrations.
 * Uses ExternalRecordMapping for idempotency and never fakes success when credentials or mappings are missing.
 */
export async function syncCallToExternalCrm(params: {
  organizationId: string;
  workspaceId: string;
  callSessionId: string;
}): Promise<{
  results: Array<{
    provider: string;
    integrationId: string;
    status: 'synced' | 'skipped' | 'failed';
    externalId?: string;
    reason?: string;
  }>;
}> {
  const call = await prisma.callSession.findFirst({
    where: {
      id: params.callSessionId,
      organizationId: params.organizationId,
      workspaceId: params.workspaceId,
    },
    include: {
      summary: { select: { summaryText: true } },
    },
  });
  if (!call) throw new NotFoundError('CallSession');

  const integrations = await prisma.integration.findMany({
    where: {
      organizationId: params.organizationId,
      workspaceId: params.workspaceId,
      provider: { in: ['HUBSPOT', 'GOHIGHLEVEL'] },
      status: 'CONNECTED',
    },
    include: { credentials: true, oauthTokens: true },
  });

  const results: Array<{
    provider: string;
    integrationId: string;
    status: 'synced' | 'skipped' | 'failed';
    externalId?: string;
    reason?: string;
  }> = [];

  for (const integration of integrations) {
    // Idempotency: check if this call session was already synced to this integration
    const existingMap = await prisma.externalRecordMapping.findFirst({
      where: {
        organizationId: params.organizationId,
        workspaceId: params.workspaceId,
        integrationId: integration.id,
        entityType: 'call_session',
        internalId: call.id,
      },
    });
    if (existingMap) {
      results.push({
        provider: integration.provider,
        integrationId: integration.id,
        status: 'skipped',
        externalId: existingMap.externalId,
        reason: 'already_synced',
      });
      continue;
    }

    let apiKey = '';
    try {
      const creds: Record<string, string> = integration.credentials[0]
        ? (JSON.parse(
            decryptSecret(integration.credentials[0].encryptedPayload, env.ENCRYPTION_KEY)
          ) as Record<string, string>)
        : {};
      if (integration.oauthTokens[0]) {
        creds.accessToken = await resolveFreshOAuthAccessToken(
          integration.provider,
          integration.oauthTokens[0]
        );
      }
      apiKey = creds.accessToken || creds.apiKey || '';
    } catch (err) {
      results.push({
        provider: integration.provider,
        integrationId: integration.id,
        status: 'failed',
        reason: err instanceof Error ? err.message : 'Credential decryption failed',
      });
      continue;
    }

    if (!apiKey) {
      results.push({
        provider: integration.provider,
        integrationId: integration.id,
        status: 'skipped',
        reason: 'missing_credentials',
      });
      continue;
    }

    // Look up mapped external contact ID if available
    const contactMapping = call.contactId
      ? await prisma.externalRecordMapping.findFirst({
          where: {
            organizationId: params.organizationId,
            workspaceId: params.workspaceId,
            integrationId: integration.id,
            entityType: 'contact',
            internalId: call.contactId,
          },
        })
      : null;

    if (integration.provider === 'HUBSPOT') {
      const body = buildHubSpotCallPayload({
        direction: call.direction,
        mode: call.mode,
        fromNumber: call.fromNumber,
        toNumber: call.toNumber,
        status: call.status,
        durationSec: call.durationSec,
        startedAt: call.startedAt,
        disposition: call.disposition,
        dispositionNotes: call.dispositionNotes,
        summaryText: call.summary?.summaryText ?? null,
        hubspotContactId: contactMapping?.externalId ?? null,
      });

      try {
        const { response: resp } = await safeFetchExternalUrl(
          'https://api.hubapi.com/crm/v3/objects/calls',
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${apiKey}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify(body),
            timeoutMs: 10_000,
          }
        );

        const data = (await resp.json().catch(() => ({}))) as { id?: string; message?: string };
        if (!resp.ok || !data.id) {
          const reason = data.message || `HubSpot HTTP ${resp.status}`;
          await prisma.integrationLog.create({
            data: {
              organizationId: params.organizationId,
              workspaceId: params.workspaceId,
              integrationId: integration.id,
              level: 'error',
              action: 'dialer.call.sync',
              message: `Failed to sync call ${call.id} to HubSpot: ${reason}`,
              metadata: { callSessionId: call.id, status: resp.status },
            },
          });
          results.push({
            provider: 'HUBSPOT',
            integrationId: integration.id,
            status: 'failed',
            reason,
          });
          continue;
        }

        await prisma.externalRecordMapping.create({
          data: {
            organizationId: params.organizationId,
            workspaceId: params.workspaceId,
            integrationId: integration.id,
            provider: 'HUBSPOT',
            entityType: 'call_session',
            internalId: call.id,
            externalId: String(data.id),
            lastOrigin: 'neqtra',
          },
        });

        await prisma.integrationLog.create({
          data: {
            organizationId: params.organizationId,
            workspaceId: params.workspaceId,
            integrationId: integration.id,
            level: 'info',
            action: 'dialer.call.sync',
            message: `Synced call ${call.id} to HubSpot call ${data.id}`,
            metadata: { callSessionId: call.id, externalCallId: data.id },
          },
        });

        results.push({
          provider: 'HUBSPOT',
          integrationId: integration.id,
          status: 'synced',
          externalId: String(data.id),
        });
      } catch (err) {
        results.push({
          provider: 'HUBSPOT',
          integrationId: integration.id,
          status: 'failed',
          reason: err instanceof Error ? err.message : 'HubSpot request failed',
        });
      }
    } else if (integration.provider === 'GOHIGHLEVEL') {
      if (!contactMapping?.externalId) {
        results.push({
          provider: 'GOHIGHLEVEL',
          integrationId: integration.id,
          status: 'skipped',
          reason: 'no_mapped_ghl_contact',
        });
        continue;
      }

      const noteBody = buildGhlCallNoteBody({
        direction: call.direction,
        mode: call.mode,
        fromNumber: call.fromNumber,
        toNumber: call.toNumber,
        status: call.status,
        durationSec: call.durationSec,
        disposition: call.disposition,
        dispositionNotes: call.dispositionNotes,
        summaryText: call.summary?.summaryText ?? null,
      });

      try {
        const { response: resp } = await safeFetchExternalUrl(
          `https://services.leadconnectorhq.com/contacts/${encodeURIComponent(contactMapping.externalId)}/notes`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${apiKey}`,
              Version: '2021-07-28',
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ body: noteBody }),
            timeoutMs: 10_000,
          }
        );

        const data = (await resp.json().catch(() => ({}))) as {
          note?: { id?: string };
          id?: string;
          message?: string;
        };
        const noteId = data.note?.id ?? data.id;
        if (!resp.ok || !noteId) {
          const reason = data.message || `GoHighLevel HTTP ${resp.status}`;
          await prisma.integrationLog.create({
            data: {
              organizationId: params.organizationId,
              workspaceId: params.workspaceId,
              integrationId: integration.id,
              level: 'error',
              action: 'dialer.call.sync',
              message: `Failed to sync call ${call.id} to GoHighLevel: ${reason}`,
              metadata: { callSessionId: call.id, status: resp.status },
            },
          });
          results.push({
            provider: 'GOHIGHLEVEL',
            integrationId: integration.id,
            status: 'failed',
            reason,
          });
          continue;
        }

        await prisma.externalRecordMapping.create({
          data: {
            organizationId: params.organizationId,
            workspaceId: params.workspaceId,
            integrationId: integration.id,
            provider: 'GOHIGHLEVEL',
            entityType: 'call_session',
            internalId: call.id,
            externalId: String(noteId),
            lastOrigin: 'neqtra',
          },
        });

        await prisma.integrationLog.create({
          data: {
            organizationId: params.organizationId,
            workspaceId: params.workspaceId,
            integrationId: integration.id,
            level: 'info',
            action: 'dialer.call.sync',
            message: `Synced call ${call.id} to GoHighLevel note ${noteId}`,
            metadata: { callSessionId: call.id, externalNoteId: noteId },
          },
        });

        results.push({
          provider: 'GOHIGHLEVEL',
          integrationId: integration.id,
          status: 'synced',
          externalId: String(noteId),
        });
      } catch (err) {
        results.push({
          provider: 'GOHIGHLEVEL',
          integrationId: integration.id,
          status: 'failed',
          reason: err instanceof Error ? err.message : 'GoHighLevel request failed',
        });
      }
    }
  }

  return { results };
}
