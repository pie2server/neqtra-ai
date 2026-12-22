import crypto from 'node:crypto';
import jwt, { type SignOptions } from 'jsonwebtoken';
import { env } from '../config/env.js';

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
  const decoded = jwt.verify(token, env.JWT_SECRET) as AccessTokenPayload;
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
  const decoded = jwt.verify(token, env.JWT_REFRESH_SECRET) as RefreshTokenPayload;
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
  const decoded = jwt.verify(token, env.JWT_SECRET) as ApproveTokenPayload & { type: string };
  if (decoded.type !== 'approve') throw new Error('Invalid token type');
  return decoded;
}
