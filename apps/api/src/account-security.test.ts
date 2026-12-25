import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '@neqtra/database';
import { createApp } from './app.js';
import { passwordProblem } from './lib/password-policy.js';

/** M1 account security: D5 logout revocation (+ Q-3), D7 password rules, D8 reset and change. */
const redis = vi.hoisted(() => ({ down: false }));
vi.mock('./lib/redis.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('./lib/redis.js')>();
  return { ...real, getRedisCommandClient: async () => (redis.down ? null : real.getRedisCommandClient()) };
});

const app = createApp();
const runId = crypto.randomBytes(4).toString('hex');
const mailbox = fs.mkdtempSync(path.join(os.tmpdir(), 'neqtra-m1-mail-'));
const createdEmails: string[] = [];
const createdOrgIds: string[] = [];
const STRONG = 'Correct-Horse-Battery-9';

async function register(label: string, password = STRONG) {
  const email = `m1-${label}-${runId}@neqtra-test.com`;
  const r = await request(app).post('/api/v1/auth/register').send({ email, password, fullName: `M1 ${label}`, organizationName: `M1 ${label} ${runId}` });
  if (r.status === 201) {
    createdEmails.push(email);
    createdOrgIds.push(r.body.data.user.organizations[0].id);
  }
  return { r, email };
}
const login = (email: string, password: string) => request(app).post('/api/v1/auth/login').send({ email, password });
const me = (accessToken: string) => request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${accessToken}`);
const mails = () =>
  fs.readdirSync(mailbox).map((f) => JSON.parse(fs.readFileSync(path.join(mailbox, f), 'utf8')) as { to: string; subject: string; text: string; kind: string });
const tokenFromMail = (to: string) => {
  const m = mails().filter((x) => x.to === to).pop()!;
  return new URL(m.text.match(/https?:\/\/\S+/)![0]).searchParams.get('token')!;
};

beforeAll(() => {
  process.env.DEV_MAILBOX_DIR = mailbox;
});
beforeEach(() => {
  redis.down = false;
  for (const f of fs.readdirSync(mailbox)) fs.unlinkSync(path.join(mailbox, f));
});
afterAll(async () => {
  delete process.env.DEV_MAILBOX_DIR;
  fs.rmSync(mailbox, { recursive: true, force: true });
  for (const id of createdOrgIds) await prisma.organization.deleteMany({ where: { id } }).catch(() => {});
  for (const email of createdEmails) await prisma.user.deleteMany({ where: { email } }).catch(() => {});
});

describe('D5 logout ends the session immediately', () => {
  it('after logout the access token gets 401 on the API and the SSE stream, and the refresh token fails', async () => {
    const { r, email } = await register('logout');
    const { accessToken, refreshToken } = r.body.data;
    const orgId = r.body.data.user.organizations[0].id;
    expect((await me(accessToken)).status).toBe(200);
    expect((await request(app).post('/api/v1/auth/logout').set('Authorization', `Bearer ${accessToken}`).send({ refreshToken })).status).toBe(200);

    expect((await me(accessToken)).status).toBe(401);
    expect((await request(app).get(`/api/v1/events/stream?token=${accessToken}&organizationId=${orgId}`)).status).toBe(401);
    expect((await request(app).post('/api/v1/auth/refresh').send({ refreshToken })).status).toBe(401);
    expect((await login(email, STRONG)).status).toBe(200);
  });

  it('logging out on one device leaves the other device signed in', async () => {
    const { email } = await register('devices');
    const a = (await login(email, STRONG)).body.data;
    const b = (await login(email, STRONG)).body.data;
    await request(app).post('/api/v1/auth/logout').set('Authorization', `Bearer ${a.accessToken}`).send({ refreshToken: a.refreshToken });
    expect((await me(a.accessToken)).status).toBe(401);
    expect((await me(b.accessToken)).status).toBe(200);
  });

  it('every access token carries a unique jti', async () => {
    const { email } = await register('jti');
    const t1 = (await login(email, STRONG)).body.data.accessToken as string;
    const t2 = (await login(email, STRONG)).body.data.accessToken as string;
    const jti = (t: string) => JSON.parse(Buffer.from(t.split('.')[1], 'base64url').toString()).jti;
    expect(jti(t1)).toMatch(/^[0-9a-f-]{36}$/);
    expect(jti(t1)).not.toBe(jti(t2));
  });

  describe('Q-3 Redis unavailable during the check (provisional: closed in production, open elsewhere)', () => {
    it('development: requests are allowed and nothing crashes', async () => {
      const { r } = await register('redis-dev');
      redis.down = true;
      expect((await me(r.body.data.accessToken)).status).toBe(200);
    });
    it('production: authenticated requests are refused with 503, not treated as logged out', async () => {
      const { r } = await register('redis-prod');
      const saved = process.env.NODE_ENV;
      redis.down = true;
      process.env.NODE_ENV = 'production';
      try {
        const res = await me(r.body.data.accessToken);
        expect(res.status).toBe(503);
        expect(res.body.error.code).toBe('AUTH_CHECK_UNAVAILABLE');
      } finally {
        process.env.NODE_ENV = saved;
      }
    });
  });
});

describe('D7 password rules', () => {
  it.each([
    ['password', 'a@x.test', /too common/],
    ['12345678', 'a@x.test', /too common/],
    ['Password123', 'a@x.test', /too common/],
    ['qwertyuiop', 'a@x.test', /too common/],
    ['aaaaaaaaaaaa', 'a@x.test', /too easy/],
    ['jordan.lee-2026!', 'jordan.lee@x.test', /email/],
    ['short1!', 'a@x.test', /at least 8/],
  ])('refuses %s', (pw, email, why) => {
    expect(passwordProblem(pw, email)).toMatch(why);
  });
  it('accepts a long, unusual password without composition rules', () => {
    expect(passwordProblem('violet lanterns hum softly', 'a@x.test')).toBeNull();
    expect(passwordProblem(STRONG, 'jordan@x.test')).toBeNull();
  });
  it.each(['password', '12345678'])('register refuses %s as a field error on password', async (pw) => {
    const { r } = await register(`weak-${pw}`, pw);
    expect(r.status).toBe(400);
    expect(JSON.stringify(r.body.error)).toContain('password');
  });
  it('register refuses a password containing the email name', async () => {
    const { r } = await register('namepw', `m1-namepw-${runId}-x9!`);
    expect(r.status).toBe(400);
  });
});

describe('D8 forgot and reset password', () => {
  it('the same answer for known and unknown emails; only the known one gets a link', async () => {
    const { email } = await register('forgot');
    const known = await request(app).post('/api/v1/auth/password/forgot').send({ email });
    const unknown = await request(app).post('/api/v1/auth/password/forgot').send({ email: `nobody-${runId}@neqtra-test.com` });
    expect([known.status, unknown.status]).toEqual([200, 200]);
    expect(known.body).toEqual(unknown.body);
    // Registering sends a "confirm your email" message too
    const resets = mails().filter((m) => m.kind === 'password_reset');
    expect(resets.map((m) => m.to)).toEqual([email]);
    expect(resets[0].subject).toBe('Reset your Neqtra password');
    expect(resets[0].text).toContain('http://localhost:5173/reset-password?token=');
  });

  it('reset: single use, ends every session, old password stops working', async () => {
    const { r, email } = await register('reset');
    const old = r.body.data;
    await request(app).post('/api/v1/auth/password/forgot').send({ email });
    const token = tokenFromMail(email);
    const stored = await prisma.passwordResetToken.findFirstOrThrow({ where: { user: { email } } });
    expect(stored.tokenHash).not.toBe(token);

    const NEW = 'Brand-new-Secret-44';
    expect((await request(app).post('/api/v1/auth/password/reset').send({ token, password: NEW })).status).toBe(200);
    expect((await me(old.accessToken)).status).toBe(401);
    expect((await request(app).post('/api/v1/auth/refresh').send({ refreshToken: old.refreshToken })).status).toBe(401);
    expect((await login(email, STRONG)).status).toBe(401);
    expect((await login(email, NEW)).status).toBe(200);

    const again = await request(app).post('/api/v1/auth/password/reset').send({ token, password: 'Another-Secret-55' });
    expect(again.status).toBe(400);
    expect(again.body.error.code).toBe('INVALID_RESET_TOKEN');
  });

  it('a weak new password is refused and does not burn the link', async () => {
    const { email } = await register('reset-weak');
    await request(app).post('/api/v1/auth/password/forgot').send({ email });
    const token = tokenFromMail(email);
    expect((await request(app).post('/api/v1/auth/password/reset').send({ token, password: 'password' })).status).toBe(400);
    expect((await request(app).post('/api/v1/auth/password/reset').send({ token, password: 'Strong-enough-Phrase-7' })).status).toBe(200);
  });

  it('expired, wrong and superseded links are refused', async () => {
    const { email } = await register('reset-expired');
    await request(app).post('/api/v1/auth/password/forgot').send({ email });
    const first = tokenFromMail(email);
    await request(app).post('/api/v1/auth/password/forgot').send({ email });
    const second = tokenFromMail(email);
    const tryReset = (token: string) => request(app).post('/api/v1/auth/password/reset').send({ token, password: 'Fresh-Phrase-Here-8' });
    expect((await tryReset(first)).body.error.code).toBe('INVALID_RESET_TOKEN');
    expect((await tryReset('x'.repeat(43))).body.error.code).toBe('INVALID_RESET_TOKEN');
    await prisma.passwordResetToken.updateMany({ where: { user: { email }, usedAt: null }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await tryReset(second)).body.error.code).toBe('INVALID_RESET_TOKEN');
  });

  it('two concurrent resets with one link: exactly one succeeds', async () => {
    const { email } = await register('reset-race');
    await request(app).post('/api/v1/auth/password/forgot').send({ email });
    const token = tokenFromMail(email);
    const results = await Promise.all(
      ['Race-Phrase-One-1', 'Race-Phrase-Two-2'].map((password) => request(app).post('/api/v1/auth/password/reset').send({ token, password }))
    );
    expect(results.map((x) => x.status).sort()).toEqual([200, 400]);
  });
});

describe('D8 change password', () => {
  it('needs the current password, applies the rules, ends other sessions and keeps this one', async () => {
    const { email } = await register('change');
    const here = (await login(email, STRONG)).body.data;
    const other = (await login(email, STRONG)).body.data;
    const change = (body: Record<string, string>, token = here.accessToken) =>
      request(app).post('/api/v1/auth/password/change').set('Authorization', `Bearer ${token}`).send(body);

    const wrong = await change({ currentPassword: 'not-it-at-all', newPassword: 'Totally-New-Phrase-3' });
    expect(wrong.status).toBe(400);
    expect(wrong.body.error.code).toBe('CURRENT_PASSWORD_INCORRECT');
    expect((await change({ currentPassword: STRONG, newPassword: 'password' })).status).toBe(400);
    expect((await change({ currentPassword: STRONG, newPassword: STRONG })).status).toBe(400);

    const ok = await change({ currentPassword: STRONG, newPassword: 'Totally-New-Phrase-3' });
    expect(ok.status).toBe(200);
    expect((await me(ok.body.data.accessToken)).status).toBe(200);
    expect((await me(other.accessToken)).status).toBe(401);
    expect((await request(app).post('/api/v1/auth/refresh').send({ refreshToken: other.refreshToken })).status).toBe(401);
    expect((await login(email, STRONG)).status).toBe(401);
    expect((await login(email, 'Totally-New-Phrase-3')).status).toBe(200);
  });
  it('needs authentication', async () => {
    expect((await request(app).post('/api/v1/auth/password/change').send({ currentPassword: 'a', newPassword: 'b' })).status).toBe(401);
  });
});
