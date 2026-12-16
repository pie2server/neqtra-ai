import type { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';
import { AppError } from '@neqtra/shared';
import { logger } from '../lib/logger.js';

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

  logger.error({ err, path: req.path, method: req.method }, 'Unhandled API error');

  res.status(500).json({
    success: false,
    error: {
      code: 'INTERNAL_SERVER_ERROR',
      message: 'An unexpected error occurred',
    },
  });
}
