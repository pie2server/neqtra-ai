import { GMAIL_SCOPES } from '../providers/gmail.js';

/** Everything that differs between providers' OAuth 2.0 sign-in. The flow itself is shared. */
export interface OAuthProviderConfig {
  authorizeUrl: string;
  tokenUrl: string;
  clientIdEnv: string;
  clientSecretEnv: string;
  scopes: string[];
  scopeSeparator?: string;
  authParams?: Record<string, string>;
  pkce?: boolean;
  /** Send the client id and secret as HTTP Basic instead of in the body. */
  basicAuth?: boolean;
  /** For providers that issue expiring tokens without saying when they expire. */
  defaultExpiresIn?: number;
  /** Where the app owner registers Neqtra, once, to get the client id and secret. */
  consoleUrl: string;
  setupNote?: string;
}

const GOOGLE = {
  authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
  tokenUrl: 'https://oauth2.googleapis.com/token',
  clientIdEnv: 'GOOGLE_CLIENT_ID',
  clientSecretEnv: 'GOOGLE_CLIENT_SECRET',
  authParams: { access_type: 'offline', prompt: 'consent' },
  pkce: true,
  consoleUrl: 'https://console.cloud.google.com/apis/credentials',
};

const MICROSOFT = {
  authorizeUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
  tokenUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
  clientIdEnv: 'MICROSOFT_CLIENT_ID',
  clientSecretEnv: 'MICROSOFT_CLIENT_SECRET',
  authParams: { response_mode: 'query', prompt: 'select_account' },
  pkce: true,
  consoleUrl: 'https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade',
};

const HTTPS_ONLY = 'Only accepts an https:// callback address, so it needs a deployed site or a tunnel.';

export const OAUTH_PROVIDERS: Record<string, OAuthProviderConfig> = {
  GMAIL: {
    ...GOOGLE,
    scopes: GMAIL_SCOPES,
    setupNote: 'Also enable the Gmail API for the same Google Cloud project.',
  },
  GOOGLE_CALENDAR: {
    ...GOOGLE,
    scopes: [
      'https://www.googleapis.com/auth/calendar.events',
      'https://www.googleapis.com/auth/calendar.readonly',
    ],
    setupNote: 'Also enable the Google Calendar API. Uses the same keys as Gmail.',
  },
  OUTLOOK: {
    ...MICROSOFT,
    scopes: ['offline_access', 'User.Read', 'Mail.Read', 'Mail.Send'],
  },
  MICROSOFT_CALENDAR: {
    ...MICROSOFT,
    scopes: ['offline_access', 'User.Read', 'Calendars.ReadWrite'],
    setupNote: 'Uses the same keys as Outlook.',
  },
  SLACK: {
    authorizeUrl: 'https://slack.com/oauth/v2/authorize',
    tokenUrl: 'https://slack.com/api/oauth.v2.access',
    clientIdEnv: 'SLACK_CLIENT_ID',
    clientSecretEnv: 'SLACK_CLIENT_SECRET',
    scopes: ['chat:write', 'channels:read'],
    scopeSeparator: ',',
    consoleUrl: 'https://api.slack.com/apps',
    setupNote: HTTPS_ONLY,
  },
  HUBSPOT: {
    authorizeUrl: 'https://app.hubspot.com/oauth/authorize',
    tokenUrl: 'https://api.hubapi.com/oauth/2026-03/token',
    clientIdEnv: 'HUBSPOT_CLIENT_ID',
    clientSecretEnv: 'HUBSPOT_CLIENT_SECRET',
    scopes: [
      'oauth',
      'crm.objects.contacts.read',
      'crm.objects.contacts.write',
      'crm.objects.deals.read',
      'crm.objects.deals.write',
    ],
    consoleUrl: 'https://app.hubspot.com/developer',
  },
  SALESFORCE: {
    authorizeUrl: 'https://login.salesforce.com/services/oauth2/authorize',
    tokenUrl: 'https://login.salesforce.com/services/oauth2/token',
    clientIdEnv: 'SALESFORCE_CLIENT_ID',
    clientSecretEnv: 'SALESFORCE_CLIENT_SECRET',
    scopes: ['api', 'refresh_token', 'openid', 'email', 'profile'],
    pkce: true,
    defaultExpiresIn: 3600,
    consoleUrl: 'https://login.salesforce.com',
    setupNote: 'In Salesforce Setup, create an External Client App with OAuth enabled.',
  },
  PIPEDRIVE: {
    authorizeUrl: 'https://oauth.pipedrive.com/oauth/authorize',
    tokenUrl: 'https://oauth.pipedrive.com/oauth/token',
    clientIdEnv: 'PIPEDRIVE_CLIENT_ID',
    clientSecretEnv: 'PIPEDRIVE_CLIENT_SECRET',
    // Pipedrive takes the permissions from the app's own settings
    scopes: [],
    basicAuth: true,
    consoleUrl: 'https://app.pipedrive.com/developer-hub',
  },
  CALENDLY: {
    authorizeUrl: 'https://auth.calendly.com/oauth/authorize',
    tokenUrl: 'https://auth.calendly.com/oauth/token',
    clientIdEnv: 'CALENDLY_CLIENT_ID',
    clientSecretEnv: 'CALENDLY_CLIENT_SECRET',
    scopes: [
      'users:read',
      'event_types:read',
      'availability:read',
      'scheduled_events:read',
      'webhooks:write',
    ],
    pkce: true,
    basicAuth: true,
    consoleUrl: 'https://developer.calendly.com/console/apps',
    setupNote: 'Choose a Sandbox app for localhost; production apps only accept https:// addresses.',
  },
  CAL_COM: {
    authorizeUrl: 'https://app.cal.com/auth/oauth2/authorize',
    tokenUrl: 'https://api.cal.com/v2/auth/oauth2/token',
    clientIdEnv: 'CALCOM_CLIENT_ID',
    clientSecretEnv: 'CALCOM_CLIENT_SECRET',
    scopes: ['PROFILE_READ', 'EVENT_TYPE_READ', 'SCHEDULE_READ', 'BOOKING_READ', 'BOOKING_WRITE'],
    consoleUrl: 'https://app.cal.com/settings/developer/oauth',
  },
  LINKEDIN_PARTNER: {
    authorizeUrl: 'https://www.linkedin.com/oauth/v2/authorization',
    tokenUrl: 'https://www.linkedin.com/oauth/v2/accessToken',
    clientIdEnv: 'LINKEDIN_CLIENT_ID',
    clientSecretEnv: 'LINKEDIN_CLIENT_SECRET',
    scopes: ['openid', 'profile', 'email'],
    consoleUrl: 'https://www.linkedin.com/developers/apps',
    setupNote: 'Add the "Sign In with LinkedIn using OpenID Connect" product to the app.',
  },
  WHATSAPP_BUSINESS: {
    authorizeUrl: 'https://www.facebook.com/v21.0/dialog/oauth',
    tokenUrl: 'https://graph.facebook.com/v21.0/oauth/access_token',
    clientIdEnv: 'META_APP_ID',
    clientSecretEnv: 'META_APP_SECRET',
    scopes: ['whatsapp_business_management', 'whatsapp_business_messaging'],
    scopeSeparator: ',',
    consoleUrl: 'https://developers.facebook.com/apps',
    setupNote: `Meta must verify your business first. ${HTTPS_ONLY}`,
  },
};

export interface OAuthTokens {
  accessToken: string;
  refreshToken?: string;
  expiresIn?: number;
  scope?: string;
  /** Salesforce and Pipedrive give each customer their own API address. */
  apiBaseUrl?: string;
}

export class OAuthTokenError extends Error {
  constructor(
    message: string,
    public readonly status: number
  ) {
    super(message);
  }
}

export function getOAuthClient(provider: string): { clientId: string; clientSecret: string } | null {
  const config = OAUTH_PROVIDERS[provider];
  const clientId = config && process.env[config.clientIdEnv]?.trim();
  const clientSecret = config && process.env[config.clientSecretEnv]?.trim();
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

function requireProvider(provider: string) {
  const config = OAUTH_PROVIDERS[provider];
  const client = getOAuthClient(provider);
  if (!config || !client) throw new Error(`One-click sign-in is not set up for ${provider}`);
  return { config, client };
}

export function buildAuthorizationUrl(
  provider: string,
  input: { redirectUri: string; state: string; codeChallenge: string }
): string {
  const { config, client } = requireProvider(provider);
  const params = new URLSearchParams({
    client_id: client.clientId,
    redirect_uri: input.redirectUri,
    response_type: 'code',
    state: input.state,
    ...config.authParams,
  });
  const metaConfigId = provider === 'WHATSAPP_BUSINESS' && process.env.META_LOGIN_CONFIG_ID;
  if (metaConfigId) {
    // Facebook Login for Business replaces the scope list with a saved configuration
    params.set('config_id', metaConfigId);
    params.set('override_default_response_type', 'true');
  } else if (config.scopes.length) {
    params.set('scope', config.scopes.join(config.scopeSeparator ?? ' '));
  }
  if (config.pkce) {
    params.set('code_challenge', input.codeChallenge);
    params.set('code_challenge_method', 'S256');
  }
  return `${config.authorizeUrl}?${params.toString()}`;
}

async function requestTokens(provider: string, grant: Record<string, string>): Promise<OAuthTokens> {
  const { config, client } = requireProvider(provider);
  const res = await fetch(config.tokenUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
      ...(config.basicAuth
        ? {
            Authorization: `Basic ${Buffer.from(`${client.clientId}:${client.clientSecret}`).toString('base64')}`,
          }
        : {}),
    },
    body: new URLSearchParams({
      ...grant,
      client_id: client.clientId,
      ...(config.basicAuth ? {} : { client_secret: client.clientSecret }),
    }),
    signal: AbortSignal.timeout(15_000),
  });
  const data = (await res.json().catch(() => ({}))) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
    instance_url?: string;
    api_domain?: string;
    error?: unknown;
  };
  // Slack reports failures with a 200, so the token itself is the only proof of success
  if (!res.ok || !data.access_token) {
    // Only the short code: the provider's free text never leaves the server (S-4)
    const reason =
      typeof data.error === 'string' && /^[a-z_]{1,40}$/.test(data.error) ? data.error : `HTTP ${res.status}`;
    throw new OAuthTokenError(`Sign-in was not accepted: ${reason}`, res.status);
  }
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    expiresIn: data.expires_in ?? config.defaultExpiresIn,
    scope: data.scope,
    apiBaseUrl: data.instance_url ?? data.api_domain,
  };
}

export function exchangeOAuthCode(
  provider: string,
  input: { code: string; redirectUri: string; codeVerifier?: string | null }
): Promise<OAuthTokens> {
  return requestTokens(provider, {
    grant_type: 'authorization_code',
    code: input.code,
    redirect_uri: input.redirectUri,
    ...(OAUTH_PROVIDERS[provider]?.pkce && input.codeVerifier
      ? { code_verifier: input.codeVerifier }
      : {}),
  });
}

export function refreshOAuthToken(provider: string, refreshToken: string): Promise<OAuthTokens> {
  return requestTokens(provider, { grant_type: 'refresh_token', refresh_token: refreshToken });
}

/** Google lets people untick individual permissions, which would break the integration later. */
export function missingGoogleScopes(provider: string, granted?: string): string[] {
  const config = OAUTH_PROVIDERS[provider];
  if (config?.tokenUrl !== GOOGLE.tokenUrl || !granted) return [];
  const have = new Set(granted.split(' '));
  return config.scopes.filter((scope) => !have.has(scope));
}

/** Meta's token doesn't say which phone number was shared, so look it up. */
export async function findWhatsAppPhoneNumberId(accessToken: string): Promise<string | null> {
  const { client } = requireProvider('WHATSAPP_BUSINESS');
  const graph = async (path: string, bearer: string) => {
    const res = await fetch(`https://graph.facebook.com/v21.0/${path}`, {
      headers: { Authorization: `Bearer ${bearer}` },
      signal: AbortSignal.timeout(10_000),
    });
    return res.ok ? ((await res.json()) as { data?: unknown }).data : null;
  };
  const info = (await graph(
    `debug_token?input_token=${encodeURIComponent(accessToken)}`,
    `${client.clientId}|${client.clientSecret}`
  )) as { granular_scopes?: Array<{ scope: string; target_ids?: string[] }> } | null;
  const accounts =
    info?.granular_scopes?.find((s) => s.scope === 'whatsapp_business_management')?.target_ids ?? [];
  for (const account of accounts) {
    const numbers = (await graph(`${encodeURIComponent(account)}/phone_numbers`, accessToken)) as Array<{
      id: string;
    }> | null;
    if (numbers?.[0]) return numbers[0].id;
  }
  return null;
}
