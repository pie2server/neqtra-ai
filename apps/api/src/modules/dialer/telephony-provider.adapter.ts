import type { CallLifecycleStatus } from '@neqtra/database';
import { assertOutboundCallsNotStopped, assertVoiceOutboundEnabled } from '../../lib/voice-guard.js';
import { asteriskAri, type AsteriskAriAdapter } from './asterisk-ari.adapter.js';
import { normalizeAriEvent } from './asterisk-ari.events.js';

export interface ProviderNumberCapability {
  e164Number: string;
  inbound: boolean;
  outbound: boolean;
  sms: boolean;
  countryCode: string;
}

export interface ProviderInitiateCallInput {
  fromNumber: string;
  toNumber: string;
  sipEndpoint?: string;
  trunkName?: string;
  callSessionId: string;
  maxDurationSec: number;
}

export interface ProviderCallStatus {
  providerCallId: string;
  status: CallLifecycleStatus;
  rawState: string;
}

export interface TelephonyProviderAdapter {
  readonly providerName: string;
  verifyConnection(): Promise<{ connected: boolean; details?: string }>;
  listNumbers(): Promise<ProviderNumberCapability[]>;
  getNumberCapabilities(e164Number: string): Promise<ProviderNumberCapability | null>;
  initiateCall(input: ProviderInitiateCallInput): Promise<{ providerCallId: string }>;
  getCallStatus(providerCallId: string): Promise<ProviderCallStatus>;
  endCall(providerCallId: string): Promise<void>;
  getCallUsage(providerCallId: string): Promise<{ durationSec: number; billableSec: number }>;
  normalizeCallEvent(rawEvent: Record<string, unknown>): {
    providerEventId?: string;
    providerCallId?: string;
    status?: CallLifecycleStatus;
    eventType: string;
  };
}

function mapAriStateToLifecycle(state?: string): CallLifecycleStatus {
  const s = (state || '').toLowerCase();
  if (s === 'up') return 'IN_PROGRESS';
  if (s === 'ring' || s === 'ringing') return 'RINGING';
  if (s === 'busy') return 'BUSY';
  if (s === 'down') return 'INITIATING';
  return 'INITIATING';
}

/**
 * Provider-independent Bring-Your-Own SIP Trunk adapter backed by Asterisk ARI.
 */
export class ByoSipTrunkAdapter implements TelephonyProviderAdapter {
  public readonly providerName = 'ASTERISK_ARI';

  constructor(private readonly ari: AsteriskAriAdapter = asteriskAri) {}

  async verifyConnection() {
    const res = await this.ari.verifyConnection();
    return {
      connected: res.connected,
      details: res.connected ? `Asterisk ${res.version ?? 'connected'}` : res.error,
    };
  }

  async listNumbers(): Promise<ProviderNumberCapability[]> {
    // BYO SIP trunk numbers are configured manually in PhoneNumber inventory (never fabricated).
    return [];
  }

  async getNumberCapabilities(_e164Number: string): Promise<ProviderNumberCapability | null> {
    return null;
  }

  async initiateCall(input: ProviderInitiateCallInput): Promise<{ providerCallId: string }> {
    assertVoiceOutboundEnabled();
    await assertOutboundCallsNotStopped();
    const targetEndpoint = input.trunkName
      ? `PJSIP/${input.toNumber}@${input.trunkName}`
      : input.sipEndpoint
        ? `PJSIP/${input.sipEndpoint}`
        : `PJSIP/${input.toNumber}`;

    const ch = await this.ari.originateCall({
      endpoint: targetEndpoint,
      callerId: input.fromNumber,
      channelId: input.callSessionId,
      timeoutSec: 30,
      variables: {
        NEQTRA_CALL_SESSION_ID: input.callSessionId,
        NEQTRA_MAX_DURATION_SEC: String(input.maxDurationSec),
      },
    });
    return { providerCallId: ch.id };
  }

  async getCallStatus(providerCallId: string): Promise<ProviderCallStatus> {
    const ch = await this.ari.getCallStatus(providerCallId);
    return {
      providerCallId: ch.id,
      status: mapAriStateToLifecycle(ch.state),
      rawState: ch.state,
    };
  }

  async endCall(providerCallId: string): Promise<void> {
    await this.ari.hangupCall(providerCallId, 'normal');
  }

  async getCallUsage(_providerCallId: string): Promise<{ durationSec: number; billableSec: number }> {
    return { durationSec: 0, billableSec: 0 };
  }

  normalizeCallEvent(rawEvent: Record<string, unknown>) {
    const ev = normalizeAriEvent(rawEvent);
    let status: CallLifecycleStatus | undefined;
    if (ev.type === 'ChannelStateChange') {
      status = mapAriStateToLifecycle(ev.channelState);
    } else if (ev.type === 'ChannelHangupRequest' || ev.type === 'ChannelDestroyed') {
      status = ev.cause === 17 ? 'BUSY' : ev.cause === 19 ? 'NO_ANSWER' : 'COMPLETED';
    }
    return {
      providerEventId: `${ev.type}:${ev.channelId ?? 'unknown'}:${ev.timestamp}`,
      providerCallId: ev.channelId,
      status,
      eventType: ev.type,
    };
  }
}

export const byoSipTrunkAdapter = new ByoSipTrunkAdapter();
