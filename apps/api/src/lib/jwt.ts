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
}

export interface RefreshTokenPayload {
  sub: string;
  jti: string;
  type: 'refresh';
}

export function signAccessToken(
  payload: Omit<AccessTokenPayload, 'type' | 'iatMs'>,
  options?: { expiresIn?: SignOptions['expiresIn'] }
): string {
  return jwt.sign({ ...payload, type: 'access', iatMs: Date.now() }, env.JWT_SECRET, {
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
