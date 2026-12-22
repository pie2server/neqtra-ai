import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { secureFetch } from '@neqtra/integrations';
import { env } from '../config/env.js';
import { logger } from './logger.js';

/**
 * System email delivery (e.g. password reset).
 * Outside production, messages are written to a local git-ignored folder (.dev-mailbox)
 * so nothing leaves the machine. In production, messages are dispatched via Resend HTTPS API
 * through the SSRF-hardened secureFetch transport when RESEND_API_KEY and EMAIL_FROM are configured.
 */
const DEFAULT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../.dev-mailbox');

export interface SystemEmail {
  to: string;
  subject: string;
  text: string;
  /** Short label for logs; never the recipient or content. */
  kind: string;
}

export function isSystemEmailConfigured(): boolean {
  return Boolean(
    (process.env.RESEND_API_KEY || env.RESEND_API_KEY) &&
      (process.env.EMAIL_FROM || env.EMAIL_FROM)
  );
}

export interface SystemEmailTransport {
  (
    url: string,
    init: {
      method: string;
      headers: Record<string, string>;
      body: string;
      timeoutMs: number;
      maxRedirects: number;
    }
  ): Promise<{ ok: boolean; status: number }>;
}

export async function deliverSystemEmail(
  message: SystemEmail,
  transport: SystemEmailTransport = secureFetch
): Promise<{ delivered: boolean }> {
  const mode = process.env.NODE_ENV ?? env.NODE_ENV;
  if (mode === 'production') {
    const apiKey = process.env.RESEND_API_KEY || env.RESEND_API_KEY;
    const from = process.env.EMAIL_FROM || env.EMAIL_FROM;
    const endpoint = process.env.RESEND_API_URL || env.RESEND_API_URL;
    if (!apiKey || !from) {
      logger.error({ kind: message.kind }, 'system_email.transport_not_configured');
      return { delivered: false };
    }
    try {
      const response = await transport(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from,
          to: [message.to],
          subject: message.subject,
          text: message.text,
        }),
        timeoutMs: 10_000,
        maxRedirects: 0,
      });
      if (!response.ok) {
        logger.error({ kind: message.kind, status: response.status }, 'system_email.resend_failed');
        return { delivered: false };
      }
      logger.info({ kind: message.kind, status: response.status }, 'system_email.sent_via_resend');
      return { delivered: true };
    } catch (err) {
      logger.error(
        { kind: message.kind, reason: err instanceof Error ? err.message : 'request_failed' },
        'system_email.resend_error'
      );
      return { delivered: false };
    }
  }

  const dir = process.env.DEV_MAILBOX_DIR || DEFAULT_DIR;
  await fs.mkdir(dir, { recursive: true });
  const file = path.join(dir, `${Date.now()}-${crypto.randomBytes(4).toString('hex')}.json`);
  await fs.writeFile(
    file,
    JSON.stringify({ ...message, capturedAt: new Date().toISOString() }, null, 2),
    { mode: 0o600 }
  );
  logger.info({ kind: message.kind }, 'system_email.captured_in_dev_mailbox');
  return { delivered: true };
}
