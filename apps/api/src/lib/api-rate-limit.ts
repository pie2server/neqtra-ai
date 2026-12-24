import rateLimit from 'express-rate-limit';

/**
 * Per visitor address, for everything under /api. Provider webhooks are signed and arrive in
 * bursts from few addresses, and the health check must always answer, so both are left out.
 * shortcut: counts in memory per API process, move to Redis when running more than one.
 */
export const apiRateLimit = (maxPerMinute = 600) =>
  rateLimit({
    windowMs: 60_000,
    max: maxPerMinute,
    standardHeaders: true,
    legacyHeaders: false,
    skip: (req) => req.path === '/v1/health' || /\/(webhooks?|inbound)\//.test(req.path),
    message: {
      success: false,
      error: { code: 'RATE_LIMITED', message: 'Too many requests. Please try again later.' },
    },
  });
