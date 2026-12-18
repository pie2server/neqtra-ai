import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { env } from '../config/env.js';
import { logger } from './logger.js';

/**
 * System email (password reset). There is no real mail transport yet: sending real email needs a
 * separate approval (Phase B). Outside production each message is written to a local, git-ignored
 * folder (the dev mail catcher) and nothing leaves the machine. In production nothing is sent and
 * an error is logged, so a missing transport is visible.
 */
const DEFAULT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../.dev-mailbox');

export interface SystemEmail {
  to: string;
  subject: string;
  text: string;
  /** Short label for logs; never the recipient or content. */
  kind: string;
}

export async function deliverSystemEmail(message: SystemEmail): Promise<{ delivered: boolean }> {
  if (env.NODE_ENV === 'production') {
    logger.error({ kind: message.kind }, 'system_email.transport_not_configured');
    return { delivered: false };
  }
  const dir = process.env.DEV_MAILBOX_DIR || DEFAULT_DIR;
  await fs.mkdir(dir, { recursive: true });
  const file = path.join(dir, `${Date.now()}-${crypto.randomBytes(4).toString('hex')}.json`);
  await fs.writeFile(file, JSON.stringify({ ...message, capturedAt: new Date().toISOString() }, null, 2), { mode: 0o600 });
  logger.info({ kind: message.kind }, 'system_email.captured_in_dev_mailbox');
  return { delivered: true };
}
