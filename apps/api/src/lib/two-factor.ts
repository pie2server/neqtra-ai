import crypto from 'node:crypto';
import { prisma } from '@neqtra/database';
import { decryptSecret, sha256 } from '@neqtra/shared';
import { env } from '../config/env.js';

const STEP_SECONDS = 30;
const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

/** 160 random bits in the form authenticator apps take. */
export function newTwoFactorSecret(): string {
  // 32 is a whole number of times in 256, so every letter is equally likely
  return Array.from(crypto.randomBytes(32), (byte) => BASE32[byte % 32]).join('');
}

function fromBase32(text: string): Buffer {
  const bits = Array.from(text, (c) => BASE32.indexOf(c).toString(2).padStart(5, '0')).join('');
  return Buffer.from((bits.match(/.{8}/g) ?? []).map((byte) => parseInt(byte, 2)));
}

/** The 6-digit code for one 30-second step (RFC 6238, SHA-1, which every authenticator app uses). */
export function codeForStep(secret: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = crypto.createHmac('sha1', fromBase32(secret)).update(counter).digest();
  const offset = mac[mac.length - 1] & 0xf;
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

export const currentStep = () => Math.floor(Date.now() / 1000 / STEP_SECONDS);

export const twoFactorUrl = (secret: string, email: string) =>
  `otpauth://totp/${encodeURIComponent(`Neqtra:${email}`)}?secret=${secret}&issuer=Neqtra`;

export function newRecoveryCodes(): { codes: string[]; hashes: string[] } {
  const codes = Array.from({ length: 10 }, () => {
    const raw = crypto.randomBytes(8).toString('hex');
    return `${raw.slice(0, 8)}-${raw.slice(8)}`;
  });
  return { codes, hashes: codes.map(hashRecoveryCode) };
}

const hashRecoveryCode = (code: string) => sha256(code.toLowerCase().replace(/[^0-9a-f]/g, ''));

/** Checks an authenticator or recovery code and uses it up, so the same code never works twice. */
export async function spendTwoFactorCode(userId: string, input: string): Promise<boolean> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { twoFactorSecret: true } });
  if (!user?.twoFactorSecret) return false;
  const code = input.replace(/\s/g, '');

  if (/^\d{6}$/.test(code)) {
    const secret = decryptSecret(user.twoFactorSecret, env.ENCRYPTION_KEY);
    const now = currentStep();
    // One step either way, for phones whose clock is a little off
    const step = [now, now - 1, now + 1].find((s) =>
      crypto.timingSafeEqual(Buffer.from(codeForStep(secret, s)), Buffer.from(code))
    );
    if (step === undefined) return false;
    const used = await prisma.user.updateMany({
      where: { id: userId, OR: [{ twoFactorLastStep: null }, { twoFactorLastStep: { lt: step } }] },
      data: { twoFactorLastStep: step },
    });
    return used.count === 1;
  }

  const hash = hashRecoveryCode(code);
  const used = await prisma.$executeRaw`
    UPDATE "User" SET "twoFactorRecoveryCodes" = array_remove("twoFactorRecoveryCodes", ${hash})
    WHERE id = ${userId}::uuid AND "twoFactorEnabledAt" IS NOT NULL AND ${hash} = ANY("twoFactorRecoveryCodes")`;
  return used === 1;
}

/** What is cleared when two-step sign-in is turned off. */
export const TWO_FACTOR_OFF = {
  twoFactorSecret: null,
  twoFactorEnabledAt: null,
  twoFactorLastStep: null,
  twoFactorRecoveryCodes: [],
};
