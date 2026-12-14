import { Router } from 'express';
import { prisma } from '@neqtra/database';
import { NotFoundError } from '@neqtra/shared';
import { resolvePublicWebsiteConfig } from './experience-resolver.js';

export const publicExperienceRouter = Router();

/**
 * GET /api/v1/public/website-config
 * Public read-only published configuration for WebsiteLayout, Brand Tokens, and default Home sections.
 */
publicExperienceRouter.get('/website-config', async (_req, res, next) => {
  try {
    const config = await resolvePublicWebsiteConfig();
    res.setHeader('Cache-Control', 'public, max-age=15');
    res.json({ success: true, data: config });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/v1/public/pages/:slug
 * Returns a specific published WebsitePageConfig by slug.
 */
publicExperienceRouter.get('/pages/:slug', async (req, res, next) => {
  try {
    const slug = String(req.params.slug).trim().toLowerCase();
    const config = await resolvePublicWebsiteConfig();
    const page = config.pages[slug];
    if (!page) {
      throw new NotFoundError('Public page');
    }
    res.setHeader('Cache-Control', 'public, max-age=15');
    res.json({ success: true, data: page });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/v1/public/plans
 * Active subscription plan catalog for live public Pricing page rendering.
 */
publicExperienceRouter.get('/plans', async (_req, res, next) => {
  try {
    const plans = await prisma.plan.findMany({
      where: { isActive: true },
      orderBy: { monthlyPriceCents: 'asc' },
      select: {
        id: true,
        code: true,
        name: true,
        description: true,
        monthlyPriceCents: true,
        yearlyPriceCents: true,
        currency: true,
        maxUsers: true,
        maxWorkspaces: true,
        maxAgents: true,
        maxActiveWorkflows: true,
        monthlyExecutions: true,
        monthlyAiCredits: true,
        features: true,
      },
    });
    res.setHeader('Cache-Control', 'public, max-age=30');
    res.json({ success: true, data: plans });
  } catch (err) {
    next(err);
  }
});
