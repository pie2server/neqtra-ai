import { Router, type Request } from 'express';
import { z } from 'zod';
import { prisma } from '@neqtra/database';
import { AppError, ConflictError, NotFoundError, UnauthorizedError, encryptSecret, verifyPassword } from '@neqtra/shared';
import { env } from '../../config/env.js';
import { clearSignInAttempts, takeAttempt, takeSignInAttempt } from '../../lib/attempts.js';
import { verifyEmailToken, verifyTwoFactorToken } from '../../lib/jwt.js';
import { denySession } from '../../lib/session-denylist.js';
import {
  TWO_FACTOR_OFF,
  newRecoveryCodes,
  newTwoFactorSecret,
  spendTwoFactorCode,
  twoFactorUrl,
} from '../../lib/two-factor.js';
import { rejectDuringImpersonation, requireAuth, type AuthenticatedRequest } from '../../middleware/auth.js';
import { deviceName, sendEmailVerification, sendSecurityNotice } from './account-emails.js';
import { finishSignIn } from './auth.routes.js';

/** Two-step sign-in, signed-in devices, email confirmation and closing an account. Under /auth. */
export const authSecurityRouter = Router();

const wrongCode = () => new AppError(400, 'WRONG_CODE', 'That code is not right, or it was already used. Try the newest one.');
const codeField = z.string().trim().min(6).max(40);

const audit = (req: Request, userId: string, action: string, details: Record<string, string | number> = {}) =>
  prisma.auditLog.create({
    data: {
      userId,
      action,
      resource: 'User',
      resourceId: userId,
      details,
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    },
  });

/** Someone at an unlocked computer must not be able to change these, so the password is asked again. */
export async function confirmPassword(userId: string, password: string) {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
  await takeSignInAttempt(user.email);
  if (!(await verifyPassword(password, user.passwordHash))) {
    throw new AppError(400, 'CURRENT_PASSWORD_INCORRECT', 'The password is incorrect.');
  }
  return user;
}

async function endOtherSessions(req: AuthenticatedRequest): Promise<number> {
  const { userId, sessionId } = req.auth!;
  const others = await prisma.refreshToken.findMany({
    where: {
      userId,
      revokedAt: null,
      ...(sessionId ? { OR: [{ familyId: null }, { familyId: { not: sessionId } }] } : {}),
    },
    select: { id: true, familyId: true },
  });
  await prisma.refreshToken.updateMany({
    where: { id: { in: others.map((o) => o.id) } },
    data: { revokedAt: new Date() },
  });
  await Promise.all(others.map((o) => o.familyId && denySession(o.familyId)));
  return others.length;
}

/** Second step of signing in. */
authSecurityRouter.post('/login/two-factor', async (req, res, next) => {
  try {
    const input = z.object({ token: z.string().max(2000), code: codeField }).parse(req.body);
    const expired = () => new UnauthorizedError('This sign-in took too long. Enter your password again.');
    let proof: { sub: string; iatMs: number };
    try {
      proof = verifyTwoFactorToken(input.token);
    } catch {
      throw expired();
    }
    const user = await prisma.user.findFirst({ where: { id: proof.sub, deletedAt: null } });
    if (!user?.twoFactorEnabledAt || (user.sessionsRevokedAt && proof.iatMs <= user.sessionsRevokedAt.getTime())) {
      throw expired();
    }
    await takeSignInAttempt(user.email);
    if (!(await spendTwoFactorCode(user.id, input.code))) {
      await audit(req, user.id, 'SIGN_IN_FAILED', { reason: 'wrong code' });
      throw wrongCode();
    }
    res.json({ success: true, data: await finishSignIn(user, req) });
  } catch (err) {
    next(err);
  }
});

authSecurityRouter.post('/email/verify', async (req, res, next) => {
  try {
    const { token } = z.object({ token: z.string().max(2000) }).parse(req.body);
    let proof: { sub: string; email: string };
    try {
      proof = verifyEmailToken(token);
    } catch {
      throw new AppError(400, 'INVALID_LINK', 'This link is invalid or has expired. Sign in and ask for a new one.');
    }
    const { count } = await prisma.user.updateMany({
      where: { id: proof.sub, email: proof.email, deletedAt: null },
      data: { emailVerified: true },
    });
    if (!count) throw new NotFoundError('Account');
    res.json({ success: true, data: { verified: true } });
  } catch (err) {
    next(err);
  }
});

// Everything below is about the signed-in person, never about the customer an admin is looking at
const own = [requireAuth, rejectDuringImpersonation];

authSecurityRouter.post('/email/send-verification', ...own, async (req: AuthenticatedRequest, res, next) => {
  try {
    const user = await prisma.user.findUniqueOrThrow({ where: { id: req.auth!.userId } });
    if (user.emailVerified) throw new ConflictError('Your email address is already confirmed.');
    await takeAttempt('verify-email', user.id, 3, 'We just sent you a few of these. Check your inbox and spam folder.');
    const { delivered } = await sendEmailVerification(user);
    if (!delivered) throw new AppError(502, 'EMAIL_NOT_SENT', 'The email could not be sent. Try again later.');
    res.json({ success: true, data: { sent: true } });
  } catch (err) {
    next(err);
  }
});

authSecurityRouter.get('/sessions', ...own, async (req: AuthenticatedRequest, res, next) => {
  try {
    const user = await prisma.user.findUniqueOrThrow({
      where: { id: req.auth!.userId },
      select: { sessionsRevokedAt: true },
    });
    const rows = await prisma.refreshToken.findMany({
      where: {
        userId: req.auth!.userId,
        revokedAt: null,
        expiresAt: { gt: new Date() },
        familyId: { not: null },
        ...(user.sessionsRevokedAt ? { createdAt: { gt: user.sessionsRevokedAt } } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    res.json({
      success: true,
      data: rows.map((r) => ({
        id: r.familyId,
        device: deviceName(r.userAgent),
        ipAddress: r.ipAddress,
        lastActiveAt: r.createdAt,
        current: r.familyId === req.auth!.sessionId,
      })),
    });
  } catch (err) {
    next(err);
  }
});

authSecurityRouter.post('/sessions/end-others', ...own, async (req: AuthenticatedRequest, res, next) => {
  try {
    const ended = await endOtherSessions(req);
    await audit(req, req.auth!.userId, 'SESSIONS_ENDED', { count: ended });
    res.json({ success: true, data: { ended } });
  } catch (err) {
    next(err);
  }
});

authSecurityRouter.delete('/sessions/:id', ...own, async (req: AuthenticatedRequest, res, next) => {
  try {
    const familyId = z.string().uuid().parse(req.params.id);
    const { count } = await prisma.refreshToken.updateMany({
      where: { userId: req.auth!.userId, familyId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (!count) throw new NotFoundError('Session');
    await denySession(familyId);
    await audit(req, req.auth!.userId, 'SESSIONS_ENDED', { count: 1 });
    res.json({ success: true, data: { ended: 1 } });
  } catch (err) {
    next(err);
  }
});

authSecurityRouter.post('/two-factor/setup', ...own, async (req: AuthenticatedRequest, res, next) => {
  try {
    const { password } = z.object({ password: z.string().min(1) }).parse(req.body);
    const user = await confirmPassword(req.auth!.userId, password);
    const secret = newTwoFactorSecret();
    // Two-step sign-in that is already on stays as it is, also when two of these arrive together
    const { count } = await prisma.user.updateMany({
      where: { id: user.id, twoFactorEnabledAt: null },
      data: { twoFactorSecret: encryptSecret(secret, env.ENCRYPTION_KEY), twoFactorLastStep: null },
    });
    if (!count) throw new ConflictError('Two-step sign-in is already on.');
    await clearSignInAttempts(user.email);
    res.json({ success: true, data: { secret, url: twoFactorUrl(secret, user.email) } });
  } catch (err) {
    next(err);
  }
});

authSecurityRouter.post('/two-factor/enable', ...own, async (req: AuthenticatedRequest, res, next) => {
  try {
    const { code } = z.object({ code: codeField }).parse(req.body);
    const { userId, email } = req.auth!;
    await takeSignInAttempt(email);
    if (!(await spendTwoFactorCode(userId, code))) throw wrongCode();
    const { codes, hashes } = newRecoveryCodes();
    const { count } = await prisma.user.updateMany({
      where: { id: userId, twoFactorEnabledAt: null, twoFactorSecret: { not: null } },
      data: { twoFactorEnabledAt: new Date(), twoFactorRecoveryCodes: hashes },
    });
    if (!count) throw new ConflictError('Two-step sign-in is already on.');
    await clearSignInAttempts(email);
    // Whoever got in with only the password does not stay in
    await endOtherSessions(req);
    await audit(req, userId, 'TWO_FACTOR_ENABLED');
    sendSecurityNotice({ email }, 'Two-step sign-in is on', 'Two-step sign-in was turned on for your Neqtra account.');
    res.json({ success: true, data: { recoveryCodes: codes } });
  } catch (err) {
    next(err);
  }
});

const passwordAndCode = z.object({ password: z.string().min(1), code: codeField });

async function confirmBoth(req: AuthenticatedRequest) {
  const input = passwordAndCode.parse(req.body);
  const user = await confirmPassword(req.auth!.userId, input.password);
  if (!user.twoFactorEnabledAt) throw new ConflictError('Two-step sign-in is off.');
  if (!(await spendTwoFactorCode(user.id, input.code))) throw wrongCode();
  await clearSignInAttempts(user.email);
  return user;
}

authSecurityRouter.post('/two-factor/recovery-codes', ...own, async (req: AuthenticatedRequest, res, next) => {
  try {
    const user = await confirmBoth(req);
    const { codes, hashes } = newRecoveryCodes();
    await prisma.user.update({ where: { id: user.id }, data: { twoFactorRecoveryCodes: hashes } });
    await audit(req, user.id, 'TWO_FACTOR_RECOVERY_CODES_RENEWED');
    res.json({ success: true, data: { recoveryCodes: codes } });
  } catch (err) {
    next(err);
  }
});

authSecurityRouter.post('/two-factor/disable', ...own, async (req: AuthenticatedRequest, res, next) => {
  try {
    const user = await confirmBoth(req);
    await prisma.user.update({ where: { id: user.id }, data: TWO_FACTOR_OFF });
    await audit(req, user.id, 'TWO_FACTOR_DISABLED');
    sendSecurityNotice(user, 'Two-step sign-in is off', 'Two-step sign-in was turned off for your Neqtra account.');
    res.json({ success: true, data: { disabled: true } });
  } catch (err) {
    next(err);
  }
});
