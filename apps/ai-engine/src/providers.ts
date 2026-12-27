import type {
  AICompletionRequest,
  AICompletionResponse,
  AICompletionTransport,
  AIProviderRuntimeConfig,
  ProviderKind,
} from './types.js';

/** Used when neither the agent nor the provider names a model. */
export const DEFAULT_MODELS: Record<ProviderKind, string> = {
  OPENAI: 'gpt-6-luna',
  GEMINI: 'gemini-3.8-flash',
  ANTHROPIC: 'claude-opus-5-5',
  OLLAMA: 'llama3.2',
  OPENAI_COMPATIBLE: 'gpt-6-luna',
};

const MODEL_PRICING_PER_1M: Record<string, { input: number; output: number }> = {
  'gpt-6-luna': { input: 0.1, output: 0.5 },
  'gpt-6.1-sol': { input: 2.0, output: 10.0 },
  'gpt-4o-mini': { input: 0.15, output: 0.6 },
  'gpt-4o': { input: 2.5, output: 10.0 },
  'gemini-3.8-flash': { input: 1.5, output: 7.5 },
  'gemini-3.5-flash-lite': { input: 0.3, output: 2.5 },
  'claude-opus-5-5': { input: 4.0, output: 20.0 },
  'claude-sonnet-5-5': { input: 2.0, output: 10.0 },
  'claude-haiku-5-5': { input: 0.1, output: 0.5 },
  'llama3.2': { input: 0, output: 0 },
};

/** Current hosted models think before answering, and that counts towards the output limit. */
const THINKING_HEADROOM_TOKENS = 4000;

/** Newer hosted models reject or advise against a custom temperature. */
const acceptsTemperature = (modelKey: string) =>
  /^(gpt-[34]|gemini-[12]|claude-(3|(opus|sonnet|haiku)-4))/.test(modelKey);

/** A failed call to an AI provider. `status` is 0 when no request could be made. */
export class AIProviderError extends Error {
  constructor(
    readonly providerType: ProviderKind,
    readonly status: number,
    message: string,
    readonly code?: string
  ) {
    super(message);
    this.name = 'AIProviderError';
  }
}

async function failed(providerType: ProviderKind, res: Response): Promise<AIProviderError> {
  const text = await res.text().catch(() => res.statusText);
  // Google reports a bad key as a 400
  const status = res.status === 400 && text.includes('API key not valid') ? 401 : res.status;
  const code = /"code"\s*:\s*"([^"]+)"/.exec(text)?.[1];
  return new AIProviderError(providerType, status, text.slice(0, 240), code);
}

async function testFailure(providerType: ProviderKind, res: Response): Promise<string> {
  const { status } = await failed(providerType, res);
  return status === 401 || status === 403
    ? 'The provider rejected this API key.'
    : `The provider answered with error ${status}.`;
}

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

/** Calls OpenAI's Responses API the way ChatGPT plan usage requires: streamed and never stored. */
async function callChatgptPlan(
  { config, messages }: AICompletionRequest,
  modelKey: string
): Promise<Omit<AICompletionResponse, 'usedFallback'>> {
  const start = Date.now();
  const res = await fetch('https://api.openai.com/v1/responses', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.apiKey}` },
    body: JSON.stringify({
      model: modelKey,
      instructions: messages
        .filter((m) => m.role === 'system')
        .map((m) => m.content)
        .join('\n\n'),
      input: messages
        .filter((m) => m.role !== 'system')
        .map(({ role, content }) => ({ role, content })),
      store: false,
      stream: true,
    }),
    signal: AbortSignal.timeout(Math.max(config.timeoutMs ?? 0, 90_000)),
  });
  if (!res.ok) throw await failed('OPENAI', res);

  let content = '';
  let usage: { input_tokens?: number; output_tokens?: number } | undefined;
  let completed = false;
  for (const line of (await res.text()).split('\n')) {
    if (!line.startsWith('data:') || line.includes('[DONE]')) continue;
    const event = JSON.parse(line.slice(5)) as {
      type: string;
      delta?: string;
      code?: string;
      response?: { usage?: typeof usage; error?: { code?: string; message?: string } | null };
    };
    if (event.type === 'response.output_text.delta') content += event.delta ?? '';
    if (event.type === 'response.completed') {
      completed = true;
      usage = event.response?.usage;
    }
    if (['response.failed', 'response.incomplete', 'error'].includes(event.type)) {
      const code = event.response?.error?.code ?? event.code;
      const status = code === 'subscription_sharing_usage_limit_exceeded' ? 429 : 502;
      throw new AIProviderError(
        'OPENAI',
        status,
        event.response?.error?.message ?? 'The answer was cut off',
        code
      );
    }
  }
  if (!completed) throw new AIProviderError('OPENAI', 502, 'The answer was cut off');

  return {
    content,
    providerType: 'OPENAI',
    modelKey,
    inputTokens: usage?.input_tokens ?? Math.ceil(JSON.stringify(messages).length / 4),
    outputTokens: usage?.output_tokens ?? Math.ceil(content.length / 4),
    cachedTokens: 0,
    latencyMs: Date.now() - start,
    // Covered by the plan
    estimatedCostUsd: 0,
  };
}

async function callSingleModel(
  req: AICompletionRequest,
  modelKey: string,
  fetchImpl: ProviderFetch
): Promise<Omit<AICompletionResponse, 'usedFallback'>> {
  const { config, messages, jsonMode } = req;
  if (config.chatgptPlan) return callChatgptPlan(req, modelKey);
  const providerFetch = (url: string, init: RequestInit) => fetchImpl(url, init, { providerType: config.providerType });
  const timeoutMs = config.timeoutMs ?? 30_000;
  const temperature = req.temperature ?? config.temperature ?? 0.3;
  const maxOutputTokens = req.maxOutputTokens ?? config.maxOutputTokens ?? 800;
  const start = Date.now();

  if (config.providerType === 'OPENAI' || config.providerType === 'OPENAI_COMPATIBLE') {
    if (!config.apiKey && config.providerType === 'OPENAI') {
      throw new AIProviderError('OPENAI', 0, 'API key is not configured');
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
        ...(config.providerType === 'OPENAI'
          ? {
              max_completion_tokens: maxOutputTokens + THINKING_HEADROOM_TOKENS,
              ...(acceptsTemperature(modelKey) ? { temperature } : {}),
            }
          : { max_tokens: maxOutputTokens, temperature }),
        ...(jsonMode ? { response_format: { type: 'json_object' } } : {}),
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!res.ok) {
      throw await failed(config.providerType, res);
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
      throw new AIProviderError('GEMINI', 0, 'API key is not configured');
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
      `${baseUrl}/models/${encodeURIComponent(modelKey)}:generateContent`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': config.apiKey },
        body: JSON.stringify({
          ...(systemMsg ? { systemInstruction: { parts: [{ text: systemMsg }] } } : {}),
          contents,
          generationConfig: {
            ...(acceptsTemperature(modelKey) ? { temperature } : {}),
            maxOutputTokens: maxOutputTokens + THINKING_HEADROOM_TOKENS,
            ...(jsonMode ? { responseMimeType: 'application/json' } : {}),
          },
        }),
        signal: AbortSignal.timeout(timeoutMs),
      }
    );

    if (!res.ok) {
      throw await failed(config.providerType, res);
    }

    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string; thought?: boolean }> } }>;
      usageMetadata?: {
        promptTokenCount?: number;
        candidatesTokenCount?: number;
        thoughtsTokenCount?: number;
      };
    };
    const content = (data.candidates?.[0]?.content?.parts ?? [])
      .filter((part) => !part.thought)
      .map((part) => part.text ?? '')
      .join('');
    const inputTokens =
      data.usageMetadata?.promptTokenCount ?? Math.ceil(JSON.stringify(messages).length / 4);
    const outputTokens =
      (data.usageMetadata?.candidatesTokenCount ?? Math.ceil(content.length / 4)) +
      (data.usageMetadata?.thoughtsTokenCount ?? 0);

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
      throw new AIProviderError('ANTHROPIC', 0, 'API key is not configured');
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
        max_tokens: maxOutputTokens + THINKING_HEADROOM_TOKENS,
        ...(acceptsTemperature(modelKey) ? { temperature } : {}),
        ...(systemMsg ? { system: systemMsg } : {}),
        messages: chatMsgs,
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!res.ok) {
      throw await failed(config.providerType, res);
    }

    const data = (await res.json()) as {
      content?: Array<{ type: string; text?: string }>;
      stop_reason?: string;
      usage?: { input_tokens?: number; output_tokens?: number };
    };
    if (data.stop_reason === 'refusal') {
      throw new AIProviderError('ANTHROPIC', 422, 'The model declined to answer this message');
    }
    // Thinking blocks can come before the text
    const content = (data.content ?? [])
      .filter((block) => block.type === 'text')
      .map((block) => block.text ?? '')
      .join('');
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
    throw await failed(config.providerType, res);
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
          if (!result.content.trim()) {
            throw new AIProviderError(result.providerType, 502, 'The model returned an empty answer');
          }
          return { ...result, usedFallback: mIdx > 0 };
        } catch (err) {
          lastErr = err;
          // A bad key or unknown model fails the same way again
          const status = err instanceof AIProviderError ? err.status : 500;
          const code = err instanceof AIProviderError ? err.code : undefined;
          const usedUp =
            code === 'insufficient_quota' || code === 'subscription_sharing_usage_limit_exceeded';
          if (usedUp || (status < 500 && status !== 429)) break;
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
    // A key can be fine while the model name isn't. Custom endpoints may not offer this lookup.
    const unknownModel = async (baseUrl: string, headers: Record<string, string>) => {
      if (config.baseUrl || config.chatgptPlan) return null;
      const res = await providerFetch(`${baseUrl}/models/${encodeURIComponent(config.modelKey)}`, {
        headers,
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.status !== 400 && res.status !== 404) return null;
      const error = `The key works, but there is no model called "${config.modelKey}". Use its ID, for example ${DEFAULT_MODELS[config.providerType]}.`;
      return { ok: false, latencyMs: Date.now() - start, error };
    };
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
          return { ok: false, latencyMs: Date.now() - start, error: await testFailure(config.providerType, res) };
        }
        const json = (await res.json()) as { data?: Array<{ id: string }> };
        const problem = config.providerType === 'OPENAI' && (await unknownModel(baseUrl, { Authorization: `Bearer ${config.apiKey}` }));
        if (problem) return problem;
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
          `${baseUrl}/models`,
          {
            headers: { 'x-goog-api-key': config.apiKey },
            signal: AbortSignal.timeout(timeoutMs),
          }
        );
        if (!res.ok) {
          return { ok: false, latencyMs: Date.now() - start, error: await testFailure(config.providerType, res) };
        }
        const json = (await res.json()) as { models?: Array<{ name: string }> };
        const problem = await unknownModel(baseUrl, { 'x-goog-api-key': config.apiKey });
        if (problem) return problem;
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
          return { ok: false, latencyMs: Date.now() - start, error: await testFailure(config.providerType, res) };
        }
        const json = (await res.json()) as { data?: Array<{ id: string }> };
        const problem = await unknownModel(baseUrl, { 'x-api-key': config.apiKey, 'anthropic-version': '2023-06-01' });
        if (problem) return problem;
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
        return { ok: false, latencyMs: Date.now() - start, error: await testFailure(config.providerType, res) };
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
      availableModels: Object.values(DEFAULT_MODELS),
    };
  }
}
