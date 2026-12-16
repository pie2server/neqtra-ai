import { OutboundRequestBlockedError, secureFetch, type SecureFetchInit } from './secure-fetch.js';

/**
 * Structured provider HTTP error preserving retryability & rate-limit metadata.
 */
export class ProviderHttpError extends Error {
  readonly status: number;
  readonly provider: string;
  readonly retryable: boolean;
  readonly rateLimited: boolean;
  readonly retryAfterMs?: number;

  constructor(input: {
    provider: string;
    status: number;
    message: string;
    retryAfterMs?: number;
    /** A provider-specific throttle carried on another status (Gmail answers some with 403). */
    rateLimit?: { retryable: boolean };
  }) {
    super(input.message);
    this.name = 'ProviderHttpError';
    this.provider = input.provider;
    this.status = input.status;
    this.rateLimited = input.status === 429 || Boolean(input.rateLimit);
    this.retryable = input.status === 429 || input.status >= 500 || Boolean(input.rateLimit?.retryable);
    this.retryAfterMs = input.retryAfterMs;
  }
}

interface RateBucket {
  timestamps: number[];
}

const providerBuckets = new Map<string, RateBucket>();

export type DistributedRateLimiter = (
  provider: string,
  maxPerWindow: number,
  windowMs: number
) => Promise<void>;

let distributedRateLimiter: DistributedRateLimiter | null = null;

/**
 * Registers a Redis-backed distributed rate limiter shared across API & worker instances.
 */
export function setDistributedRateLimiter(limiter: DistributedRateLimiter | null): void {
  distributedRateLimiter = limiter;
}

const PROVIDER_DEFAULT_RATE_LIMITS: Record<string, { max: number; windowMs: number }> = {
  GMAIL: { max: 20, windowMs: 10_000 },
  OUTLOOK: { max: 20, windowMs: 10_000 },
  SMARTLEAD: { max: 10, windowMs: 10_000 },
  INSTANTLY: { max: 15, windowMs: 10_000 },
  LEMLIST: { max: 10, windowMs: 10_000 },
  HUBSPOT: { max: 50, windowMs: 10_000 },
};

/**
 * Enforces distributed Redis rate limit (when registered) with safe fallback to
 * per-process sliding-window protection if Redis is unavailable.
 */
export async function enforceProviderRateLimit(
  provider: string,
  maxPerWindow?: number,
  windowMs?: number
): Promise<void> {
  const key = provider.toUpperCase();
  const defaults = PROVIDER_DEFAULT_RATE_LIMITS[key] ?? { max: 25, windowMs: 10_000 };
  const effectiveMax = maxPerWindow ?? defaults.max;
  const effectiveWindow = windowMs ?? defaults.windowMs;

  if (distributedRateLimiter) {
    try {
      await distributedRateLimiter(key, effectiveMax, effectiveWindow);
      return;
    } catch {
      // Safe fallback to local sliding-window limit on Redis interruption
    }
  }

  const now = Date.now();
  const bucket = providerBuckets.get(key) ?? { timestamps: [] };
  bucket.timestamps = bucket.timestamps.filter((t) => now - t < effectiveWindow);

  if (bucket.timestamps.length >= effectiveMax) {
    const oldest = bucket.timestamps[0];
    const waitMs = Math.max(50, effectiveWindow - (now - oldest));
    await new Promise((resolve) => setTimeout(resolve, Math.min(waitMs, 2_000)));
  }

  bucket.timestamps.push(Date.now());
  providerBuckets.set(key, bucket);
}

function parseRetryAfter(headerVal: string | null): number | undefined {
  if (!headerVal) return undefined;
  const sec = Number(headerVal);
  if (Number.isFinite(sec) && sec >= 0) return sec * 1000;
  const dateMs = Date.parse(headerVal);
  if (!Number.isNaN(dateMs)) return Math.max(0, dateMs - Date.now());
  return undefined;
}

export interface ResilientFetchOptions extends RequestInit {
  provider: string;
  /** Operator-trusted deployments only; never derive from tenant input. */
  allowPrivateNetwork?: boolean;
  timeoutMs?: number;
  maxRetries?: number;
  baseBackoffMs?: number;
  rateLimitPer10s?: number;
  /**
   * Set for requests that must not run twice (sending an email). Only a 429, which the provider
   * rejected, is retried; a 5xx, timeout or network error may have been accepted and is returned or thrown as is.
   */
  nonIdempotent?: boolean;
}

/**
 * Executes an external provider HTTP request with:
 * - per-provider sliding-window rate guard
 * - AbortSignal timeout
 * - exponential backoff retry on HTTP 429 / 5xx / transient network failure
 */
export async function resilientFetch(
  url: string,
  options: ResilientFetchOptions
): Promise<Response> {
  const {
    provider,
    timeoutMs = 10_000,
    maxRetries = 2,
    baseBackoffMs = 300,
    rateLimitPer10s = 25,
    nonIdempotent = false,
    ...fetchInit
  } = options;

  let lastError: unknown;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    await enforceProviderRateLimit(provider, rateLimitPer10s, 10_000);
    try {
      // All adapter traffic (tenant-supplied baseUrl/webhookUrl included) passes the outbound boundary.
      const res = await secureFetch(url, {
        ...(fetchInit as SecureFetchInit),
        timeoutMs,
      });

      if (res.status === 429 || (res.status >= 500 && !nonIdempotent)) {
        const retryAfterMs = parseRetryAfter(res.headers.get('retry-after'));
        if (attempt < maxRetries) {
          const backoff =
            retryAfterMs !== undefined
              ? Math.min(retryAfterMs, 5_000)
              : Math.round(baseBackoffMs * Math.pow(2, attempt) + Math.random() * 75);
          await new Promise((resolve) => setTimeout(resolve, backoff));
          continue;
        }
      }

      return res;
    } catch (err) {
      lastError = err;
      if (err instanceof OutboundRequestBlockedError || nonIdempotent) break;
      if (attempt < maxRetries) {
        const backoff = Math.round(baseBackoffMs * Math.pow(2, attempt) + Math.random() * 75);
        await new Promise((resolve) => setTimeout(resolve, backoff));
        continue;
      }
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error(`${provider} network request failed after retries`);
}

export async function resilientFetchJson<T = unknown>(
  url: string,
  options: ResilientFetchOptions
): Promise<{ status: number; ok: boolean; data: T; headers: Headers }> {
  const res = await resilientFetch(url, options);
  const text = await res.text();
  let parsed: unknown = {};
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = { raw: text.slice(0, 500) };
    }
  }
  return { status: res.status, ok: res.ok, data: parsed as T, headers: res.headers };
}
