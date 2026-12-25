import express from 'express';
import request from 'supertest';
import { expect, it } from 'vitest';
import { apiRateLimit } from './api-rate-limit.js';

it('limits each visitor separately and never blocks health checks or webhooks', async () => {
  const app = express();
  app.set('trust proxy', 1);
  app.use('/api', apiRateLimit(2));
  app.use((_req, res) => void res.send('ok'));
  const get = async (ip: string, path = '/api/v1/leads') =>
    (await request(app).get(path).set('X-Forwarded-For', ip)).status;

  expect([await get('203.0.113.5'), await get('203.0.113.5'), await get('203.0.113.5')]).toEqual([200, 200, 429]);
  expect(await get('198.51.100.9')).toBe(200);
  expect(await get('203.0.113.5', '/api/v1/health')).toBe(200);
  expect(await get('203.0.113.5', '/api/v1/billing/webhooks/stripe')).toBe(200);
});
