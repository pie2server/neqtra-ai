import crypto from 'node:crypto';
import { prisma, type ExperienceDomain, type ExperienceScopeType } from '@neqtra/database';
import {
  DEFAULT_APP_EXPERIENCE,
  DEFAULT_BRAND_TOKENS,
  DEFAULT_WEBSITE_HOME_PAGE,
  DEFAULT_WEBSITE_NAV,
  type AppExperienceConfig,
  type BrandTokensConfig,
  type EffectiveAppExperienceDTO,
  type PlatformAnnouncementDTO,
  type WebsiteNavConfig,
  type WebsitePageConfig,
} from '@neqtra/types';
import { getRedisCommandClient } from '../../lib/redis.js';

export function buildExperienceScopeKey(
  scopeType: ExperienceScopeType,
  domain: ExperienceDomain,
  slugOrKey: string,
  organizationId?: string | null,
  planId?: string | null
): string {
  if (scopeType === 'ORGANIZATION' && organizationId) {
    return `ORG:${organizationId}::${domain}::${slugOrKey}`;
  }
  if (scopeType === 'PLAN' && planId) {
    return `PLAN:${planId}::${domain}::${slugOrKey}`;
  }
  return `GLOBAL::${domain}::${slugOrKey}`;
}

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
  generation: string | null;
}

// Shared across API instances: publishing bumps it, and every instance drops its cached copy
// when it sees a newer value. Without Redis, the 15 s TTL bounds staleness.
const GENERATION_KEY = 'experience:config:generation';

async function readGeneration(): Promise<string | null> {
  const redis = await getRedisCommandClient();
  if (!redis) return null;
  try {
    return (await redis.get(GENERATION_KEY)) ?? '0';
  } catch {
    return null;
  }
}

const PUBLIC_CACHE_TTL_MS = 15_000;
let publicWebsiteCache: CacheEntry<{
  brandTokens: BrandTokensConfig;
  navigation: WebsiteNavConfig;
  pages: Record<string, WebsitePageConfig>;
  announcements: PlatformAnnouncementDTO[];
}> | null = null;

export async function invalidateExperienceCache(): Promise<void> {
  publicWebsiteCache = null;
  const redis = await getRedisCommandClient();
  if (redis) await redis.incr(GENERATION_KEY).catch(() => undefined);
}

function deterministicBucket(seed: string): number {
  const digest = crypto.createHash('sha256').update(seed).digest();
  return digest.readUInt32BE(0) % 100;
}

export function evaluateFeatureFlag(
  flag: {
    key: string;
    enabled: boolean;
    rolloutPercent?: number;
    allowedPlanCodes?: string[];
  },
  ctx: { organizationId?: string | null; planCode?: string | null }
): boolean {
  if (!flag.enabled) return false;
  if (flag.allowedPlanCodes && flag.allowedPlanCodes.length > 0) {
    if (!ctx.planCode || !flag.allowedPlanCodes.includes(ctx.planCode)) {
      return false;
    }
  }
  const pct = typeof flag.rolloutPercent === 'number' ? flag.rolloutPercent : 100;
  if (pct < 100) {
    const seed = `${ctx.organizationId ?? 'global'}:${flag.key}`;
    return deterministicBucket(seed) < pct;
  }
  return true;
}

export async function resolvePublicWebsiteConfig() {
  const now = Date.now();
  const generation = await readGeneration();
  if (
    publicWebsiteCache &&
    publicWebsiteCache.expiresAt > now &&
    (generation === null || generation === publicWebsiteCache.generation)
  ) {
    return publicWebsiteCache.value;
  }

  const [pointers, announcements] = await Promise.all([
    prisma.experienceActivePointer.findMany({
      where: {
        scopeType: 'GLOBAL',
        domain: { in: ['BRAND_TOKENS', 'WEBSITE_NAV', 'WEBSITE_PAGE'] },
      },
      include: { activeVersion: true },
    }),
    prisma.platformAnnouncement.findMany({
      where: {
        scopeType: 'GLOBAL',
        isActive: true,
        // Filter the schedule in SQL so expired rows cannot fill the `take` limit.
        AND: [
          { OR: [{ startsAt: null }, { startsAt: { lte: new Date() } }] },
          { OR: [{ endsAt: null }, { endsAt: { gt: new Date() } }] },
        ],
      },
      orderBy: { createdAt: 'desc' },
      take: 5,
    }),
  ]);

  let brandTokens: BrandTokensConfig = DEFAULT_BRAND_TOKENS;
  let navigation: WebsiteNavConfig = DEFAULT_WEBSITE_NAV;
  const pages: Record<string, WebsitePageConfig> = {
    home: DEFAULT_WEBSITE_HOME_PAGE,
  };

  for (const ptr of pointers) {
    if (ptr.activeVersion.status !== 'PUBLISHED') continue;
    const cfg = ptr.activeVersion.configJson as unknown;
    if (ptr.domain === 'BRAND_TOKENS' && ptr.slugOrKey === 'default') {
      brandTokens = cfg as BrandTokensConfig;
    } else if (ptr.domain === 'WEBSITE_NAV' && ptr.slugOrKey === 'default') {
      navigation = cfg as WebsiteNavConfig;
    } else if (ptr.domain === 'WEBSITE_PAGE') {
      pages[ptr.slugOrKey] = cfg as WebsitePageConfig;
    }
  }

  const currentTs = new Date();
  const activeAnnouncements: PlatformAnnouncementDTO[] = announcements
    .filter((a) => !a.endsAt || a.endsAt > currentTs)
    .map((a) => ({
      id: a.id,
      scopeType: a.scopeType as PlatformAnnouncementDTO['scopeType'],
      organizationId: a.organizationId,
      planCode: a.planCode,
      title: a.title,
      message: a.message,
      variant: (a.variant as PlatformAnnouncementDTO['variant']) ?? 'info',
      ctaLabel: a.ctaLabel,
      ctaPath: a.ctaPath,
      dismissible: a.dismissible,
      isActive: a.isActive,
      startsAt: a.startsAt ? a.startsAt.toISOString() : null,
      endsAt: a.endsAt ? a.endsAt.toISOString() : null,
    }));

  const value = {
    brandTokens,
    navigation,
    pages,
    announcements: activeAnnouncements,
  };
  publicWebsiteCache = { value, expiresAt: now + PUBLIC_CACHE_TTL_MS, generation };
  return value;
}

export async function resolveEffectiveAppExperience(input: {
  organizationId?: string | null;
  planId?: string | null;
  planCode?: string | null;
  planFeatures?: Record<string, boolean>;
  previewVersionId?: string | null;
}): Promise<EffectiveAppExperienceDTO> {
  const keys = [
    buildExperienceScopeKey('GLOBAL', 'BRAND_TOKENS', 'default'),
    buildExperienceScopeKey('GLOBAL', 'APP_EXPERIENCE', 'default'),
  ];
  if (input.planId) {
    keys.push(buildExperienceScopeKey('PLAN', 'BRAND_TOKENS', 'default', null, input.planId));
    keys.push(buildExperienceScopeKey('PLAN', 'APP_EXPERIENCE', 'default', null, input.planId));
  }
  if (input.organizationId) {
    keys.push(buildExperienceScopeKey('ORGANIZATION', 'BRAND_TOKENS', 'default', input.organizationId));
    keys.push(buildExperienceScopeKey('ORGANIZATION', 'APP_EXPERIENCE', 'default', input.organizationId));
  }

  const nowDate = new Date();
  const [pointers, announcements, previewRow] = await Promise.all([
    prisma.experienceActivePointer.findMany({
      where: { scopeKey: { in: keys } },
      include: { activeVersion: true },
    }),
    prisma.platformAnnouncement.findMany({
      where: {
        isActive: true,
        AND: [
          { OR: [{ startsAt: null }, { startsAt: { lte: nowDate } }] },
          { OR: [{ endsAt: null }, { endsAt: { gt: nowDate } }] },
        ],
        OR: [
          { scopeType: 'GLOBAL' },
          ...(input.planCode ? [{ scopeType: 'PLAN' as const, planCode: input.planCode }] : []),
          ...(input.organizationId
            ? [{ scopeType: 'ORGANIZATION' as const, organizationId: input.organizationId }]
            : []),
        ],
      },
      orderBy: { createdAt: 'desc' },
      take: 10,
    }),
    input.previewVersionId
      ? prisma.experienceConfigVersion.findUnique({ where: { id: input.previewVersionId } })
      : Promise.resolve(null),
  ]);

  const byScopeKey = new Map(pointers.map((p) => [p.scopeKey, p]));

  const resolveDomain = <T>(domain: 'BRAND_TOKENS' | 'APP_EXPERIENCE', fallback: T): { value: T; source: ExperienceScopeType | 'DEFAULT' } => {
    const orgPtr = input.organizationId
      ? byScopeKey.get(buildExperienceScopeKey('ORGANIZATION', domain, 'default', input.organizationId))
      : undefined;
    if (orgPtr?.activeVersion.status === 'PUBLISHED') {
      return { value: orgPtr.activeVersion.configJson as T, source: 'ORGANIZATION' };
    }
    const planPtr = input.planId
      ? byScopeKey.get(buildExperienceScopeKey('PLAN', domain, 'default', null, input.planId))
      : undefined;
    if (planPtr?.activeVersion.status === 'PUBLISHED') {
      return { value: planPtr.activeVersion.configJson as T, source: 'PLAN' };
    }
    const globalPtr = byScopeKey.get(buildExperienceScopeKey('GLOBAL', domain, 'default'));
    if (globalPtr?.activeVersion.status === 'PUBLISHED') {
      return { value: globalPtr.activeVersion.configJson as T, source: 'GLOBAL' };
    }
    return { value: fallback, source: 'DEFAULT' };
  };

  let brandResolved = resolveDomain<BrandTokensConfig>('BRAND_TOKENS', DEFAULT_BRAND_TOKENS);
  let appResolved = resolveDomain<AppExperienceConfig>('APP_EXPERIENCE', DEFAULT_APP_EXPERIENCE);

  if (previewRow) {
    if (previewRow.domain === 'BRAND_TOKENS') {
      brandResolved = { value: previewRow.configJson as unknown as BrandTokensConfig, source: previewRow.scopeType as ExperienceScopeType };
    } else if (previewRow.domain === 'APP_EXPERIENCE') {
      appResolved = { value: previewRow.configJson as unknown as AppExperienceConfig, source: previewRow.scopeType as ExperienceScopeType };
    }
  }

  const activeAnnouncements: PlatformAnnouncementDTO[] = announcements
    .filter((a) => (!a.startsAt || a.startsAt <= nowDate) && (!a.endsAt || a.endsAt > nowDate))
    .map((a) => ({
      id: a.id,
      scopeType: a.scopeType as PlatformAnnouncementDTO['scopeType'],
      organizationId: a.organizationId,
      planCode: a.planCode,
      title: a.title,
      message: a.message,
      variant: (a.variant as PlatformAnnouncementDTO['variant']) ?? 'info',
      ctaLabel: a.ctaLabel,
      ctaPath: a.ctaPath,
      dismissible: a.dismissible,
      isActive: a.isActive,
      startsAt: a.startsAt ? a.startsAt.toISOString() : null,
      endsAt: a.endsAt ? a.endsAt.toISOString() : null,
    }));

  return {
    brandTokens: brandResolved.value,
    appExperience: appResolved.value,
    announcements: activeAnnouncements,
    entitlements: {
      planCode: input.planCode ?? null,
      modules: input.planFeatures ?? {},
    },
    resolvedSources: {
      brandTokens: brandResolved.source,
      appExperience: appResolved.source,
    },
  };
}
