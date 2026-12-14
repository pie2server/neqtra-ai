import crypto from 'node:crypto';
import { z } from 'zod';
import {
  HEX_COLOR_RE,
  REGISTERED_APP_ROUTES,
  contrastRatio,
  isSafeNavTarget,
  type AppExperienceConfig,
  type BrandTokensConfig,
  type ExperienceDomain,
  type WebsiteNavConfig,
  type WebsitePageConfig,
} from '@neqtra/types';

const hexColorSchema = z.string().regex(HEX_COLOR_RE, 'Must be a 3- or 6-digit hex color');

const safeLinkSchema = z
  .string()
  .trim()
  .min(1)
  .max(500)
  .refine(isSafeNavTarget, 'Link target must start with "/" or use http/https protocol');

const safeOptionalUrlSchema = z
  .string()
  .trim()
  .max(500)
  .refine((v) => !v || isSafeNavTarget(v), 'URL must be relative "/" or http/https')
  .nullable()
  .optional();

export const brandTokensSchema = z.object({
  brandName: z.string().trim().min(2).max(60),
  brandTagline: z.string().trim().min(2).max(160),
  lightLogoUrl: safeOptionalUrlSchema,
  darkLogoUrl: safeOptionalUrlSchema,
  faviconUrl: safeOptionalUrlSchema,
  displayFont: z.enum(['DM Sans', 'Inter', 'Plus Jakarta Sans']),
  bodyFont: z.enum(['Inter', 'DM Sans', 'Plus Jakarta Sans']),
  monoFont: z.enum(['JetBrains Mono', 'ui-monospace']),
  kpiFont: z.enum(['Newsreader', 'Gloock', 'DM Sans']),
  colors: z.object({
    background: hexColorSchema,
    foreground: hexColorSchema,
    card: hexColorSchema,
    primary: hexColorSchema,
    primaryForeground: hexColorSchema,
    accent: hexColorSchema,
    accentBright: hexColorSchema,
    sidebarBackground: hexColorSchema,
    border: hexColorSchema,
    mutedForeground: hexColorSchema,
  }),
  radiusPx: z.number().int().min(0).max(24),
});

export const websiteNavSchema = z.object({
  announcementBar: z.object({
    enabled: z.boolean(),
    badge: z.string().trim().max(24).optional(),
    text: z.string().trim().max(200),
    ctaLabel: z.string().trim().max(40).optional(),
    ctaTo: safeOptionalUrlSchema.transform((v) => v ?? undefined),
  }),
  primaryLinks: z
    .array(
      z.object({
        id: z.string().trim().min(1).max(40),
        label: z.string().trim().min(1).max(40),
        to: safeLinkSchema,
        description: z.string().trim().max(120).optional(),
        badge: z.string().trim().max(20).optional(),
        visible: z.boolean(),
      })
    )
    .max(12),
  ctaPrimary: z.object({ label: z.string().trim().min(1).max(40), to: safeLinkSchema }),
  ctaSecondary: z.object({ label: z.string().trim().min(1).max(40), to: safeLinkSchema }),
  footerTagline: z.string().trim().min(2).max(200),
  footerColumns: z
    .array(
      z.object({
        id: z.string().trim().min(1).max(40),
        heading: z.string().trim().min(1).max(40),
        links: z.array(z.object({ label: z.string().trim().min(1).max(50), to: safeLinkSchema })).max(10),
      })
    )
    .max(6),
  copyrightText: z.string().trim().min(2).max(160),
});

export const websiteSectionSchema = z.object({
  id: z.string().trim().min(1).max(60),
  type: z.enum([
    'hero_centered',
    'stat_strip',
    'feature_grid',
    'interactive_step_tabs',
    'integration_tile_grid',
    'pricing_matrix',
    'faq_accordion',
    'cta_banner',
    'rich_content',
  ]),
  visible: z.boolean(),
  eyebrow: z.string().trim().max(80).optional(),
  heading: z.string().trim().max(180).optional(),
  subheading: z.string().trim().max(500).optional(),
  ctaPrimary: z.object({ label: z.string().trim().min(1).max(50), to: safeLinkSchema }).optional(),
  ctaSecondary: z.object({ label: z.string().trim().min(1).max(50), to: safeLinkSchema }).optional(),
  imageUrl: safeOptionalUrlSchema.transform((v) => v ?? undefined),
  imageAlt: z.string().trim().max(160).optional(),
  items: z
    .array(
      z.object({
        id: z.string().trim().min(1).max(60),
        title: z.string().trim().min(1).max(120),
        description: z.string().trim().max(400).optional(),
        stat: z.string().trim().max(40).optional(),
        badge: z.string().trim().max(40).optional(),
        icon: z.string().trim().max(40).optional(),
        bullets: z.array(z.string().trim().max(200)).max(8).optional(),
      })
    )
    .max(24)
    .optional(),
  bodyParagraphs: z.array(z.string().trim().min(1).max(2000)).max(30).optional(),
});

export const websitePageSchema = z.object({
  slug: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .regex(/^[a-z0-9-]+$/, 'Slug must contain lowercase letters, numbers, or hyphens only'),
  title: z.string().trim().min(2).max(140),
  seo: z.object({
    metaTitle: z.string().trim().min(2).max(160),
    metaDescription: z.string().trim().min(2).max(320),
    ogImageUrl: safeOptionalUrlSchema,
  }),
  sections: z.array(websiteSectionSchema).max(24),
});

const registeredRouteEnum = z.enum(REGISTERED_APP_ROUTES);

export const appExperienceSchema = z.object({
  navigation: z
    .array(
      z.object({
        route: registeredRouteEnum,
        label: z.string().trim().min(1).max(40),
        group: z.enum(['primary', 'leads', 'integrations', 'bottom']),
        visible: z.boolean(),
        badge: z.string().trim().max(16).nullable().optional(),
        order: z.number().int().min(0).max(100),
      })
    )
    .max(30),
  dashboard: z.object({
    widgets: z
      .array(
        z.object({
          key: z.enum([
            'setup_hero',
            'kpi_strip',
            'reply_funnel',
            'daily_activity_chart',
            'inbox_agents_summary',
            'recent_conversations',
          ]),
          title: z.string().trim().min(1).max(80),
          visible: z.boolean(),
          order: z.number().int().min(0).max(50),
        })
      )
      .max(12),
    setupHeroTitle: z.string().trim().min(2).max(100),
    setupHeroSubtitle: z.string().trim().min(2).max(240),
    emptyStateTitle: z.string().trim().min(2).max(100),
    emptyStateDescription: z.string().trim().min(2).max(260),
    emptyStateCtaLabel: z.string().trim().min(2).max(60),
  }),
  onboarding: z.object({
    checklistVisible: z.boolean(),
    checklistTitle: z.string().trim().min(2).max(60),
    steps: z
      .array(
        z.object({
          step: z.number().int().min(1).max(10),
          title: z.string().trim().min(2).max(80),
          description: z.string().trim().min(2).max(200),
          to: z.union([registeredRouteEnum, z.literal('/app/setup')]),
        })
      )
      .max(8),
  }),
});

export function validateExperiencePayload(
  domain: ExperienceDomain,
  payload: unknown
): {
  parsed: BrandTokensConfig | WebsiteNavConfig | WebsitePageConfig | AppExperienceConfig | Record<string, unknown>;
  warnings: string[];
} {
  const warnings: string[] = [];
  if (domain === 'BRAND_TOKENS') {
    const parsed = brandTokensSchema.parse(payload);
    if (contrastRatio(parsed.colors.foreground, parsed.colors.background) < 4.5) {
      warnings.push('Foreground vs background contrast is below WCAG AA (4.5:1)');
    }
    if (contrastRatio(parsed.colors.primaryForeground, parsed.colors.primary) < 4.5) {
      warnings.push('Primary button foreground vs background contrast is below 4.5:1');
    }
    return { parsed, warnings };
  }
  if (domain === 'WEBSITE_NAV') {
    return { parsed: websiteNavSchema.parse(payload), warnings };
  }
  if (domain === 'WEBSITE_PAGE') {
    const parsed = websitePageSchema.parse(payload);
    for (const sec of parsed.sections) {
      if (sec.imageUrl && !sec.imageAlt?.trim()) {
        warnings.push(`Section "${sec.id}" has an imageUrl without accessibility alt text`);
      }
    }
    return { parsed, warnings };
  }
  if (domain === 'APP_EXPERIENCE') {
    return { parsed: appExperienceSchema.parse(payload), warnings };
  }
  // COMPONENT_TEMPLATE: reuse websiteSectionSchema array or single block
  const templateParsed = z.object({ templateName: z.string().min(2).max(80), sections: z.array(websiteSectionSchema).min(1) }).parse(payload);
  return { parsed: templateParsed, warnings };
}

export function canonicalJsonChecksum(value: unknown): string {
  const normalize = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(normalize);
    if (v && typeof v === 'object') {
      const sorted: Record<string, unknown> = {};
      for (const k of Object.keys(v as Record<string, unknown>).sort()) {
        sorted[k] = normalize((v as Record<string, unknown>)[k]);
      }
      return sorted;
    }
    return v;
  };
  return crypto.createHash('sha256').update(JSON.stringify(normalize(value))).digest('hex');
}
