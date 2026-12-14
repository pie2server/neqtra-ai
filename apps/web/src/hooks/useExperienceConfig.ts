import { useQuery } from '@tanstack/react-query';
import {
  DEFAULT_BRAND_TOKENS,
  DEFAULT_WEBSITE_HOME_PAGE,
  DEFAULT_WEBSITE_NAV,
  type BrandTokensConfig,
  type PlatformAnnouncementDTO,
  type WebsiteNavConfig,
  type WebsitePageConfig,
} from '@neqtra/types';
import { api } from '../lib/api';

export interface PublicWebsiteConfigDTO {
  brandTokens: BrandTokensConfig;
  navigation: WebsiteNavConfig;
  pages: Record<string, WebsitePageConfig>;
  announcements: PlatformAnnouncementDTO[];
}

export function usePublicWebsiteConfig() {
  const query = useQuery({
    queryKey: ['public-website-config'],
    queryFn: () => api.get<PublicWebsiteConfigDTO>('/public/website-config'),
    staleTime: 30_000,
    retry: 1,
  });

  return {
    ...query,
    config: query.data ?? {
      brandTokens: DEFAULT_BRAND_TOKENS,
      navigation: DEFAULT_WEBSITE_NAV,
      pages: { home: DEFAULT_WEBSITE_HOME_PAGE },
      announcements: [],
    },
  };
}
