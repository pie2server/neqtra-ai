import crypto from 'node:crypto';
import jwt, { type SignOptions } from 'jsonwebtoken';
import { env } from '../config/env.js';

const ONLY_HS256 = { algorithms: ['HS256' as const] };

export interface AccessTokenImpersonationClaim {
  sessionId: string;
  adminUserId: string;
  organizationId: string;
  reason: string;
}

export interface AccessTokenPayload {
  sub: string;
  email: string;
  isPlatformAdmin: boolean;
  impersonation?: AccessTokenImpersonationClaim;
  type: 'access';
  /** Issue time in ms; JWT iat is whole seconds, too coarse to compare with session revocation. */
  iatMs?: number;
  /** Per-token id, so logout can deny this one token (D5). Absent on tokens issued before D5. */
  jti?: string;
  /** The signed-in device this token belongs to (its refresh token family). */
  sid?: string;
  /** Expiry (seconds), set by jsonwebtoken. */
  exp?: number;
}

export interface RefreshTokenPayload {
  sub: string;
  jti: string;
  type: 'refresh';
}

export function signAccessToken(
  payload: Omit<AccessTokenPayload, 'type' | 'iatMs' | 'jti' | 'exp'>,
  options?: { expiresIn?: SignOptions['expiresIn'] }
): string {
  return jwt.sign({ ...payload, type: 'access', iatMs: Date.now(), jti: crypto.randomUUID() }, env.JWT_SECRET, {
    expiresIn: (options?.expiresIn ?? env.JWT_ACCESS_EXPIRES_IN) as SignOptions['expiresIn'],
  });
}

export function verifyAccessToken(token: string): AccessTokenPayload {
  const decoded = jwt.verify(token, env.JWT_SECRET, ONLY_HS256) as AccessTokenPayload;
  if (decoded.type !== 'access') {
    throw new Error('Invalid token type');
  }
  return decoded;
}

export function signRefreshToken(payload: Omit<RefreshTokenPayload, 'type'>): string {
  return jwt.sign({ ...payload, type: 'refresh' }, env.JWT_REFRESH_SECRET, {
    expiresIn: env.JWT_REFRESH_EXPIRES_IN as SignOptions['expiresIn'],
  });
}

export function verifyRefreshToken(token: string): RefreshTokenPayload {
  const decoded = jwt.verify(token, env.JWT_REFRESH_SECRET, ONLY_HS256) as RefreshTokenPayload;
  if (decoded.type !== 'refresh') {
    throw new Error('Invalid token type');
  }
  return decoded;
}

/** Lets one device approve one AI reply from its notification, without being signed in there. */
export interface ApproveTokenPayload {
  approvalId: string;
  deviceId: string;
}

export function signApproveToken(payload: ApproveTokenPayload): string {
  return jwt.sign({ ...payload, type: 'approve' }, env.JWT_SECRET, { expiresIn: '24h' });
}

export function verifyApproveToken(token: string): ApproveTokenPayload {
  const decoded = jwt.verify(token, env.JWT_SECRET, ONLY_HS256) as ApproveTokenPayload & { type: string };
  if (decoded.type !== 'approve') throw new Error('Invalid token type');
  return decoded;
}

/** After the right password: proves it for 5 minutes, while the person enters their code. */
export function signTwoFactorToken(userId: string): string {
  return jwt.sign({ sub: userId, type: 'two-factor', iatMs: Date.now() }, env.JWT_SECRET, { expiresIn: '5m' });
}

export function verifyTwoFactorToken(token: string): { sub: string; iatMs: number } {
  const decoded = jwt.verify(token, env.JWT_SECRET, ONLY_HS256) as { sub: string; iatMs: number; type: string };
  if (decoded.type !== 'two-factor') throw new Error('Invalid token type');
  return decoded;
}

/** The link in the "confirm your email" message. It names the address, so it can't confirm another. */
export function signEmailToken(payload: { sub: string; email: string }): string {
  return jwt.sign({ ...payload, type: 'verify-email' }, env.JWT_SECRET, { expiresIn: '3d' });
}

export function verifyEmailToken(token: string): { sub: string; email: string } {
  const decoded = jwt.verify(token, env.JWT_SECRET, ONLY_HS256) as { sub: string; email: string; type: string };
  if (decoded.type !== 'verify-email') throw new Error('Invalid token type');
  return decoded;
}
