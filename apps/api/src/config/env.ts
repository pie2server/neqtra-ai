import 'dotenv/config';
import { z } from 'zod';

const DEV_JWT_SECRET = 'dev-jwt-secret-change-in-production-0001';
const DEV_JWT_REFRESH_SECRET = 'dev-jwt-refresh-secret-change-in-production-0002';
const DEV_ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(4000),
    APP_URL: z.string().url().default('http://localhost:5173'),
    API_URL: z.string().url().default('http://localhost:4000'),
    CORS_ORIGINS: z.string().default('http://localhost:5173'),
    DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
    REDIS_URL: z.string().default('redis://localhost:6379'),
    JWT_SECRET: z.string().min(16, 'JWT_SECRET must be at least 16 characters'),
    JWT_REFRESH_SECRET: z.string().min(16, 'JWT_REFRESH_SECRET must be at least 16 characters'),
    JWT_ACCESS_EXPIRES_IN: z.string().default('15m'),
    JWT_REFRESH_EXPIRES_IN: z.string().default('7d'),
    // Lets OLLAMA providers reach loopback/private networks. Only for operator-trusted,
    // self-hosted deployments: every tenant's Ollama URL gets this allowance. Default off.
    OLLAMA_ALLOW_PRIVATE_NETWORK: z
      .enum(['true', 'false'])
      .default('false')
      .transform((v) => v === 'true'),
    // G10 transactional outbox. Requires the OutboundDelivery migration; keep false until it is applied.
    OUTBOUND_OUTBOX_ENABLED: z
      .enum(['true', 'false'])
      .default('false')
      .transform((v) => v === 'true'),
    // Lets admins open the app as a customer. Off: nobody but the customer's team sees their data.
    ADMIN_IMPERSONATION_ENABLED: z
      .enum(['true', 'false'])
      .default('false')
      .transform((v) => v === 'true'),
    ENCRYPTION_KEY: z
      .string()
      .regex(/^[0-9a-fA-F]{64}$/, 'ENCRYPTION_KEY must be a 64-char hex string')
      .default(DEV_ENCRYPTION_KEY),
    RESEND_API_KEY: z.string().trim().optional(),
    EMAIL_FROM: z.string().trim().optional(),
    RESEND_API_URL: z.string().url().default('https://api.resend.com/emails'),
  })
  .superRefine((val, ctx) => {
    if (val.NODE_ENV === 'production') {
      if (val.JWT_SECRET === DEV_JWT_SECRET) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['JWT_SECRET'],
          message: 'Default dev JWT_SECRET is forbidden in production',
        });
      }
      if (val.JWT_REFRESH_SECRET === DEV_JWT_REFRESH_SECRET) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['JWT_REFRESH_SECRET'],
          message: 'Default dev JWT_REFRESH_SECRET is forbidden in production',
        });
      }
      if (val.JWT_SECRET === val.JWT_REFRESH_SECRET) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['JWT_REFRESH_SECRET'],
          message: 'JWT_REFRESH_SECRET must differ from JWT_SECRET in production',
        });
      }
      if (val.ENCRYPTION_KEY.toLowerCase() === DEV_ENCRYPTION_KEY) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['ENCRYPTION_KEY'],
          message: 'Default dev ENCRYPTION_KEY is forbidden in production',
        });
      }
    }
  });

const parsed = envSchema.safeParse({
  NODE_ENV: process.env.NODE_ENV,
  PORT: process.env.PORT,
  APP_URL: process.env.APP_URL,
  API_URL: process.env.API_URL,
  CORS_ORIGINS: process.env.CORS_ORIGINS,
  DATABASE_URL:
    process.env.DATABASE_URL ??
    (process.env.NODE_ENV === 'production'
      ? ''
      : 'postgresql://neqtra:neqtra_dev_password@localhost:5432/neqtra_ai?schema=public'),
  REDIS_URL: process.env.REDIS_URL,
  OLLAMA_ALLOW_PRIVATE_NETWORK: process.env.OLLAMA_ALLOW_PRIVATE_NETWORK,
  OUTBOUND_OUTBOX_ENABLED: process.env.OUTBOUND_OUTBOX_ENABLED,
  // Its own tests still cover it
  ADMIN_IMPERSONATION_ENABLED:
    process.env.ADMIN_IMPERSONATION_ENABLED ??
    (process.env.NODE_ENV === 'test' ? 'true' : undefined),
  JWT_SECRET:
    process.env.JWT_SECRET ?? (process.env.NODE_ENV === 'production' ? '' : DEV_JWT_SECRET),
  JWT_REFRESH_SECRET:
    process.env.JWT_REFRESH_SECRET ??
    (process.env.NODE_ENV === 'production' ? '' : DEV_JWT_REFRESH_SECRET),
  JWT_ACCESS_EXPIRES_IN: process.env.JWT_ACCESS_EXPIRES_IN,
  JWT_REFRESH_EXPIRES_IN: process.env.JWT_REFRESH_EXPIRES_IN,
  ENCRYPTION_KEY: process.env.ENCRYPTION_KEY,
  RESEND_API_KEY: process.env.RESEND_API_KEY,
  EMAIL_FROM: process.env.EMAIL_FROM,
  RESEND_API_URL: process.env.RESEND_API_URL,
});

if (!parsed.success) {
  console.error('Invalid environment configuration:', parsed.error.flatten().fieldErrors);
  process.exit(1);
}

export const env = parsed.data;
