import { assertOutboundCallsNotStopped, assertVoiceOutboundEnabled } from '../../lib/voice-guard.js';
import { AppError } from '@neqtra/shared';

export interface DograhConfig {
  baseUrl: string;
  apiKey?: string;
  timeoutMs?: number;
}

export interface DograhHealthDTO {
  connected: boolean;
  version: string | null;
  edition: string | null;
  deploymentMode: string | null;
  activeCalls: number | null;
  authConfigured: boolean;
  latencyMs: number;
  baseUrl: string;
  error?: string;
}

/**
 * Verified verbatim against Dograh OSS v1.55.0 OpenAPI `InitiateCallRequest`.
 */
export interface DograhInitiateCallInput {
  workflow_id: number;
  workflow_run_id?: number | null;
  phone_number?: string | null;
  telephony_configuration_id?: number | null;
  from_phone_number_id?: number | null;
}

export interface DograhCreateWorkflowRunInput {
  mode: string;
  name: string;
}

export interface DograhWorkflowRunDTO {
  id: number;
  workflow_id: number;
  workflow_name?: string | null;
  version_number?: number | null;
  name: string;
  mode: string;
  created_at: string;
  is_completed?: boolean;
  transcript_url?: string | null;
  recording_url?: string | null;
  gathered_context?: Record<string, unknown> | null;
  initial_context?: Record<string, unknown> | null;
  [key: string]: unknown;
}

export function getDograhConfig(): DograhConfig {
  return {
    baseUrl: (process.env.DOGRAH_API_URL || 'http://127.0.0.1:8000').replace(/\/$/, ''),
    apiKey: process.env.DOGRAH_API_KEY || undefined,
    timeoutMs: 8000,
  };
}

/**
 * Backend adapter for self-hosted Dograh AI (verified against Dograh OSS v1.55.0 OpenAPI).
 * Never embeds Dograh UI or exposes Dograh credentials to customer browsers.
 */
export class DograhAdapter {
  private readonly fixed?: Partial<DograhConfig>;
  private readonly fetchImpl: typeof fetch;

  /** Read for every request: an admin can change the address and the key while this runs. */
  private get config(): DograhConfig {
    return { ...getDograhConfig(), ...this.fixed };
  }

  constructor(config?: Partial<DograhConfig>, fetchImpl: typeof fetch = (...args) => fetch(...args)) {
    this.fixed = config;
    this.fetchImpl = async (...args) => {
      try {
        return await fetchImpl(...args);
      } catch (err) {
        throw new AppError(
          503,
          'DOGRAH_UNREACHABLE',
          `The voice server is unreachable: ${err instanceof Error ? err.message : 'connection failed'}`
        );
      }
    };
  }

  private headers(withJson = false): Record<string, string> {
    return {
      ...(withJson ? { 'Content-Type': 'application/json' } : {}),
      ...(this.config.apiKey
        ? {
            Authorization: `Bearer ${this.config.apiKey}`,
            'X-API-Key': this.config.apiKey,
          }
        : {}),
    };
  }

  isAuthConfigured(): boolean {
    return Boolean(this.config.apiKey);
  }

  async verifyConnection(): Promise<DograhHealthDTO> {
    const start = Date.now();
    try {
      const res = await this.fetchImpl(`${this.config.baseUrl}/api/v1/health`, {
        method: 'GET',
        headers: this.headers(false),
        signal: AbortSignal.timeout(this.config.timeoutMs ?? 8000),
      });
      if (!res.ok) {
        return {
          connected: false,
          version: null,
          edition: null,
          deploymentMode: null,
          activeCalls: null,
          authConfigured: this.isAuthConfigured(),
          latencyMs: Date.now() - start,
          baseUrl: this.config.baseUrl,
          error: `HTTP ${res.status}`,
        };
      }
      const data = (await res.json()) as {
        status?: string;
        version?: string;
        edition?: string;
        deployment_mode?: string;
      };

      let activeCalls: number | null = null;
      try {
        const acRes = await this.fetchImpl(`${this.config.baseUrl}/api/v1/health/active-calls`, {
          method: 'GET',
          headers: this.headers(false),
          signal: AbortSignal.timeout(3000),
        });
        if (acRes.ok) {
          const ac = (await acRes.json()) as { active_calls?: number; count?: number };
          activeCalls = ac.active_calls ?? ac.count ?? 0;
        }
      } catch {
        // active-calls probe is optional
      }

      return {
        connected: data.status === 'ok',
        version: data.version ?? null,
        edition: data.edition ?? null,
        deploymentMode: data.deployment_mode ?? null,
        activeCalls,
        authConfigured: this.isAuthConfigured(),
        latencyMs: Date.now() - start,
        baseUrl: this.config.baseUrl,
      };
    } catch (err) {
      return {
        connected: false,
        version: null,
        edition: null,
        deploymentMode: null,
        activeCalls: null,
        authConfigured: this.isAuthConfigured(),
        latencyMs: Date.now() - start,
        baseUrl: this.config.baseUrl,
        error: err instanceof Error ? err.message : 'Unable to reach Dograh API',
      };
    }
  }

  async listWorkflows(): Promise<unknown[]> {
    const res = await this.fetchImpl(`${this.config.baseUrl}/api/v1/workflow/fetch`, {
      method: 'GET',
      headers: this.headers(false),
      signal: AbortSignal.timeout(this.config.timeoutMs ?? 8000),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new AppError(
        res.status === 401 || res.status === 403 ? 422 : 502,
        'DOGRAH_API_ERROR',
        `Dograh listWorkflows failed (${res.status}): ${text.slice(0, 180) || res.statusText}`
      );
    }
    return (await res.json()) as unknown[];
  }

  async listTelephonyConfigs(): Promise<unknown[]> {
    const res = await this.fetchImpl(`${this.config.baseUrl}/api/v1/organizations/telephony-configs`, {
      method: 'GET',
      headers: this.headers(false),
      signal: AbortSignal.timeout(this.config.timeoutMs ?? 8000),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new AppError(
        res.status === 401 || res.status === 403 ? 422 : 502,
        'DOGRAH_API_ERROR',
        `Dograh listTelephonyConfigs failed (${res.status}): ${text.slice(0, 180) || res.statusText}`
      );
    }
    return (await res.json()) as unknown[];
  }

  async listVoices(provider: string): Promise<unknown> {
    const res = await this.fetchImpl(
      `${this.config.baseUrl}/api/v1/user/configurations/voices/${encodeURIComponent(provider)}`,
      {
        method: 'GET',
        headers: this.headers(false),
        signal: AbortSignal.timeout(this.config.timeoutMs ?? 8000),
      }
    );
    if (!res.ok) {
      throw new AppError(502, 'DOGRAH_API_ERROR', `Dograh listVoices(${provider}) failed (${res.status})`);
    }
    return res.json();
  }

  async createWorkflowDefinition(input: {
    name: string;
    systemPrompt: string;
    firstMessage?: string;
    language?: string;
  }): Promise<{ id: number; name: string }> {
    const workflowDefinition = {
      nodes: [
        {
          id: '1',
          type: 'startCall',
          position: { x: 100, y: 120 },
          data: {
            name: 'Start Call',
            prompt: input.firstMessage || `Hello, this is ${input.name} calling on behalf of our team.`,
            is_start: true,
          },
        },
        {
          id: '2',
          type: 'agentNode',
          position: { x: 420, y: 120 },
          data: {
            name: input.name,
            prompt: input.systemPrompt,
            language: input.language || 'en-US',
          },
        },
        {
          id: '3',
          type: 'endCall',
          position: { x: 740, y: 120 },
          data: {
            name: 'End Call',
            prompt: 'Thank the prospect politely and end the call.',
            is_end: true,
          },
        },
      ],
      edges: [
        { id: 'e1-2', source: '1', target: '2', data: { label: 'Call answered' } },
        { id: 'e2-3', source: '2', target: '3', data: { label: 'Conversation complete or opt-out' } },
      ],
    };

    const res = await this.fetchImpl(`${this.config.baseUrl}/api/v1/workflow/create/definition`, {
      method: 'POST',
      headers: this.headers(true),
      body: JSON.stringify({
        name: input.name,
        workflow_definition: workflowDefinition,
      }),
      signal: AbortSignal.timeout(this.config.timeoutMs ?? 8000),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new AppError(
        res.status === 401 || res.status === 403 ? 422 : 502,
        'DOGRAH_WORKFLOW_CREATE_ERROR',
        `Dograh createWorkflowDefinition failed (${res.status}): ${text.slice(0, 200) || res.statusText}`
      );
    }
    const created = (await res.json()) as { id: number; name?: string };
    return { id: Number(created.id), name: created.name ?? input.name };
  }

  async createWorkflowRun(
    workflowId: number,
    input: DograhCreateWorkflowRunInput
  ): Promise<DograhWorkflowRunDTO> {
    const res = await this.fetchImpl(
      `${this.config.baseUrl}/api/v1/workflow/${workflowId}/runs`,
      {
        method: 'POST',
        headers: this.headers(true),
        body: JSON.stringify(input),
        signal: AbortSignal.timeout(this.config.timeoutMs ?? 8000),
      }
    );
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new AppError(
        res.status === 401 || res.status === 403 ? 422 : 502,
        'DOGRAH_RUN_ERROR',
        `Dograh createWorkflowRun failed (${res.status}): ${text.slice(0, 200) || res.statusText}`
      );
    }
    return (await res.json()) as DograhWorkflowRunDTO;
  }

  /** Any other call to the voice server's API. */
  async send<T>(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown): Promise<T> {
    const res = await this.fetchImpl(`${this.config.baseUrl}/api/v1${path}`, {
      method,
      headers: this.headers(body !== undefined),
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new AppError(
        502,
        res.status === 404 ? 'DOGRAH_NOT_FOUND' : 'DOGRAH_API_ERROR',
        `The voice server answered ${res.status}: ${text.slice(0, 300) || res.statusText}`
      );
    }
    return (await res.json()) as T;
  }

  async initiateCall(input: DograhInitiateCallInput): Promise<Record<string, unknown>> {
    assertVoiceOutboundEnabled();
    await assertOutboundCallsNotStopped();
    const res = await this.fetchImpl(`${this.config.baseUrl}/api/v1/telephony/initiate-call`, {
      method: 'POST',
      headers: this.headers(true),
      body: JSON.stringify({
        workflow_id: input.workflow_id,
        ...(input.workflow_run_id !== undefined ? { workflow_run_id: input.workflow_run_id } : {}),
        ...(input.phone_number !== undefined ? { phone_number: input.phone_number } : {}),
        ...(input.telephony_configuration_id !== undefined
          ? { telephony_configuration_id: input.telephony_configuration_id }
          : {}),
        ...(input.from_phone_number_id !== undefined
          ? { from_phone_number_id: input.from_phone_number_id }
          : {}),
      }),
      signal: AbortSignal.timeout(this.config.timeoutMs ?? 8000),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new AppError(
        res.status === 401 || res.status === 403 ? 422 : 502,
        'DOGRAH_CALL_ERROR',
        `Dograh initiate-call failed (${res.status}): ${text.slice(0, 200) || res.statusText}`
      );
    }
    return (await res.json()) as Record<string, unknown>;
  }

  async getWorkflowRun(workflowId: number, runId: number): Promise<DograhWorkflowRunDTO> {
    const res = await this.fetchImpl(
      `${this.config.baseUrl}/api/v1/workflow/${workflowId}/runs/${runId}`,
      {
        method: 'GET',
        headers: this.headers(false),
        signal: AbortSignal.timeout(this.config.timeoutMs ?? 8000),
      }
    );
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new AppError(
        res.status === 401 || res.status === 403 ? 422 : 502,
        'DOGRAH_API_ERROR',
        `Dograh getWorkflowRun failed (${res.status}): ${text.slice(0, 180) || res.statusText}`
      );
    }
    return (await res.json()) as DograhWorkflowRunDTO;
  }
}

export const dograhAdapter = new DograhAdapter();
