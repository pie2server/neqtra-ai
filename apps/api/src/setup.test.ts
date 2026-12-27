import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { prisma, PrismaClient } from '@neqtra/database';
import { decryptSecret, encryptSecret, verifyPassword } from '@neqtra/shared';
import { loadSettings } from './setup/settings.js';
import { createSetupApp } from './setup/setup.js';

const given = new URL(process.env.DATABASE_URL!);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'neqtra-setup-'));
const name = `setup_${crypto.randomBytes(4).toString('hex')}`;
const server = {
  host: given.hostname,
  port: Number(given.port) || 5432,
  user: decodeURIComponent(given.username),
  password: decodeURIComponent(given.password),
};
const done = vi.fn();
const app = createSetupApp({ dir, code: 'right', builtIn: server }, done);
const post = (address: string, body: object) => request(app).post(`/api/v1/setup${address}`).send({ code: 'right', ...body });
const admin = { fullName: 'Root', email: 'Root@neqtra-test.com', password: 'StrongPassword123!' };
const database = { server: null, name };
const before = { ...process.env };

afterAll(async () => {
  process.env = before;
  fs.rmSync(dir, { recursive: true, force: true });
  await prisma.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
});

describe('setting up a new server', () => {
  it('does nothing without the code from the log', async () => {
    await request(app).post('/api/v1/setup').send({ database, admin }).expect(403);
    await post('/check', { code: 'wrong', database }).expect(403);
    expect((await request(app).get('/api/v1/auth/me').expect(503)).body.error.code).toBe('SETUP_REQUIRED');
    expect(loadSettings(dir)).toBe(false);
  });

  it('explains what is wrong, and leaves a database with data alone', async () => {
    const wrong = { ...server, password: 'wrong-password', encrypted: false };
    expect((await post('/check', { database: { server: wrong, name } }).expect(422)).body.error.message).toMatch(/refused/);
    const nowhere = { ...wrong, host: '127.0.0.1', port: 1 };
    expect((await post('/check', { database: { server: nowhere, name } }).expect(422)).body.error.message).toMatch(/reached/);
    await post('/check', { database: { server: null, name: 'bad";name' } }).expect(400);
    await post('', { database, admin: { ...admin, password: 'password' } }).expect(400);
    await post('', { database, admin, recoveryKey: 'abc' }).expect(400);
    // The database of these tests: it has tables
    const used = given.pathname.slice(1);
    if (await prisma.user.count()) await post('', { database: { server: null, name: used }, admin }).expect(409);
  });

  it('creates the database, the first admin and the keys, once', async () => {
    expect((await post('/check', { database }).expect(200)).body.data.database).toBe('new');
    const { recoveryKey } = (await post('', { database, admin }).expect(200)).body.data;
    expect(done).toHaveBeenCalledOnce();

    expect(loadSettings(dir)).toBe(true);
    expect(process.env.ENCRYPTION_KEY).toBe(recoveryKey);
    expect(decryptSecret(encryptSecret('x', recoveryKey), recoveryKey)).toBe('x');
    expect(process.env.JWT_SECRET).not.toBe(process.env.JWT_REFRESH_SECRET);
    for (const f of fs.readdirSync(dir)) expect(fs.statSync(path.join(dir, f)).mode & 0o077, f).toBe(0);

    const db = new PrismaClient({ datasourceUrl: process.env.DATABASE_URL });
    const user = await db.user.findUniqueOrThrow({ where: { email: 'root@neqtra-test.com' } });
    expect(user).toMatchObject({ isPlatformAdmin: true, adminPermissions: ['*'] });
    expect(await verifyPassword(admin.password, user.passwordHash)).toBe(true);
    expect(await db.plan.count()).toBeGreaterThan(0);
    await db.$disconnect();

    // Moving to a new server: the old key is kept, so that a restored backup can be read
    const old = 'ab'.repeat(32);
    await prisma.$executeRawUnsafe(`DROP DATABASE "${name}" WITH (FORCE)`);
    const moved = await request(createSetupApp({ dir, code: 'right', builtIn: server }, done)).post('/api/v1/setup').send({ code: 'right', database, admin, recoveryKey: old });
    expect(moved.body.data.recoveryKey).toBe(old);
    loadSettings(dir);
    expect(process.env.ENCRYPTION_KEY).toBe(old);

    const again = createSetupApp({ dir, code: 'right', builtIn: server }, done);
    await request(again).post('/api/v1/setup').send({ code: 'right', database, admin }).expect(409);
  }, 120_000);
});
