/**
 * The single outbound HTTP security boundary for tenant-influenced destinations.
 *
 * - Only http/https, no embedded credentials, no local/metadata hostnames.
 * - Every IP the socket may connect to is checked inside the socket's own DNS `lookup`
 *   hook, so the address that was validated is the address that is connected to
 *   (no second resolution => no DNS rebinding window). IP-literal hosts are checked directly.
 * - Redirects are followed manually (max 3 by default); every hop is re-validated, https->http
 *   downgrades are refused, and caller headers/bodies never cross to another origin.
 * - Bounded by a timeout and a response-size limit. Responses are returned as a standard
 *   `Response`, so callers keep using `res.ok`, `res.json()`, `res.text()`.
 *
 * `allowPrivateNetwork` relaxes only loopback/RFC1918/ULA/CGNAT. It is for operator-trusted
 * deployments (e.g. a self-hosted Ollama) and must never be derived from tenant input.
 * Link-local/metadata, multicast, reserved and tunnelling ranges are always refused.
 */
import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';

export type OutboundBlockReason = 'policy' | 'unresolvable' | 'too_many_redirects' | 'response_too_large';

export class OutboundRequestBlockedError extends Error {
  readonly code = 'OUTBOUND_DESTINATION_BLOCKED';
  constructor(
    message: string,
    readonly reason: OutboundBlockReason = 'policy'
  ) {
    super(message);
    this.name = 'OutboundRequestBlockedError';
  }
}

export type AddressClass = 'public' | 'private' | 'blocked';

export interface ResolvedAddress {
  address: string;
  family: number;
}
export type OutboundResolver = (hostname: string) => Promise<ResolvedAddress[]>;

export interface OutboundPolicy {
  allowPrivateNetwork?: boolean;
  /** DNS resolver; defaults to the OS resolver. Injectable for tests only. */
  resolver?: OutboundResolver;
}

export interface SecureFetchInit extends OutboundPolicy {
  method?: string;
  headers?: ConstructorParameters<typeof Headers>[0];
  body?: string | Uint8Array | ArrayBuffer | URLSearchParams | null;
  signal?: AbortSignal | null;
  timeoutMs?: number;
  maxRedirects?: number;
  maxResponseBytes?: number;
}

const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_REDIRECTS = 3;
const DEFAULT_MAX_RESPONSE_BYTES = 5 * 1024 * 1024;

const BLOCKED_HOSTNAMES = new Set(['metadata', 'metadata.google.internal', 'instance-data']);
const LOCAL_HOSTNAME = /(^|\.)(localhost|local|internal|localdomain|home\.arpa)$/;

// ---------------------------------------------------------------------------
// Address classification
// ---------------------------------------------------------------------------

type Cidr = [bytes: number[], prefix: number];

function parseIPv4(ip: string): number[] | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  const bytes = parts.map((p) => (/^\d{1,3}$/.test(p) ? Number(p) : NaN));
  return bytes.every((b) => b >= 0 && b <= 255) ? bytes : null;
}

function parseIPv6(input: string): number[] | null {
  let ip = input.split('%')[0] ?? '';
  // Embedded dotted IPv4 tail (e.g. ::ffff:127.0.0.1)
  const dotted = /(\d{1,3}(?:\.\d{1,3}){3})$/.exec(ip);
  let tail: number[] = [];
  if (dotted) {
    const v4 = parseIPv4(dotted[1]!);
    if (!v4) return null;
    tail = v4;
    ip = ip.slice(0, -dotted[1]!.length) + '0:0';
  }
  const halves = ip.split('::');
  if (halves.length > 2) return null;
  const toGroups = (s: string) => (s ? s.split(':') : []);
  const head = toGroups(halves[0]!);
  const rest = halves.length === 2 ? toGroups(halves[1]!) : [];
  const missing = 8 - head.length - rest.length;
  if ((halves.length === 2 && missing < 1) || (halves.length === 1 && missing !== 0)) return null;
  const groups = [...head, ...Array<string>(halves.length === 2 ? missing : 0).fill('0'), ...rest];
  const bytes: number[] = [];
  for (const g of groups) {
    if (!/^[0-9a-f]{1,4}$/i.test(g)) return null;
    const v = parseInt(g, 16);
    bytes.push(v >> 8, v & 0xff);
  }
  if (tail.length) bytes.splice(12, 4, ...tail);
  return bytes.length === 16 ? bytes : null;
}

const cidr4 = (s: string): Cidr => {
  const [ip, p] = s.split('/');
  return [parseIPv4(ip!)!, Number(p)];
};
const cidr6 = (s: string): Cidr => {
  const [ip, p] = s.split('/');
  return [parseIPv6(ip!)!, Number(p)];
};

function inCidr(bytes: number[], [net, prefix]: Cidr): boolean {
  for (let bit = 0; bit < prefix; bit++) {
    const i = bit >> 3;
    const mask = 0x80 >> (bit & 7);
    if ((bytes[i]! & mask) !== (net[i]! & mask)) return false;
  }
  return true;
}

const V4_BLOCKED = [
  '0.0.0.0/8', '169.254.0.0/16', '192.0.0.0/24', '192.0.2.0/24', '192.88.99.0/24',
  '198.51.100.0/24', '203.0.113.0/24', '224.0.0.0/4', '240.0.0.0/4',
].map(cidr4);
const V4_PRIVATE = ['10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '198.18.0.0/15'].map(cidr4);
const V6_BLOCKED = [
  '::/128', '::/96' /* IPv4-compatible */, '64:ff9b:1::/48', '100::/64', '2001::/23' /* incl. Teredo */,
  '2001:db8::/32', '2002::/16' /* 6to4 */, 'fe80::/10', 'fec0::/10', 'ff00::/8', 'fd00:ec2::254/128',
].map(cidr6);
const V6_PRIVATE = ['::1/128', 'fc00::/7'].map(cidr6);
const V6_V4_MAPPED = cidr6('::ffff:0:0/96');
const V6_NAT64 = cidr6('64:ff9b::/96');

function classifyV4(bytes: number[]): AddressClass {
  if (V4_BLOCKED.some((c) => inCidr(bytes, c))) return 'blocked';
  if (V4_PRIVATE.some((c) => inCidr(bytes, c))) return 'private';
  return 'public';
}

/** Classifies a literal IP. Anything that is not a valid IP is 'blocked'. */
export function classifyAddress(ip: string): AddressClass {
  const cleaned = ip.replace(/^\[|\]$/g, '');
  if (net.isIPv4(cleaned)) return classifyV4(parseIPv4(cleaned)!);
  if (!net.isIPv6(cleaned)) return 'blocked';
  const bytes = parseIPv6(cleaned);
  if (!bytes) return 'blocked';
  // Embedded IPv4 forms are judged by the IPv4 they reach.
  if (inCidr(bytes, V6_V4_MAPPED) || inCidr(bytes, V6_NAT64)) return classifyV4(bytes.slice(12));
  if (inCidr(bytes, V6_PRIVATE[0]!)) return 'private'; // ::1 sits inside the blocked ::/96 below
  if (V6_BLOCKED.some((c) => inCidr(bytes, c))) return 'blocked';
  if (V6_PRIVATE.some((c) => inCidr(bytes, c))) return 'private';
  return 'public';
}

function assertAddressAllowed(ip: string, policy: OutboundPolicy, hostLabel: string): void {
  const cls = classifyAddress(ip);
  if (cls === 'blocked' || (cls === 'private' && !policy.allowPrivateNetwork)) {
    throw new OutboundRequestBlockedError(
      `Outbound request to ${hostLabel} blocked: destination is a restricted network address`
    );
  }
}

// ---------------------------------------------------------------------------
// URL validation
// ---------------------------------------------------------------------------

const defaultResolver: OutboundResolver = (hostname) =>
  dns.promises.lookup(hostname, { all: true, verbatim: true });

/** Syntactic checks only (scheme, credentials, hostname); returns the parsed URL. */
export function parseOutboundUrl(rawUrl: string | URL, policy: OutboundPolicy = {}): URL {
  let url: URL;
  try {
    url = new URL(String(rawUrl));
  } catch {
    throw new OutboundRequestBlockedError('Outbound request blocked: invalid URL');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new OutboundRequestBlockedError('Outbound request blocked: only http and https URLs are permitted');
  }
  if (url.username || url.password) {
    throw new OutboundRequestBlockedError('Outbound request blocked: embedded credentials are not permitted');
  }
  // WHATWG URL already canonicalises decimal/hex/octal/short IPv4 forms (e.g. 2130706433, 0x7f.1).
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!host || BLOCKED_HOSTNAMES.has(host)) {
    throw new OutboundRequestBlockedError('Outbound request blocked: restricted hostname');
  }
  if (net.isIP(host)) {
    assertAddressAllowed(host, policy, host);
  } else if (LOCAL_HOSTNAME.test(host) && !policy.allowPrivateNetwork) {
    throw new OutboundRequestBlockedError(`Outbound request to ${host} blocked: local hostname`);
  }
  return url;
}

/**
 * Full check for storing a URL (connect / credential rotation): syntax plus every
 * DNS answer. The request path re-checks at connect time regardless.
 */
export async function assertOutboundUrlAllowed(rawUrl: string | URL, policy: OutboundPolicy = {}): Promise<URL> {
  const url = parseOutboundUrl(rawUrl, policy);
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(host)) return url;
  let answers: ResolvedAddress[];
  try {
    answers = await (policy.resolver ?? defaultResolver)(host);
  } catch {
    throw new OutboundRequestBlockedError(`Outbound request blocked: could not resolve ${host}`, 'unresolvable');
  }
  if (!answers.length) throw new OutboundRequestBlockedError(`Outbound request blocked: could not resolve ${host}`, 'unresolvable');
  for (const a of answers) assertAddressAllowed(a.address, policy, host);
  return url;
}

// ---------------------------------------------------------------------------
// Request execution
// ---------------------------------------------------------------------------

/** Headers safe to carry to a different origin after a redirect. */
const CROSS_ORIGIN_SAFE_HEADERS = new Set(['accept', 'accept-language', 'user-agent']);

function toBodyBuffer(body: SecureFetchInit['body']): Buffer | undefined {
  if (body == null) return undefined;
  if (typeof body === 'string') return Buffer.from(body);
  if (body instanceof URLSearchParams) return Buffer.from(body.toString());
  if (body instanceof ArrayBuffer) return Buffer.from(body);
  if (body instanceof Uint8Array) return Buffer.from(body);
  throw new TypeError('secureFetch: unsupported request body type');
}

interface RawResponse {
  status: number;
  statusText: string;
  headers: Headers;
  body: Buffer;
}

function requestOnce(
  url: URL,
  method: string,
  headers: Headers,
  body: Buffer | undefined,
  policy: OutboundPolicy,
  signal: AbortSignal,
  maxResponseBytes: number
): Promise<RawResponse> {
  const resolver = policy.resolver ?? defaultResolver;
  const host = url.hostname.replace(/^\[|\]$/g, '');

  // Runs inside the socket connect: the addresses validated here are the ones connected to.
  const lookup = (
    hostname: string,
    options: { all?: boolean },
    cb: (err: Error | null, address?: string | ResolvedAddress[], family?: number) => void
  ) => {
    resolver(hostname).then(
      (answers) => {
        try {
          if (!answers.length) throw new OutboundRequestBlockedError(`Outbound request blocked: could not resolve ${hostname}`, 'unresolvable');
          for (const a of answers) assertAddressAllowed(a.address, policy, hostname);
        } catch (err) {
          cb(err as Error);
          return;
        }
        if (options.all) cb(null, answers);
        else cb(null, answers[0]!.address, answers[0]!.family);
      },
      (err: Error) => cb(err)
    );
  };

  const headerObj: Record<string, string> = {};
  headers.forEach((v, k) => {
    if (k !== 'accept-encoding' && k !== 'host' && k !== 'content-length') headerObj[k] = v;
  });
  if (body) headerObj['content-length'] = String(body.length);

  const transport = url.protocol === 'https:' ? https : http;
  const tlsCa =
    url.protocol === 'https:' && process.env.NODE_ENV === 'test' && testTlsCaOverride
      ? { ca: testTlsCaOverride }
      : {};
  return new Promise<RawResponse>((resolve, reject) => {
    const req = transport.request(
      {
        protocol: url.protocol,
        hostname: host,
        port: url.port || undefined,
        path: `${url.pathname}${url.search}`,
        method,
        headers: headerObj,
        agent: false, // fresh socket per request: never reuse a connection to another host
        lookup: net.isIP(host) ? undefined : (lookup as never),
        servername: net.isIP(host) ? undefined : host, // TLS still verifies the original hostname
        rejectUnauthorized: true,
        ...tlsCa,
        signal,
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > maxResponseBytes) {
            res.destroy();
            reject(new OutboundRequestBlockedError('Outbound response exceeded the maximum allowed size', 'response_too_large'));
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () => {
          const h = new Headers();
          for (const [k, v] of Object.entries(res.headers)) {
            if (Array.isArray(v)) v.forEach((x) => h.append(k, x));
            else if (v !== undefined) h.set(k, v);
          }
          resolve({ status: res.statusCode ?? 0, statusText: res.statusMessage ?? '', headers: h, body: Buffer.concat(chunks) });
        });
        res.on('error', reject);
      }
    );
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

type OutboundTransport = typeof requestOnce;
let transportOverride: OutboundTransport | null = null;
let testTlsCaOverride: string | Buffer | null = null;

/**
 * Test-only: register a test CA certificate for `https.request` fixtures while keeping
 * full TLS certificate and SAN hostname verification enabled (`rejectUnauthorized: true`).
 * Refuses to install outside NODE_ENV=test.
 */
export function setTestTlsCaForTests(ca: string | Buffer | null): void {
  if (process.env.NODE_ENV !== 'test') {
    throw new Error('Test TLS CA override is only permitted in NODE_ENV=test');
  }
  testTlsCaOverride = ca;
}

/**
 * Test-only: replace the socket layer (e.g. so existing suites can keep mocking global fetch).
 * URL/IP-literal policy, redirect re-validation and header stripping still run in secureFetch;
 * only the connect-time DNS pinning is bypassed. Refuses to install outside NODE_ENV=test.
 */
export function setOutboundTransportForTests(transport: OutboundTransport | null): void {
  if (process.env.NODE_ENV !== 'test') {
    throw new Error('Outbound transport override is only permitted in NODE_ENV=test');
  }
  transportOverride = transport;
}

/** Test transport that sends through the current global fetch (respects vi.spyOn mocks). */
export const fetchTransportForTests: OutboundTransport = async (url, method, headers, body, _policy, signal, maxResponseBytes) => {
  const res = await globalThis.fetch(url.toString(), {
    method,
    headers,
    body: body ? new Uint8Array(body) : undefined,
    signal,
    redirect: 'manual',
  });
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > maxResponseBytes) {
    throw new OutboundRequestBlockedError('Outbound response exceeded the maximum allowed size', 'response_too_large');
  }
  return { status: res.status, statusText: res.statusText, headers: res.headers, body: buf };
};

/**
 * fetch-compatible request through the outbound security boundary.
 * The returned Response's `url` is the final (post-redirect) URL.
 */
export async function secureFetch(rawUrl: string | URL, init: SecureFetchInit = {}): Promise<Response> {
  const policy: OutboundPolicy = { allowPrivateNetwork: init.allowPrivateNetwork, resolver: init.resolver };
  const maxRedirects = init.maxRedirects ?? DEFAULT_MAX_REDIRECTS;
  const maxResponseBytes = init.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES;
  const timeout = AbortSignal.timeout(init.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  const signal = init.signal ? AbortSignal.any([init.signal, timeout]) : timeout;

  let url = parseOutboundUrl(rawUrl, policy);
  let method = (init.method ?? 'GET').toUpperCase();
  let headers = new Headers(init.headers);
  let body = toBodyBuffer(init.body);
  if (init.body instanceof URLSearchParams && !headers.has('content-type')) {
    headers.set('content-type', 'application/x-www-form-urlencoded;charset=UTF-8');
  }

  for (let hop = 0; ; hop++) {
    const res = await (transportOverride ?? requestOnce)(url, method, headers, body, policy, signal, maxResponseBytes);
    const location = res.headers.get('location');
    const isRedirect = [301, 302, 303, 307, 308].includes(res.status) && location;

    if (!isRedirect || maxRedirects === 0) {
      const noBody = res.status === 204 || res.status === 304 || method === 'HEAD';
      const response = new Response(noBody ? null : new Uint8Array(res.body), {
        status: res.status < 200 ? 502 : res.status,
        statusText: res.statusText,
        headers: res.headers,
      });
      Object.defineProperty(response, 'url', { value: url.toString() });
      return response;
    }
    if (hop >= maxRedirects) {
      throw new OutboundRequestBlockedError('Outbound request blocked: too many redirects', 'too_many_redirects');
    }

    ({ url, method, headers, body } = planRedirect(
      { url, method, headers, body },
      { status: res.status, location: location! },
      policy
    ));
  }
}

interface PendingRequest {
  url: URL;
  method: string;
  headers: Headers;
  body: Buffer | undefined;
}

/**
 * Decides the next hop of a redirect: re-validates the target, refuses https->http,
 * and drops everything but safe headers (and any body) when the origin changes.
 */
export function planRedirect(
  current: PendingRequest,
  redirect: { status: number; location: string },
  policy: OutboundPolicy = {}
): PendingRequest {
  const next = parseOutboundUrl(new URL(redirect.location, current.url), policy);
  if (current.url.protocol === 'https:' && next.protocol === 'http:') {
    throw new OutboundRequestBlockedError('Outbound request blocked: redirect downgrades https to http');
  }
  let { method, body } = current;
  let headers = new Headers(current.headers);
  const crossOrigin = next.origin !== current.url.origin;
  if (redirect.status === 303 || ((redirect.status === 301 || redirect.status === 302) && method === 'POST')) {
    method = method === 'HEAD' ? 'HEAD' : 'GET';
    body = undefined;
    headers.delete('content-type');
  } else if (crossOrigin && body) {
    throw new OutboundRequestBlockedError('Outbound request blocked: refusing to resend a request body to another origin');
  }
  if (crossOrigin) {
    const safe = new Headers();
    headers.forEach((v, k) => {
      if (CROSS_ORIGIN_SAFE_HEADERS.has(k)) safe.set(k, v);
    });
    headers = safe;
  }
  return { url: next, method, headers, body };
}
