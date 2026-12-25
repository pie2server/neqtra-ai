import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '@neqtra/database';
import { reportHealth } from './lib/heartbeat.js';
import * as redis from './lib/redis.js';

const URL_ = 'https://alerts.example.com/abc';
let voiceServer: 'ok' | 'down';
const sent = () =>
  vi.mocked(fetch).mock.calls.filter(([url]) => String(url).startsWith(URL_)).map(([url, init]) => [url, init?.body]);

beforeEach(() => {
  voiceServer = 'ok';
  vi.stubEnv('HEARTBEAT_URL', `${URL_}/`);
  vi.spyOn(redis, 'getRedisHealth').mockResolvedValue({ configured: true, connected: true, status: 'ready' });
  vi.spyOn(prisma.receptionist, 'count').mockResolvedValue(1);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (!String(url).startsWith(URL_) && voiceServer === 'down') throw new Error('ECONNREFUSED');
      return Response.json({ status: 'ok' });
    })
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('alerts', () => {
  it('reports that all is well', async () => {
    await reportHealth();
    expect(sent()).toEqual([[URL_, '']]);
  });
  it('raises the alarm when the voice server is down and somebody needs it', async () => {
    voiceServer = 'down';
    await reportHealth();
    expect(sent()).toEqual([[`${URL_}/fail`, expect.stringContaining('voice server')]]);
  });
  it('does not mind a missing voice server when nobody uses it', async () => {
    voiceServer = 'down';
    vi.mocked(prisma.receptionist.count).mockResolvedValue(0);
    await reportHealth();
    expect(sent()).toEqual([[URL_, '']]);
  });
  it('stays quiet when no address is set, and never stops the background jobs', async () => {
    vi.stubEnv('HEARTBEAT_URL', '');
    await reportHealth();
    expect(fetch).not.toHaveBeenCalled();
    vi.stubEnv('HEARTBEAT_URL', URL_);
    vi.mocked(fetch).mockRejectedValue(new Error('offline'));
    await expect(reportHealth()).resolves.toBeUndefined();
  });
});
