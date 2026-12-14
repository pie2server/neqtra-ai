import pino from 'pino';
import { env } from '../config/env.js';

export const logger = pino({
  level: env.NODE_ENV === 'test' ? 'silent' : env.NODE_ENV === 'production' ? 'info' : 'debug',
  redact: {
    paths: [
      'req.headers.authorization',
      'req.headers.cookie',
      'req.headers["x-api-key"]',
      'req.headers["x-neqtra-signature"]',
      'req.headers["stripe-signature"]',
      'req.headers["x-razorpay-signature"]',
      'req.headers["x-slack-signature"]',
      '*.password',
      '*.token',
      '*.accessToken',
      '*.refreshToken',
      '*.apiKey',
      '*.secret',
      '*.signingSecret',
      '*.webhookSecret',
      '*.encryptedPayload',
      '*.encryptedApiKey',
      '*.encryptedAccessToken',
      '*.encryptedRefreshToken',
      '*.encryptedSecret',
      '*.encryptedWebhookSecret',
      '*.*.password',
      '*.*.token',
      '*.*.apiKey',
      '*.*.secret',
    ],
    censor: '[REDACTED]',
  },
});
