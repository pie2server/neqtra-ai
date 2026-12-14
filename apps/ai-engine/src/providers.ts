import type {
  AICompletionRequest,
  AICompletionResponse,
  AICompletionTransport,
  AIProviderRuntimeConfig,
} from './types.js';

const MODEL_PRICING_PER_1M: Record<string, { input: number; output: number }> = {
  'gpt-4o-mini': { input: 0.15, output: 0.6 },
  'gpt-4o': { input: 2.5, output: 10.0 },
  'gemini-2.0-flash': { input: 0.1, output: 0.4 },
  'gemini-2.5-pro': { input: 1.25, output: 10.0 },
  'claude-3-5-sonnet-latest': { input: 3.0, output: 15.0 },
  'llama3.2': { input: 0, output: 0 },
};

export function estimateCostUsd(
  modelKey: string,
  inputTokens: number,
  outputTokens: number
): number {
  const rates = MODEL_PRICING_PER_1M[modelKey] ?? { input: 0.5, output: 1.5 };
  const cost = (inputTokens / 1_000_000) * rates.input + (outputTokens / 1_000_000) * rates.output;
  return Number(cost.toFixed(6));
}

/**
 * Performs provider HTTP calls. Injected by the host application, which owns the outbound
 * network policy (SSRF boundary, private-network allowance for trusted self-hosted Ollama).
 */
export type ProviderFetch = (
  url: string,
  init: RequestInit,
  ctx: { providerType: AIProviderRuntimeConfig['providerType'] }
) => Promise<Response>;

async function callSingleModel(
  req: AICompletionRequest,
  modelKey: string,
  fetchImpl: ProviderFetch
): Promise<Omit<AICompletionResponse, 'usedFallback'>> {
  const { config, messages, jsonMode } = req;
  const providerFetch = (url: string, init: RequestInit) => fetchImpl(url, init, { providerType: config.providerType });
  const timeoutMs = config.timeoutMs ?? 30_000;
  const temperature = req.temperature ?? config.temperature ?? 0.3;
  const maxOutputTokens = req.maxOutputTokens ?? config.maxOutputTokens ?? 800;
  const start = Date.now();

  if (config.providerType === 'OPENAI' || config.providerType === 'OPENAI_COMPATIBLE') {
    if (!config.apiKey && config.providerType === 'OPENAI') {
      throw new Error('OpenAI API key is not configured');
    }
    const baseUrl = (config.baseUrl || 'https://api.openai.com/v1').replace(/\/$/, '');
    const res = await providerFetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : {}),
      },
      body: JSON.stringify({
        model: modelKey,
        messages,
        temperature,
        max_tokens: maxOutputTokens,
        ...(jsonMode ? { response_format: { type: 'json_object' } } : {}),
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => res.statusText);
      throw new Error(`Provider ${config.providerType} error (${res.status}): ${errText.slice(0, 240)}`);
    }

    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    const content = data.choices?.[0]?.message?.content ?? '';
    const inputTokens = data.usage?.prompt_tokens ?? Math.ceil(JSON.stringify(messages).length / 4);
    const outputTokens = data.usage?.completion_tokens ?? Math.ceil(content.length / 4);

    return {
      content,
      providerType: config.providerType,
      modelKey,
      inputTokens,
      outputTokens,
      cachedTokens: 0,
      latencyMs: Date.now() - start,
      estimatedCostUsd: estimateCostUsd(modelKey, inputTokens, outputTokens),
    };
  }

  if (config.providerType === 'GEMINI') {
    if (!config.apiKey) {
      throw new Error('Google Gemini API key is not configured');
    }
    const baseUrl = (
      config.baseUrl || 'https://generativelanguage.googleapis.com/v1beta'
    ).replace(/\/$/, '');
    const systemMsg = messages.find((m) => m.role === 'system')?.content;
    const contents = messages
      .filter((m) => m.role !== 'system')
      .map((m) => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: m.content }],
      }));

    const res = await providerFetch(
      `${baseUrl}/models/${encodeURIComponent(modelKey)}:generateContent?key=${encodeURIComponent(config.apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(systemMsg ? { systemInstruction: { parts: [{ text: systemMsg }] } } : {}),
          contents,
          generationConfig: {
            temperature,
            maxOutputTokens,
            ...(jsonMode ? { responseMimeType: 'application/json' } : {}),
          },
        }),
        signal: AbortSignal.timeout(timeoutMs),
      }
    );

    if (!res.ok) {
      const errText = await res.text().catch(() => res.statusText);
      throw new Error(`Gemini error (${res.status}): ${errText.slice(0, 240)}`);
    }

    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
    };
    const content = data.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
    const inputTokens =
      data.usageMetadata?.promptTokenCount ?? Math.ceil(JSON.stringify(messages).length / 4);
    const outputTokens =
      data.usageMetadata?.candidatesTokenCount ?? Math.ceil(content.length / 4);

    return {
      content,
      providerType: 'GEMINI',
      modelKey,
      inputTokens,
      outputTokens,
      cachedTokens: 0,
      latencyMs: Date.now() - start,
      estimatedCostUsd: estimateCostUsd(modelKey, inputTokens, outputTokens),
    };
  }

  if (config.providerType === 'ANTHROPIC') {
    if (!config.apiKey) {
      throw new Error('Anthropic API key is not configured');
    }
    const baseUrl = (config.baseUrl || 'https://api.anthropic.com/v1').replace(/\/$/, '');
    const systemMsg = messages.find((m) => m.role === 'system')?.content;
    const chatMsgs = messages
      .filter((m) => m.role !== 'system')
      .map((m) => ({ role: m.role, content: m.content }));

    const res = await providerFetch(`${baseUrl}/messages`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': config.apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: modelKey,
        max_tokens: maxOutputTokens,
        temperature,
        ...(systemMsg ? { system: systemMsg } : {}),
        messages: chatMsgs,
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => res.statusText);
      throw new Error(`Anthropic error (${res.status}): ${errText.slice(0, 240)}`);
    }

    const data = (await res.json()) as {
      content?: Array<{ text?: string }>;
      usage?: { input_tokens?: number; output_tokens?: number };
    };
    const content = data.content?.[0]?.text ?? '';
    const inputTokens = data.usage?.input_tokens ?? Math.ceil(JSON.stringify(messages).length / 4);
    const outputTokens = data.usage?.output_tokens ?? Math.ceil(content.length / 4);

    return {
      content,
      providerType: 'ANTHROPIC',
      modelKey,
      inputTokens,
      outputTokens,
      cachedTokens: 0,
      latencyMs: Date.now() - start,
      estimatedCostUsd: estimateCostUsd(modelKey, inputTokens, outputTokens),
    };
  }

  // OLLAMA
  const ollamaBase = (config.baseUrl || 'http://localhost:11434').replace(/\/$/, '');
  const res = await providerFetch(`${ollamaBase}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: modelKey,
      messages,
      stream: false,
      ...(jsonMode ? { format: 'json' } : {}),
      options: { temperature, num_predict: maxOutputTokens },
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => res.statusText);
    throw new Error(`Ollama error (${res.status}): ${errText.slice(0, 240)}`);
  }

  const data = (await res.json()) as {
    message?: { content?: string };
    prompt_eval_count?: number;
    eval_count?: number;
  };
  const content = data.message?.content ?? '';
  const inputTokens = data.prompt_eval_count ?? Math.ceil(JSON.stringify(messages).length / 4);
  const outputTokens = data.eval_count ?? Math.ceil(content.length / 4);

  return {
    content,
    providerType: 'OLLAMA',
    modelKey,
    inputTokens,
    outputTokens,
    cachedTokens: 0,
    latencyMs: Date.now() - start,
    estimatedCostUsd: 0,
  };
}

/**
 * Production HTTP provider transport with retries and controlled fallback model.
 */
export class HttpAIProviderTransport implements AICompletionTransport {
  constructor(private readonly fetchImpl: ProviderFetch) {}

  async complete(req: AICompletionRequest): Promise<AICompletionResponse> {
    const modelsToTry = [req.config.modelKey];
    if (req.config.fallbackModelKey && req.config.fallbackModelKey !== req.config.modelKey) {
      modelsToTry.push(req.config.fallbackModelKey);
    }

    let lastErr: unknown;
    for (let mIdx = 0; mIdx < modelsToTry.length; mIdx++) {
      const model = modelsToTry[mIdx];
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const result = await callSingleModel(req, model, this.fetchImpl);
          return { ...result, usedFallback: mIdx > 0 };
        } catch (err) {
          lastErr = err;
          if (attempt === 0) {
            await new Promise((r) => setTimeout(r, 250));
          }
        }
      }
    }
    throw lastErr instanceof Error ? lastErr : new Error('AI completion request failed');
  }

  async testConnection(config: AIProviderRuntimeConfig) {
    const start = Date.now();
    const providerFetch = (url: string, init: RequestInit) =>
      this.fetchImpl(url, init, { providerType: config.providerType });
    const timeoutMs = Math.min(config.timeoutMs ?? 10_000, 15_000);
    try {
      if (config.providerType === 'OPENAI' || config.providerType === 'OPENAI_COMPATIBLE') {
        if (!config.apiKey && config.providerType === 'OPENAI') {
          return { ok: false, latencyMs: 0, error: 'Missing OpenAI API key' };
        }
        const baseUrl = (config.baseUrl || 'https://api.openai.com/v1').replace(/\/$/, '');
        const res = await providerFetch(`${baseUrl}/models`, {
          headers: config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : {},
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (!res.ok) {
          return { ok: false, latencyMs: Date.now() - start, error: `HTTP ${res.status}` };
        }
        const json = (await res.json()) as { data?: Array<{ id: string }> };
        return {
          ok: true,
          latencyMs: Date.now() - start,
          availableModels: (json.data ?? []).slice(0, 15).map((m) => m.id),
        };
      }

      if (config.providerType === 'GEMINI') {
        if (!config.apiKey) {
          return { ok: false, latencyMs: 0, error: 'Missing Gemini API key' };
        }
        const baseUrl = (
          config.baseUrl || 'https://generativelanguage.googleapis.com/v1beta'
        ).replace(/\/$/, '');
        const res = await providerFetch(
          `${baseUrl}/models?key=${encodeURIComponent(config.apiKey)}`,
          { signal: AbortSignal.timeout(timeoutMs) }
        );
        if (!res.ok) {
          return { ok: false, latencyMs: Date.now() - start, error: `HTTP ${res.status}` };
        }
        const json = (await res.json()) as { models?: Array<{ name: string }> };
        return {
          ok: true,
          latencyMs: Date.now() - start,
          availableModels: (json.models ?? []).slice(0, 15).map((m) => m.name.replace('models/', '')),
        };
      }

      if (config.providerType === 'ANTHROPIC') {
        if (!config.apiKey) {
          return { ok: false, latencyMs: 0, error: 'Missing Anthropic API key' };
        }
        const baseUrl = (config.baseUrl || 'https://api.anthropic.com/v1').replace(/\/$/, '');
        const res = await providerFetch(`${baseUrl}/models`, {
          headers: {
            'x-api-key': config.apiKey,
            'anthropic-version': '2023-06-01',
          },
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (!res.ok) {
          return { ok: false, latencyMs: Date.now() - start, error: `HTTP ${res.status}` };
        }
        const json = (await res.json()) as { data?: Array<{ id: string }> };
        return {
          ok: true,
          latencyMs: Date.now() - start,
          availableModels: (json.data ?? []).slice(0, 15).map((m) => m.id),
        };
      }

      // OLLAMA
      const ollamaBase = (config.baseUrl || 'http://localhost:11434').replace(/\/$/, '');
      const res = await providerFetch(`${ollamaBase}/api/tags`, {
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) {
        return { ok: false, latencyMs: Date.now() - start, error: `HTTP ${res.status}` };
      }
      const json = (await res.json()) as { models?: Array<{ name: string }> };
      return {
        ok: true,
        latencyMs: Date.now() - start,
        availableModels: (json.models ?? []).map((m) => m.name),
      };
    } catch (err) {
      return {
        ok: false,
        latencyMs: Date.now() - start,
        error: err instanceof Error ? err.message : 'Connection test failed',
      };
    }
  }
}

/**
 * Deterministic mock transport STRICTLY for CI / Vitest unit & integration tests.
 */
export class MockAIProviderTransport implements AICompletionTransport {
  async complete(req: AICompletionRequest): Promise<AICompletionResponse> {
    const userText = req.messages.filter((m) => m.role === 'user').map((m) => m.content).join('\n');
    const lower = userText.toLowerCase();

    let content = '';
    if (req.jsonMode) {
      const intent = lower.includes('unsubscribe') || lower.includes('stop emailing')
        ? 'UNSUBSCRIBE'
        : lower.includes('demo') || lower.includes('meeting') || lower.includes('call')
          ? 'MEETING_REQUEST'
          : lower.includes('price') || lower.includes('pricing') || lower.includes('cost')
            ? 'REQUESTING_PRICING'
            : lower.includes('complaint') || lower.includes('refund') || lower.includes('lawyer')
              ? 'COMPLAINT'
              : lower.includes('not interested')
                ? 'NOT_INTERESTED'
                : 'INTERESTED';

      const sentiment =
        intent === 'COMPLAINT' || intent === 'UNSUBSCRIBE' || intent === 'NOT_INTERESTED'
          ? 'NEGATIVE'
          : 'POSITIVE';

      content = JSON.stringify({
        intent,
        sentiment,
        priority: intent === 'COMPLAINT' ? 'CRITICAL' : intent === 'MEETING_REQUEST' ? 'HIGH' : 'MEDIUM',
        confidence: 0.91,
        entities: {
          requested_date: null,
          requested_time: null,
          product: lower.includes('enterprise') ? 'Enterprise Plan' : null,
          company: null,
        },
        summary: `Customer message classified as ${intent.toLowerCase().replace(/_/g, ' ')}.`,
        recommended_action:
          intent === 'MEETING_REQUEST'
            ? 'offer_meeting_slots'
            : intent === 'UNSUBSCRIBE'
              ? 'suppress_contact'
              : intent === 'COMPLAINT'
                ? 'escalate_to_human'
                : 'send_contextual_reply',
        requires_human_review: intent === 'COMPLAINT' || intent === 'UNSUBSCRIBE',
      });
    } else {
      content =
        'Thank you for reaching out! Based on your inquiry, I would be glad to share our approved documentation or coordinate a walkthrough with our team. Let me know what works best for you.';
    }

    return {
      content,
      providerType: req.config.providerType,
      modelKey: req.config.modelKey,
      inputTokens: 180,
      outputTokens: 95,
      cachedTokens: 0,
      latencyMs: 12,
      estimatedCostUsd: estimateCostUsd(req.config.modelKey, 180, 95),
      usedFallback: false,
    };
  }

  async testConnection() {
    return {
      ok: true,
      latencyMs: 5,
      availableModels: ['gpt-4o-mini', 'gemini-2.0-flash', 'claude-3-5-sonnet-latest'],
    };
  }
}
