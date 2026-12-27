import type { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';
import { AppError } from '@neqtra/shared';
import { logger } from '../lib/logger.js';

/** Database and body-parser errors that the request caused, not the server. */
function knownError(err: unknown): { status: number; code: string; message: string } | null {
  const { code, type } = (err ?? {}) as { code?: string; type?: string };
  if (code === 'P2002') return { status: 409, code: 'CONFLICT', message: 'This already exists.' };
  if (code === 'P2003') {
    return { status: 409, code: 'CONFLICT', message: 'This is linked to something that does not exist or is still in use.' };
  }
  if (code === 'P2025') return { status: 404, code: 'NOT_FOUND', message: 'Not found' };
  if (code === 'P2023') return { status: 400, code: 'INVALID_ID', message: 'That ID is not valid.' };
  // Postgres can't store the null character. Prisma has no code of its own for that.
  if (err instanceof Error && err.message.includes('code: "22021"')) {
    return { status: 400, code: 'INVALID_TEXT', message: 'The text contains a character that can’t be saved.' };
  }
  if (type === 'entity.parse.failed') {
    return { status: 400, code: 'INVALID_JSON', message: 'The request is not valid JSON.' };
  }
  if (type === 'entity.too.large') {
    return { status: 413, code: 'PAYLOAD_TOO_LARGE', message: 'This is too large to send at once.' };
  }
  return null;
}

export function errorHandler(
  err: unknown,
  req: Request,
  res: Response,
  _next: NextFunction
): void {
  if (err instanceof AppError) {
    res.status(err.statusCode).json({
      success: false,
      error: {
        code: err.code,
        message: err.message,
        ...(err.details ? { details: err.details } : {}),
      },
    });
    return;
  }

  if (err instanceof ZodError) {
    const fieldErrors = err.flatten().fieldErrors;
    // Field names only, never submitted values, so the message is safe to show in the UI.
    const fields = Object.keys(fieldErrors);
    res.status(400).json({
      success: false,
      error: {
        code: 'VALIDATION_ERROR',
        message: fields.length
          ? `Request validation failed: ${fields.join(', ')}`
          : 'Request validation failed',
        details: fieldErrors,
      },
    });
    return;
  }

  const known = knownError(err);
  if (known) {
    logger.warn({ err, path: req.path, method: req.method }, 'Request rejected');
    res.status(known.status).json({ success: false, error: { code: known.code, message: known.message } });
    return;
  }

  logger.error({ err, path: req.path, method: req.method }, 'Unhandled API error');

  res.status(500).json({
    success: false,
    error: {
      code: 'INTERNAL_SERVER_ERROR',
      message: 'An unexpected error occurred',
    },
  });
}
