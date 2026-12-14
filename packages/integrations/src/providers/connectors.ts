import { secureFetch } from '../core/secure-fetch.js';
import type { ConnectionTestResult } from '../core/types.js';
import { getProviderAdapter } from './tier-adapters.js';

/**
 * Real HTTP connection tester delegating to the unified ProviderAdapter registry.
 * NEVER fabricates a successful connection without a live 2xx HTTP response.
 */
export async function testExternalConnector(input: {
  provider: string;
  credentials: Record<string, string>;
}): Promise<ConnectionTestResult> {
  const start = Date.now();
  try {
    const adapter = getProviderAdapter(input.provider);
    if (!adapter) {
      return {
        ok: false,
        latencyMs: Date.now() - start,
        error: `Provider ${input.provider} requires OAuth credentials or custom configuration before testing.`,
      };
    }
    return await adapter.testConnection(input.credentials);
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - start,
      error: err instanceof Error ? err.message : 'Connection test failed',
    };
  }
}

export async function postSlackNotification(input: {
  botToken: string;
  channel: string;
  text: string;
}): Promise<{ ok: boolean; error?: string }> {
  const res = await secureFetch('https://slack.com/api/chat.postMessage', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${input.botToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ channel: input.channel, text: input.text }),
    signal: AbortSignal.timeout(10_000),
  });
  const data = (await res.json()) as { ok?: boolean; error?: string };
  return { ok: Boolean(data.ok), error: data.error };
}
