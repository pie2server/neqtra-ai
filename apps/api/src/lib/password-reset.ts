import crypto from 'node:crypto';
import { prisma } from '@neqtra/database';
import { sha256 } from '@neqtra/shared';
import { env } from '../config/env.js';
import { deliverSystemEmail } from './dev-mailbox.js';

const RESET_TOKEN_TTL_MS = 30 * 60 * 1000;

/** Emails a single-use reset link. Only the newest link works. */
export async function sendPasswordReset(user: {
  id: string;
  email: string;
}): Promise<{ delivered: boolean }> {
  const token = crypto.randomBytes(32).toString('base64url');
  await prisma.$transaction([
    prisma.passwordResetToken.updateMany({
      where: { userId: user.id, usedAt: null },
      data: { usedAt: new Date() },
    }),
    prisma.passwordResetToken.create({
      data: {
        userId: user.id,
        tokenHash: sha256(token),
        expiresAt: new Date(Date.now() + RESET_TOKEN_TTL_MS),
      },
    }),
  ]);
  return deliverSystemEmail({
    kind: 'password_reset',
    to: user.email,
    subject: 'Reset your Neqtra password',
    text: `Use this link within 30 minutes to choose a new password:\n${env.APP_URL}/reset-password?token=${token}\n\nIf you did not ask for this, ignore this email.`,
  });
}
