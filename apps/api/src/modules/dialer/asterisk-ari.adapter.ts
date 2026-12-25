import crypto from 'node:crypto';
import { AppError } from '@neqtra/shared';

export interface AsteriskAriConfig {
  baseUrl: string;
  username: string;
  password: string;
  stasisApp: string;
  timeoutMs?: number;
}

export interface AriInfoResponse {
  system?: { version?: string; entity_id?: string };
  build?: { os?: string; date?: string };
}

export interface AriChannel {
  id: string;
  name: string;
  state: string;
  caller?: { name?: string; number?: string };
  connected?: { name?: string; number?: string };
  dialplan?: { context?: string; exten?: string; priority?: number };
  creationtime?: string;
}

export interface AriBridge {
  id: string;
  technology: string;
  bridge_type: string;
  channels: string[];
  name?: string;
}

export interface AriEndpoint {
  technology: string;
  resource: string;
  state: 'online' | 'offline' | 'unknown' | string;
  channel_ids: string[];
}

export interface AriLiveRecording {
  name: string;
  format: string;
  state: string;
  target_uri: string;
}

export interface OriginateCallInput {
  endpoint: string;
  callerId?: string;
  extension?: string;
  context?: string;
  app?: string;
  appArgs?: string;
  timeoutSec?: number;
  channelId?: string;
  variables?: Record<string, string>;
}

export interface TurnIceServer {
  urls: string[];
  username?: string;
  credential?: string;
  expiresAt?: string;
}

export function getAsteriskAriConfig(): AsteriskAriConfig {
  return {
    baseUrl: (process.env.ASTERISK_ARI_URL || 'http://127.0.0.1:8088/ari').replace(/\/$/, ''),
    username: process.env.ASTERISK_ARI_USER || 'neqtra_ari',
    password: process.env.ASTERISK_ARI_PASSWORD || '',
    stasisApp: process.env.ASTERISK_ARI_APP || 'neqtra-dialer',
    timeoutMs: 8000,
  };
}

/**
 * Generates RFC 8489 / coturn `use-auth-secret` time-limited ephemeral TURN credentials.
 * Never exposes the static secret to the browser.
 */
export function generateTurnCredentials(userKey: string): TurnIceServer[] {
  const rawUrls = (process.env.TURN_URLS || 'stun:127.0.0.1:3478,turn:127.0.0.1:3478?transport=udp')
    .split(',')
    .map((u) => u.trim())
    .filter(Boolean);

  const stunUrls = rawUrls.filter((u) => u.startsWith('stun:'));
  const turnUrls = rawUrls.filter((u) => u.startsWith('turn:') || u.startsWith('turns:'));
  const servers: TurnIceServer[] = [];

  if (stunUrls.length > 0) {
    servers.push({ urls: stunUrls });
  }

  const secret = process.env.TURN_STATIC_SECRET || '';
  if (turnUrls.length > 0 && secret) {
    const ttl = Math.max(300, Number(process.env.TURN_CREDENTIAL_TTL_SEC || 3600));
    const unixExpiry = Math.floor(Date.now() / 1000) + ttl;
    const username = `${unixExpiry}:${userKey}`;
    const credential = crypto.createHmac('sha1', secret).update(username).digest('base64');
    servers.push({
      urls: turnUrls,
      username,
      credential,
      expiresAt: new Date(unixExpiry * 1000).toISOString(),
    });
  }

  return servers;
}

/**
 * Backend-only Asterisk REST Interface (ARI) Adapter.
 * Communicates exclusively over the internal private network. Never exposed to browser clients.
 */
export class AsteriskAriAdapter {
  private readonly config: AsteriskAriConfig;
  private readonly fetchImpl: typeof fetch;

  constructor(config?: Partial<AsteriskAriConfig>, fetchImpl: typeof fetch = fetch) {
    this.config = { ...getAsteriskAriConfig(), ...config };
    this.fetchImpl = fetchImpl;
  }

  private authHeader(): string {
    const token = Buffer.from(`${this.config.username}:${this.config.password}`).toString('base64');
    return `Basic ${token}`;
  }

  private async request<T>(
    method: 'GET' | 'POST' | 'DELETE',
    path: string,
    opts?: { query?: Record<string, string | number | undefined>; body?: unknown }
  ): Promise<T> {
    const url = new URL(`${this.config.baseUrl}${path}`);
    if (opts?.query) {
      for (const [k, v] of Object.entries(opts.query)) {
        if (v !== undefined && v !== '') url.searchParams.set(k, String(v));
      }
    }

    let res: Response;
    try {
      res = await this.fetchImpl(url.toString(), {
        method,
        headers: {
          Authorization: this.authHeader(),
          ...(opts?.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        body: opts?.body !== undefined ? JSON.stringify(opts.body) : undefined,
        signal: AbortSignal.timeout(this.config.timeoutMs ?? 8000),
      });
    } catch (err) {
      throw new AppError(
        503,
        'ASTERISK_UNREACHABLE',
        `Asterisk ARI is unreachable at ${this.config.baseUrl}: ${err instanceof Error ? err.message : 'connection failed'}`
      );
    }

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new AppError(
        res.status === 404 ? 404 : 502,
        'ASTERISK_ARI_ERROR',
        `Asterisk ARI ${method} ${path} failed (${res.status}): ${text.slice(0, 200) || res.statusText}`
      );
    }

    if (res.status === 204) return undefined as T;
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) return undefined as T;
    return (await res.json()) as T;
  }

  async verifyConnection(): Promise<{
    connected: boolean;
    version: string | null;
    entityId: string | null;
    latencyMs: number;
    error?: string;
  }> {
    const start = Date.now();
    try {
      const info = await this.request<AriInfoResponse>('GET', '/asterisk/info');
      return {
        connected: true,
        version: info.system?.version ?? null,
        entityId: info.system?.entity_id ?? null,
        latencyMs: Date.now() - start,
      };
    } catch (err) {
      return {
        connected: false,
        version: null,
        entityId: null,
        latencyMs: Date.now() - start,
        error: err instanceof Error ? err.message : 'Unable to reach Asterisk ARI',
      };
    }
  }

  async originateCall(input: OriginateCallInput): Promise<AriChannel> {
    return this.request<AriChannel>('POST', '/channels', {
      query: {
        endpoint: input.endpoint,
        callerId: input.callerId,
        extension: input.extension,
        context: input.context,
        app: input.extension ? undefined : (input.app ?? this.config.stasisApp),
        appArgs: input.appArgs,
        timeout: input.timeoutSec ?? 30,
        channelId: input.channelId,
      },
      body: input.variables ? { variables: input.variables } : undefined,
    });
  }

  async getCallStatus(channelId: string): Promise<AriChannel> {
    return this.request<AriChannel>('GET', `/channels/${encodeURIComponent(channelId)}`);
  }

  async hangupCall(channelId: string, reason: 'normal' | 'busy' | 'congestion' | 'no_answer' = 'normal'): Promise<void> {
    await this.request<void>('DELETE', `/channels/${encodeURIComponent(channelId)}`, {
      query: { reason },
    });
  }

  async answerCall(channelId: string): Promise<void> {
    await this.request<void>('POST', `/channels/${encodeURIComponent(channelId)}/answer`);
  }

  async holdCall(channelId: string): Promise<void> {
    await this.request<void>('POST', `/channels/${encodeURIComponent(channelId)}/hold`);
  }

  async resumeCall(channelId: string): Promise<void> {
    await this.request<void>('DELETE', `/channels/${encodeURIComponent(channelId)}/hold`);
  }

  async transferCall(channelId: string, targetEndpoint: string): Promise<void> {
    await this.request<void>('POST', `/channels/${encodeURIComponent(channelId)}/redirect`, {
      query: { endpoint: targetEndpoint },
    });
  }

  async createBridge(opts?: { type?: string; name?: string; bridgeId?: string }): Promise<AriBridge> {
    return this.request<AriBridge>('POST', '/bridges', {
      query: {
        type: opts?.type ?? 'mixing',
        name: opts?.name,
        bridgeId: opts?.bridgeId,
      },
    });
  }

  async startRecording(
    channelId: string,
    opts: { name: string; format?: 'wav' | 'gsm' | 'ogg'; maxDurationSeconds?: number; beep?: boolean }
  ): Promise<AriLiveRecording> {
    return this.request<AriLiveRecording>('POST', `/channels/${encodeURIComponent(channelId)}/record`, {
      query: {
        name: opts.name,
        format: opts.format ?? 'wav',
        maxDurationSeconds: opts.maxDurationSeconds ?? 3600,
        beep: opts.beep ? 'true' : 'false',
        ifExists: 'overwrite',
      },
    });
  }

  async stopRecording(recordingName: string): Promise<void> {
    await this.request<void>('POST', `/recordings/live/${encodeURIComponent(recordingName)}/stop`);
  }

  async getEndpointStatus(resource?: string, tech = 'PJSIP'): Promise<AriEndpoint | AriEndpoint[]> {
    if (resource) {
      return this.request<AriEndpoint>(
        'GET',
        `/endpoints/${encodeURIComponent(tech)}/${encodeURIComponent(resource)}`
      );
    }
    return this.request<AriEndpoint[]>('GET', `/endpoints/${encodeURIComponent(tech)}`);
  }
}

export const asteriskAri = new AsteriskAriAdapter();
