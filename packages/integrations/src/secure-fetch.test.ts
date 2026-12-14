import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  OutboundRequestBlockedError,
  assertOutboundUrlAllowed,
  classifyAddress,
  parseOutboundUrl,
  planRedirect,
  setOutboundTransportForTests,
  setTestTlsCaForTests,
  resilientFetch,
  secureFetch,
  type OutboundResolver,
} from './index.js';

// Controlled DNS: no real lookups, no probes of real internal or metadata hosts.
const dnsTable: Record<string, string[]> = {
  'api.public.test': ['93.184.216.34'],
  'v6.public.test': ['2606:4700:4700::1111'],
  'private.test': ['10.0.0.5'],
  'metadata.test': ['169.254.169.254'],
  'mixed.test': ['93.184.216.34', '10.1.2.3'],
  'loop.test': ['127.0.0.1'],
  'tls-pinned.test': ['127.0.0.1'],
  'tls-wrong.test': ['127.0.0.1'],
  localhost: ['127.0.0.1'],
  'v6loop.test': ['::1'],
};
const resolver: OutboundResolver = async (host) => {
  const ips = dnsTable[host];
  if (!ips) throw new Error('ENOTFOUND');
  return ips.map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));
};

const blocked = (p: Promise<unknown>) => expect(p).rejects.toBeInstanceOf(OutboundRequestBlockedError);

describe('outbound boundary: address classification', () => {
  it.each([
    ['93.184.216.34', 'public'],
    ['2606:4700:4700::1111', 'public'],
    ['127.0.0.1', 'private'],
    ['10.20.30.40', 'private'],
    ['172.16.0.1', 'private'],
    ['192.168.1.1', 'private'],
    ['100.64.0.1', 'private'],
    ['::1', 'private'],
    ['fd12:3456::1', 'private'],
    ['::ffff:127.0.0.1', 'private'],
    ['::ffff:7f00:1', 'private'],
    ['169.254.169.254', 'blocked'],
    ['::ffff:169.254.169.254', 'blocked'],
    ['64:ff9b::a9fe:a9fe', 'blocked'], // NAT64 of metadata
    ['fd00:ec2::254', 'blocked'], // AWS IMDS IPv6
    ['fe80::1', 'blocked'],
    ['0.0.0.0', 'blocked'],
    ['::', 'blocked'],
    ['::7f00:1', 'blocked'], // IPv4-compatible
    ['2002:7f00:1::1', 'blocked'], // 6to4
    ['2001:0:4136:e378::1', 'blocked'], // Teredo
    ['224.0.0.1', 'blocked'],
    ['255.255.255.255', 'blocked'],
    ['not-an-ip', 'blocked'],
  ])('%s is %s', (ip, cls) => {
    expect(classifyAddress(ip)).toBe(cls);
  });
});

describe('outbound boundary: URL validation (default policy)', () => {
  it('allows public https destinations (by IP and by DNS)', async () => {
    await expect(assertOutboundUrlAllowed('https://api.public.test/v1', { resolver })).resolves.toBeInstanceOf(URL);
    await expect(assertOutboundUrlAllowed('https://v6.public.test/v1', { resolver })).resolves.toBeInstanceOf(URL);
    await expect(assertOutboundUrlAllowed('https://93.184.216.34/hook')).resolves.toBeInstanceOf(URL);
  });

  it.each([
    'http://localhost:11434/api',
    'http://LOCALHOST./x',
    'http://foo.localhost/x',
    'http://metadata.google.internal/computeMetadata/v1/',
    'http://127.0.0.1/',
    'http://10.0.0.1/',
    'http://[::1]/',
    'http://[0:0:0:0:0:0:0:1]/',
    'http://[fd00::1]/',
    'http://[fe80::1]/',
    'http://169.254.169.254/latest/meta-data/',
    'http://[::ffff:169.254.169.254]/',
    'http://[64:ff9b::a9fe:a9fe]/',
    // Alternate IPv4 encodings, canonicalised by the URL parser then classified
    'http://2130706433/',
    'http://0x7f000001/',
    'http://0177.0.0.1/',
    'http://127.1/',
    'http://0x7f.1/',
    'http://2852039166/', // 169.254.169.254
  ])('blocks %s', async (url) => {
    await blocked(assertOutboundUrlAllowed(url, { resolver }));
  });

  it.each(['file:///etc/passwd', 'ftp://example.com/', 'gopher://x/', 'data:text/plain,hi', 'javascript:alert(1)', 'not a url'])(
    'rejects scheme/format %s',
    async (url) => {
      await blocked(assertOutboundUrlAllowed(url, { resolver }));
    }
  );

  it('rejects embedded credentials', async () => {
    await blocked(assertOutboundUrlAllowed('https://user:pass@api.public.test/', { resolver }));
  });

  it('blocks hostnames resolving to private, metadata, or mixed public/private answers', async () => {
    await blocked(assertOutboundUrlAllowed('https://private.test/', { resolver }));
    await blocked(assertOutboundUrlAllowed('https://metadata.test/', { resolver }));
    await blocked(assertOutboundUrlAllowed('https://mixed.test/', { resolver }));
  });

  it('blocks at connect time, before any socket is opened, when DNS answers are prohibited', async () => {
    let calls = 0;
    const counting: OutboundResolver = async (h) => {
      calls++;
      return resolver(h);
    };
    await blocked(secureFetch('http://mixed.test/', { resolver: counting }));
    await blocked(secureFetch('http://metadata.test/latest/meta-data/', { resolver: counting }));
    expect(calls).toBe(2);
  });

  it('trusted self-hosted mode allows private ranges but never metadata/link-local', async () => {
    const trusted = { resolver, allowPrivateNetwork: true };
    await expect(assertOutboundUrlAllowed('http://localhost:11434/', trusted)).resolves.toBeInstanceOf(URL);
    await expect(assertOutboundUrlAllowed('http://10.0.0.5:11434/', trusted)).resolves.toBeInstanceOf(URL);
    await expect(assertOutboundUrlAllowed('http://[::1]:11434/', trusted)).resolves.toBeInstanceOf(URL);
    await blocked(assertOutboundUrlAllowed('http://169.254.169.254/', trusted));
    await blocked(assertOutboundUrlAllowed('http://metadata.test/', trusted));
    await blocked(assertOutboundUrlAllowed('http://metadata.google.internal/', trusted));
    await blocked(assertOutboundUrlAllowed('http://[fe80::1]/', trusted));
  });

  it('parseOutboundUrl blocks IP literals without DNS', () => {
    expect(() => parseOutboundUrl('http://[::ffff:7f00:1]/')).toThrow(OutboundRequestBlockedError);
  });
});

describe('outbound boundary: transport (local servers, trusted mode so loopback is reachable)', () => {
  const seen: Array<{ port: number; path: string; method: string; headers: http.IncomingHttpHeaders; body: string }> = [];
  let a: http.Server;
  let b: http.Server;
  let portA = 0;
  let portB = 0;

  const handler = (port: () => number) => (req: http.IncomingMessage, res: http.ServerResponse) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      seen.push({ port: port(), path: req.url ?? '', method: req.method ?? '', headers: req.headers, body });
      const u = new URL(req.url ?? '/', 'http://x');
      const to = u.searchParams.get('to');
      if (u.pathname === '/redirect' && to) {
        res.writeHead(Number(u.searchParams.get('code') ?? 302), { location: to });
        res.end();
      } else if (u.pathname === '/big') {
        res.end(Buffer.alloc(64 * 1024, 'a'));
      } else if (u.pathname === '/hang') {
        // never respond
      } else {
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ ok: true, port: port() }));
      }
    });
  };

  beforeAll(async () => {
    a = http.createServer(handler(() => portA));
    b = http.createServer(handler(() => portB));
    await new Promise<void>((r) => a.listen(0, '127.0.0.1', r));
    await new Promise<void>((r) => b.listen(0, '127.0.0.1', r));
    portA = (a.address() as AddressInfo).port;
    portB = (b.address() as AddressInfo).port;
  });
  afterAll(() => {
    a.closeAllConnections();
    b.closeAllConnections();
    a.close();
    b.close();
  });

  const trusted = { resolver, allowPrivateNetwork: true };

  it('default policy refuses loopback even though a server is listening there', async () => {
    await blocked(secureFetch(`http://127.0.0.1:${portA}/`));
    await blocked(secureFetch(`http://loop.test:${portA}/`, { resolver }));
  });

  it('performs a normal request and returns a standard Response', async () => {
    const res = await secureFetch(`http://loop.test:${portA}/ok`, trusted);
    expect(res.ok).toBe(true);
    expect(await res.json()).toEqual({ ok: true, port: portA });
  });

  it('DNS rebinding: resolves once per connection and connects to the validated address', async () => {
    let calls = 0;
    const rebinding: OutboundResolver = async () => {
      calls++;
      // First answer is the validated, reachable one; any second lookup would point at metadata.
      const address = calls === 1 ? '127.0.0.1' : '169.254.169.254';
      return [{ address, family: 4 }];
    };
    const res = await secureFetch(`http://rebind.test:${portA}/ok`, { resolver: rebinding, allowPrivateNetwork: true });
    expect(res.ok).toBe(true);
    expect(calls).toBe(1);
    // A later request re-resolves and is validated again: the rebound answer is refused.
    await blocked(secureFetch(`http://rebind.test:${portA}/ok`, { resolver: rebinding, allowPrivateNetwork: true }));
  });

  it('refuses redirects to metadata IPs, metadata-resolving hostnames and local names', async () => {
    for (const to of ['http://169.254.169.254/latest/meta-data/', 'http://metadata.test/', 'http://[fe80::1]/', 'file:///etc/passwd']) {
      await blocked(secureFetch(`http://loop.test:${portA}/redirect?to=${encodeURIComponent(to)}`, trusted));
    }
  });

  it('refuses redirects to private destinations under the default policy', async () => {
    // The first hop is validated exactly like a redirect hop; prove the redirect target check itself.
    await blocked(assertOutboundUrlAllowed('http://private.test/', { resolver }));
    await blocked(
      secureFetch(`http://loop.test:${portA}/redirect?to=${encodeURIComponent('http://private.test/')}`, {
        resolver,
      })
    );
  });

  it('follows a short same-policy redirect chain and enforces the hop limit', async () => {
    const final = `http://loop.test:${portB}/ok`;
    const hop2 = `http://loop.test:${portA}/redirect?to=${encodeURIComponent(final)}`;
    const res = await secureFetch(`http://loop.test:${portA}/redirect?to=${encodeURIComponent(hop2)}`, trusted);
    expect(await res.json()).toEqual({ ok: true, port: portB });
    expect(res.url).toBe(final);
    await blocked(secureFetch(`http://loop.test:${portA}/redirect?to=${encodeURIComponent(hop2)}`, { ...trusted, maxRedirects: 1 }));
  });

  it('maxRedirects: 0 returns the 3xx without following it', async () => {
    const res = await secureFetch(`http://loop.test:${portA}/redirect?to=${encodeURIComponent('http://169.254.169.254/')}`, {
      ...trusted,
      maxRedirects: 0,
    });
    expect(res.status).toBe(302);
  });

  it('never forwards secrets, headers or bodies to another origin on redirect', async () => {
    seen.length = 0;
    const target = `http://loop.test:${portB}/ok`;
    await secureFetch(`http://loop.test:${portA}/redirect?code=302&to=${encodeURIComponent(target)}`, {
      ...trusted,
      method: 'POST',
      headers: {
        Authorization: 'Bearer secret-token',
        'X-Api-Key': 'k-123',
        'X-Neqtra-Signature': 'sig',
        Cookie: 'sid=1',
        'Content-Type': 'application/json',
        'User-Agent': 'neqtra-test',
      },
      body: JSON.stringify({ secret: 'payload' }),
    });
    const second = seen.find((s) => s.port === portB)!;
    expect(second.method).toBe('GET');
    expect(second.body).toBe('');
    expect(second.headers.authorization).toBeUndefined();
    expect(second.headers['x-api-key']).toBeUndefined();
    expect(second.headers['x-neqtra-signature']).toBeUndefined();
    expect(second.headers.cookie).toBeUndefined();
    expect(second.headers['user-agent']).toBe('neqtra-test');

    // 307/308 would resend the body: refused across origins.
    await blocked(
      secureFetch(`http://loop.test:${portA}/redirect?code=307&to=${encodeURIComponent(target)}`, {
        ...trusted,
        method: 'POST',
        body: '{"secret":"payload"}',
      })
    );
  });

  it('refuses https -> http downgrade redirects (redirect planner used by secureFetch)', () => {
    const current = { url: new URL('https://api.public.test/a'), method: 'GET', headers: new Headers(), body: undefined };
    expect(() => planRedirect(current, { status: 302, location: 'http://api.public.test/b' }, { resolver })).toThrow(
      OutboundRequestBlockedError
    );
    expect(planRedirect(current, { status: 302, location: '/b' }, { resolver }).url.toString()).toBe('https://api.public.test/b');
    // Same-origin redirects keep headers; cross-origin ones keep only safe headers.
    const withAuth = { ...current, headers: new Headers({ authorization: 'Bearer x', accept: 'application/json' }) };
    expect(planRedirect(withAuth, { status: 302, location: '/b' }).headers.get('authorization')).toBe('Bearer x');
    const cross = planRedirect(withAuth, { status: 302, location: 'https://93.184.216.34/b' });
    expect(cross.headers.get('authorization')).toBeNull();
    expect(cross.headers.get('accept')).toBe('application/json');
  });

  it('enforces the response size limit and the timeout', async () => {
    await blocked(secureFetch(`http://loop.test:${portA}/big`, { ...trusted, maxResponseBytes: 1024 }));
    await expect(secureFetch(`http://loop.test:${portA}/hang`, { ...trusted, timeoutMs: 300 })).rejects.toThrow();
  });

  it('resilientFetch (all adapters) is behind the boundary and does not retry blocked requests', async () => {
    const started = Date.now();
    await blocked(resilientFetch('http://169.254.169.254/latest/meta-data/', { provider: 'TEST', maxRetries: 2 }));
    await blocked(resilientFetch(`http://127.0.0.1:${portA}/ok`, { provider: 'TEST' }));
    expect(Date.now() - started).toBeLessThan(250);
  });
});

describe('outbound boundary: HTTPS TLS certificate & SNI verification', () => {
  let tlsDir = '';
  let httpsServer: https.Server;
  let httpDowngradeTarget: http.Server;
  let httpsPort = 0;
  let httpPort = 0;
  let httpHits = 0;
  let certPem = '';
  const trusted = { allowPrivateNetwork: true, resolver };

  beforeAll(async () => {
    tlsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'neqtra-tls-'));
    const keyPath = path.join(tlsDir, 'key.pem');
    const certPath = path.join(tlsDir, 'cert.pem');
    const extPath = path.join(tlsDir, 'openssl.cnf');
    fs.writeFileSync(
      extPath,
      [
        '[req]',
        'distinguished_name = dn',
        'x509_extensions = v3_req',
        'prompt = no',
        '[dn]',
        'CN = tls-pinned.test',
        '[v3_req]',
        'basicConstraints = CA:TRUE',
        'subjectAltName = DNS:tls-pinned.test',
      ].join('\n')
    );
    execFileSync('openssl', [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-keyout',
      keyPath,
      '-out',
      certPath,
      '-days',
      '2',
      '-config',
      extPath,
    ]);
    const keyPem = fs.readFileSync(keyPath, 'utf8');
    certPem = fs.readFileSync(certPath, 'utf8');

    httpDowngradeTarget = http.createServer((_req, res) => {
      httpHits++;
      res.end('http');
    });
    await new Promise<void>((r) => httpDowngradeTarget.listen(0, '127.0.0.1', r));
    httpPort = (httpDowngradeTarget.address() as AddressInfo).port;

    httpsServer = https.createServer({ key: keyPem, cert: certPem }, (req, res) => {
      const u = new URL(req.url!, `https://tls-pinned.test:${httpsPort}`);
      if (u.pathname === '/downgrade') {
        res.writeHead(302, { location: `http://loop.test:${httpPort}/secret` });
        res.end();
        return;
      }
      if (u.pathname === '/ok') {
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ ok: true, auth: req.headers.authorization ?? null }));
        return;
      }
      res.statusCode = 404;
      res.end();
    });
    await new Promise<void>((r) => httpsServer.listen(0, '127.0.0.1', r));
    httpsPort = (httpsServer.address() as AddressInfo).port;
  });

  afterAll(async () => {
    setTestTlsCaForTests(null);
    await new Promise<void>((r) => httpsServer.close(() => r()));
    await new Promise<void>((r) => httpDowngradeTarget.close(() => r()));
    if (tlsDir) fs.rmSync(tlsDir, { recursive: true, force: true });
  });

  it('rejects untrusted self-signed certificates when CA is not trusted', async () => {
    setTestTlsCaForTests(null);
    await expect(secureFetch(`https://tls-pinned.test:${httpsPort}/ok`, trusted)).rejects.toThrow();
  });

  it('enforces SNI/SAN hostname matching even with test CA and DNS-pinning lookup', async () => {
    setTestTlsCaForTests(certPem);
    await expect(secureFetch(`https://tls-wrong.test:${httpsPort}/ok`, trusted)).rejects.toThrow();
  });

  it('completes HTTPS requests over DNS-pinned sockets when SAN & CA validate, and blocks HTTPS->HTTP downgrades', async () => {
    setTestTlsCaForTests(certPem);
    const res = await secureFetch(`https://tls-pinned.test:${httpsPort}/ok`, trusted);
    expect(res.status).toBe(200);
    expect((await res.json()).ok).toBe(true);

    await blocked(secureFetch(`https://tls-pinned.test:${httpsPort}/downgrade`, trusted));
    expect(httpHits).toBe(0);
  });
});

describe('outbound boundary: test seam', () => {
  it('refuses to replace the transport or TLS CA outside NODE_ENV=test', () => {
    const prev = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      expect(() => setOutboundTransportForTests(null)).toThrow(/only permitted in NODE_ENV=test/);
      expect(() => setTestTlsCaForTests(null)).toThrow(/only permitted in NODE_ENV=test/);
    } finally {
      process.env.NODE_ENV = prev;
    }
  });
});
