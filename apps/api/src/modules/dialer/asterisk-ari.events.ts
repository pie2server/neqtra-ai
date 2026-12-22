import { logger } from '../../lib/logger.js';
import { getAsteriskAriConfig } from './asterisk-ari.adapter.js';

export interface NormalizedAriEvent {
  type: string;
  timestamp: string;
  channelId?: string;
  channelName?: string;
  channelState?: string;
  callerNumber?: string;
  dialedExten?: string;
  cause?: number;
  causeTxt?: string;
  raw: Record<string, unknown>;
}

export function normalizeAriEvent(raw: Record<string, unknown>): NormalizedAriEvent {
  const channel = (raw.channel ?? {}) as Record<string, unknown>;
  const caller = (channel.caller ?? {}) as Record<string, unknown>;
  const dialplan = (channel.dialplan ?? {}) as Record<string, unknown>;

  return {
    type: String(raw.type ?? 'Unknown'),
    timestamp: String(raw.timestamp ?? new Date().toISOString()),
    channelId: typeof channel.id === 'string' ? channel.id : undefined,
    channelName: typeof channel.name === 'string' ? channel.name : undefined,
    channelState: typeof channel.state === 'string' ? channel.state : undefined,
    callerNumber: typeof caller.number === 'string' ? caller.number : undefined,
    dialedExten: typeof dialplan.exten === 'string' ? dialplan.exten : undefined,
    cause: typeof raw.cause === 'number' ? raw.cause : undefined,
    causeTxt: typeof raw.cause_txt === 'string' ? raw.cause_txt : undefined,
    raw,
  };
}

/**
 * Authenticated internal ARI WebSocket event subscriber.
 * Stays dormant unless ASTERISK_ARI_PASSWORD is configured and start() is called.
 */
export class AsteriskAriEventSubscriber {
  private ws: WebSocket | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private stopped = true;
  private connected = false;
  private lastEventAt: string | null = null;
  private attempt = 0;

  getStatus() {
    return {
      connected: this.connected,
      lastEventAt: this.lastEventAt,
      reconnectAttempt: this.attempt,
    };
  }

  start(onEvent?: (event: NormalizedAriEvent) => void): void {
    const cfg = getAsteriskAriConfig();
    if (!cfg.password) {
      logger.info('Asterisk ARI WebSocket subscriber skipped (ASTERISK_ARI_PASSWORD not set)');
      return;
    }
    this.stopped = false;
    this.connect(onEvent);
  }

  stop(): void {
    this.stopped = true;
    this.connected = false;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore close errors
      }
      this.ws = null;
    }
  }

  private connect(onEvent?: (event: NormalizedAriEvent) => void): void {
    if (this.stopped) return;
    const cfg = getAsteriskAriConfig();
    const wsBase = (process.env.ASTERISK_ARI_WS_URL || cfg.baseUrl.replace(/^http/, 'ws') + '/events');
    const url = new URL(wsBase);
    url.searchParams.set('app', cfg.stasisApp);
    url.searchParams.set('api_key', `${cfg.username}:${cfg.password}`);

    try {
      const ws = new WebSocket(url.toString());
      this.ws = ws;

      ws.addEventListener('open', () => {
        this.connected = true;
        this.attempt = 0;
        logger.info({ app: cfg.stasisApp }, 'Connected to Asterisk ARI event WebSocket');
      });

      ws.addEventListener('message', (ev) => {
        try {
          const parsed = JSON.parse(String(ev.data)) as Record<string, unknown>;
          const normalized = normalizeAriEvent(parsed);
          this.lastEventAt = normalized.timestamp;
          onEvent?.(normalized);
        } catch (err) {
          logger.warn({ err }, 'Failed to parse Asterisk ARI event payload');
        }
      });

      ws.addEventListener('close', () => {
        this.connected = false;
        this.scheduleReconnect(onEvent);
      });

      ws.addEventListener('error', () => {
        this.connected = false;
      });
    } catch {
      this.connected = false;
      this.scheduleReconnect(onEvent);
    }
  }

  private scheduleReconnect(onEvent?: (event: NormalizedAriEvent) => void): void {
    if (this.stopped) return;
    this.attempt += 1;
    const delayMs = Math.min(30_000, 1000 * 2 ** Math.min(this.attempt, 5));
    this.reconnectTimer = setTimeout(() => this.connect(onEvent), delayMs);
  }
}

export const ariEventSubscriber = new AsteriskAriEventSubscriber();
