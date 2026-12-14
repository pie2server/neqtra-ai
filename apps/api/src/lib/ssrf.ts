import {
  OutboundRequestBlockedError,
  assertOutboundUrlAllowed,
  classifyAddress,
  parseOutboundUrl,
  secureFetch,
  type SecureFetchInit,
} from '@neqtra/integrations';
import { AppError, ValidationError } from '@neqtra/shared';
import { env } from '../config/env.js';

/**
 * API-facing adapters over the single outbound boundary in `@neqtra/integrations`
 * (core/secure-fetch.ts). No address or URL rules live here: this file only maps
 * boundary errors onto the API's existing error codes.
 */

/** True for loopback, private, link-local/metadata, multicast, reserved and tunnelling addresses. */
export function isPrivateOrReservedIp(ip: string): boolean {
  return classifyAddress(ip) !== 'public';
}

export function isCloudMetadataHost(hostname: string): boolean {
  try {
    parseOutboundUrl(`http://${hostname.includes(':') && !hostname.startsWith('[') ? `[${hostname}]` : hostname}/`, {
      allowPrivateNetwork: true,
    });
    return false;
  } catch {
    return true;
  }
}

/** Private-network allowance is a deployment decision (env), never a tenant one. */
export function allowsPrivateNetworkFor(providerType: string): boolean {
  return providerType === 'OLLAMA' && env.OLLAMA_ALLOW_PRIVATE_NETWORK;
}

export interface SafeUrlOptions {
  /** Operator-trusted deployments only (e.g. self-hosted Ollama); never tenant-controlled. */
  allowPrivate?: boolean;
  /** Kept for compatibility: DNS answers are now always validated. */
  resolveDns?: boolean;
}

function toApiError(err: unknown): unknown {
  if (!(err instanceof OutboundRequestBlockedError)) return err;
  if (err.reason === 'unresolvable') return new AppError(422, 'UNREACHABLE_EXTERNAL_HOST', err.message);
  if (err.reason === 'too_many_redirects') return new AppError(422, 'TOO_MANY_REDIRECTS', 'Exceeded maximum safe redirect limit');
  if (err.reason === 'response_too_large') return new AppError(422, 'EXTERNAL_RESPONSE_TOO_LARGE', err.message);
  return new ValidationError(err.message);
}

/**
 * Validates a URL before it is stored or used: http/https only, no embedded credentials,
 * no local/metadata hostnames, and every resolved address must be allowed.
 */
export async function assertSafeExternalUrl(rawUrl: string, options?: SafeUrlOptions): Promise<URL> {
  try {
    return await assertOutboundUrlAllowed(rawUrl, { allowPrivateNetwork: options?.allowPrivate });
  } catch (err) {
    throw toApiError(err);
  }
}

/**
 * Fetches through the outbound boundary: connect-time DNS pinning, validated redirects
 * (max 3 by default), no cross-origin header/body forwarding, timeout and size limits.
 */
export async function safeFetchExternalUrl(
  rawUrl: string,
  init: Omit<SecureFetchInit, 'allowPrivateNetwork' | 'resolver'> = {},
  maxRedirects = 3
): Promise<{ response: Response; finalUrl: URL }> {
  try {
    const response = await secureFetch(rawUrl, { timeoutMs: 8000, ...init, maxRedirects });
    return { response, finalUrl: new URL(response.url) };
  } catch (err) {
    throw toApiError(err);
  }
}
