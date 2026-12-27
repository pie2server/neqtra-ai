import { api } from './api';

export interface CatalogItem {
  provider: string;
  name: string;
  category: string;
  description: string;
  authMethod: string;
  limitations?: string;
  setupInstructions: string;
  credentialFields?: Array<{ key: string; label: string; placeholder?: string; secret?: boolean }>;
  keyUrl?: string;
  oauth: {
    /** The server has this provider's client id and secret, so one click is enough. */
    ready: boolean;
    clientId: string | null;
    envVars: string[];
    redirectUri: string;
    consoleUrl: string;
    setupNote?: string;
  } | null;
}

const RETURN_KEY = 'neqtra-oauth-return';

/** Leaves for the provider's sign-in page. The callback page brings the user back here. */
export async function startOneClickConnect(provider: string): Promise<void> {
  const { authorizationUrl } = await api.post<{ authorizationUrl: string }>(
    `/integrations/${provider}/connect`,
    {}
  );
  sessionStorage.setItem(RETURN_KEY, window.location.pathname + window.location.search);
  window.location.assign(authorizationUrl);
}

export function takeReturnPath(): string {
  const path = sessionStorage.getItem(RETURN_KEY);
  sessionStorage.removeItem(RETURN_KEY);
  return path?.startsWith('/app') ? path : '/app/integrations';
}
