import { prisma } from '@neqtra/database';
import { env } from '../../config/env.js';
import { deliverSystemEmail } from '../../lib/dev-mailbox.js';
import { signEmailToken } from '../../lib/jwt.js';
import { logger } from '../../lib/logger.js';

export function sendEmailVerification(user: { id: string; email: string }) {
  return deliverSystemEmail({
    kind: 'verify_email',
    to: user.email,
    subject: 'Confirm your email for Neqtra',
    text: `Open this link within 3 days to confirm your email address:\n${env.APP_URL}/verify-email?token=${signEmailToken({ sub: user.id, email: user.email })}\n\nIf you did not sign up for Neqtra, ignore this email.`,
  });
}

/** "Chrome on macOS", or the program's own name when it is not a browser we know. */
export function deviceName(userAgent: string | null | undefined): string {
  const ua = userAgent ?? '';
  const browser = [
    [/Edg/, 'Edge'],
    [/OPR|Opera/, 'Opera'],
    [/Firefox|FxiOS/, 'Firefox'],
    [/Chrome|CriOS/, 'Chrome'],
    [/Safari/, 'Safari'],
  ].find(([re]) => (re as RegExp).test(ua))?.[1];
  const system = [
    [/iPhone|iPad/, 'iOS'],
    [/Android/, 'Android'],
    [/Mac OS X|Macintosh/, 'macOS'],
    [/Windows/, 'Windows'],
    [/Linux/, 'Linux'],
  ].find(([re]) => (re as RegExp).test(ua))?.[1];
  if (browser) return system ? `${browser} on ${system}` : String(browser);
  return ua.split(/[\s/]/)[0]?.slice(0, 40) || 'Unknown device';
}

/** Tells people about changes and sign-ins that someone else could have made. Never holds up the request. */
export function sendSecurityNotice(user: { email: string }, subject: string, text: string): void {
  deliverSystemEmail({
    kind: 'security_notice',
    to: user.email,
    subject,
    text: `${text}\n\nIf this was not you, reset your password now: ${env.APP_URL}/forgot-password`,
  }).catch((err) => logger.error({ err: (err as Error).message }, 'security_notice.failed'));
}

/** Call before the new session is saved. The very first sign-in is not news. */
export async function noticeNewDevice(
  user: { id: string; email: string },
  meta: { userAgent?: string; ipAddress?: string }
): Promise<void> {
  const [known, any] = await Promise.all([
    prisma.refreshToken.count({ where: { userId: user.id, userAgent: meta.userAgent ?? null } }),
    prisma.refreshToken.count({ where: { userId: user.id } }),
  ]);
  if (known || !any) return;
  sendSecurityNotice(
    user,
    'New sign-in to your Neqtra account',
    `Someone signed in to your account.\n\nDevice: ${deviceName(meta.userAgent)}\nNetwork address: ${meta.ipAddress ?? 'unknown'}\nTime: ${new Date().toUTCString()}`
  );
}
