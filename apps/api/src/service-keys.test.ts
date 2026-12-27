import crypto from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { prisma } from '@neqtra/database';
import { createApp } from './app.js';
import { loadServiceKeys } from './lib/platform-settings.js';

const app = createApp();
const runId = crypto.randomBytes(4).toString('hex');
const PASSWORD = 'StrongPassword123!';
const KEY = `re_${runId}_secret`;

async function register(name: string, adminPermissions?: string[]) {
  const res = await request(app)
    .post('/api/v1/auth/register')
    .send({ email: `${name}-${runId}@neqtra-test.com`, password: PASSWORD, fullName: `Test ${name}`, organizationName: `${name} ${runId}` })
    .expect(201);
  const { user, accessToken } = res.body.data;
  if (adminPermissions) await prisma.user.update({ where: { id: user.id }, data: { isPlatformAdmin: true, adminPermissions } });
  return { Authorization: `Bearer ${accessToken}` };
}
let root: Record<string, string>;
const save = (body: object, headers = root, id = 'email') => request(app).put(`/api/v1/admin/services/${id}`).set(headers).send(body);
const email = async () =>
  (await request(app).get('/api/v1/admin/services').set(root).expect(200)).body.data.find((s: { id: string }) => s.id === 'email');

beforeAll(async () => {
  vi.stubEnv('RESEND_API_KEY', '');
  vi.stubEnv('EMAIL_FROM', '');
  root = await register('root', ['*']);
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await prisma.platformSetting.deleteMany({ where: { key: { startsWith: 'secret:' } } });
  await prisma.organization.deleteMany({ where: { name: { endsWith: runId } } });
  await prisma.user.deleteMany({ where: { email: { endsWith: `${runId}@neqtra-test.com` } } });
});

describe('service keys', () => {
  it('are only for full admins who type their password', async () => {
    const values = { RESEND_API_KEY: KEY };
    await save({ password: PASSWORD, values }, await register('customer')).expect(403);
    await save({ password: PASSWORD, values }, await register('helper', ['admin:settings:manage'])).expect(403);
    await save({ password: 'WrongPassword123!', values }).expect(400);
    expect(process.env.RESEND_API_KEY).toBe('');
  });

  it('refuses a key in the wrong box and one that belongs to another service', async () => {
    await save({ password: PASSWORD, values: { RESEND_API_KEY: 'sk_live_x' } }).expect(400);
    await save({ password: PASSWORD, values: { ENCRYPTION_KEY: 'x' } }).expect(400);
    await save({ password: PASSWORD, values: { EMAIL_FROM: 'A <a@b.co>\nBcc: x' } }).expect(400);
  });

  it('work at once, survive a restart, and are never shown again', async () => {
    await save({ password: PASSWORD, values: { RESEND_API_KEY: KEY, EMAIL_FROM: 'Neqtra <no-reply@neqtra-test.com>' } }).expect(200);
    expect(await email()).toMatchObject({ ready: true, savedHere: true });
    process.env.RESEND_API_KEY = '';
    await loadServiceKeys();
    expect(process.env.RESEND_API_KEY).toBe(KEY);

    const row = await prisma.platformSetting.findUniqueOrThrow({ where: { key: 'secret:RESEND_API_KEY' } });
    const logs = await prisma.auditLog.findMany({ where: { action: 'ADMIN_SERVICE_KEYS_SAVED' } });
    const settings = await request(app).get('/api/v1/admin/settings').set(root).expect(200);
    const services = await request(app).get('/api/v1/admin/services').set(root).expect(200);
    expect(JSON.stringify([row, logs, settings.body, services.body])).not.toContain(KEY);
    expect(JSON.stringify(settings.body)).not.toContain('secret:');
    await request(app).put('/api/v1/admin/settings').set(root).send({ key: 'secret:RESEND_API_KEY', value: 'x' }).expect(400);
  });

  it('can be saved many times without locking the admin out', async () => {
    for (let i = 0; i < 11; i++) await save({ password: PASSWORD, values: { RESEND_API_KEY: KEY } }).expect(200);
  });

  it('go back to the value of the server when they are removed', async () => {
    await request(app).post('/api/v1/admin/services/email/remove').set(root).send({ password: PASSWORD }).expect(200);
    expect(process.env.RESEND_API_KEY).toBe('');
    expect(await email()).toMatchObject({ ready: false, savedHere: false });
  });
});
