import { secureFetch } from '../core/secure-fetch.js';
import type { ConnectionTestResult } from '../core/types.js';
import { testGmailConnection } from './gmail.js';
import { testOutlookConnection } from './outlook.js';
import { getProviderAdapter } from './tier-adapters.js';

type Account = Pick<ConnectionTestResult, 'externalAccountId' | 'accountEmail' | 'accountName'>;

interface Check {
  url: string;
  headers?: Record<string, string>;
  method?: 'GET' | 'POST';
  /** Reads the account from a successful response. Throw to reject it. */
  account: (body: never) => Account;
}

const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
const id = (value: unknown) => (value == null ? undefined : String(value));

function need(credentials: Record<string, string>, ...keys: string[]) {
  for (const key of keys) {
    if (!credentials[key]?.trim()) throw new Error(`Missing ${key}`);
  }
}

/**
 * One cheap authenticated request per provider that proves the credentials work.
 * `accessToken` comes from one-click sign-in, `apiKey` / `botToken` were pasted by the user.
 */
const CHECKS: Record<string, (c: Record<string, string>) => Check> = {
  INSTANTLY: (c) => {
    need(c, 'apiKey');
    return {
      url: 'https://api.instantly.ai/api/v2/campaigns?limit=1',
      headers: bearer(c.apiKey),
      account: () => ({ accountName: 'Instantly Workspace' }),
    };
  },
  SMARTLEAD: (c) => {
    need(c, 'apiKey');
    return {
      url: `https://server.smartlead.ai/api/v1/campaigns?api_key=${encodeURIComponent(c.apiKey)}`,
      account: () => ({ accountName: 'Smartlead Account' }),
    };
  },
  LEMLIST: (c) => {
    need(c, 'apiKey');
    return {
      url: 'https://api.lemlist.com/api/team',
      headers: { Authorization: `Basic ${Buffer.from(`:${c.apiKey}`).toString('base64')}` },
      account: (b: { _id?: string; name?: string }) => ({
        externalAccountId: id(b._id),
        accountName: b.name ?? 'Lemlist Team',
      }),
    };
  },
  WHATSAPP_BUSINESS: (c) => {
    need(c, 'accessToken', 'phoneNumberId');
    return {
      url: `https://graph.facebook.com/v21.0/${encodeURIComponent(c.phoneNumberId)}`,
      headers: bearer(c.accessToken),
      account: (b: { display_phone_number?: string; verified_name?: string }) => ({
        externalAccountId: c.phoneNumberId,
        accountName: [b.verified_name, b.display_phone_number].filter(Boolean).join(' ') || undefined,
      }),
    };
  },
  SLACK: (c) => {
    const token = c.accessToken || c.botToken;
    need({ botToken: token }, 'botToken');
    return {
      url: 'https://slack.com/api/auth.test',
      method: 'POST',
      headers: bearer(token),
      account: (b: { ok?: boolean; error?: string; team?: string; team_id?: string }) => {
        if (!b.ok) throw new Error(b.error ?? 'Slack auth.test failed');
        return { externalAccountId: b.team_id, accountName: b.team };
      },
    };
  },
  HUBSPOT: (c) => {
    const token = c.accessToken || c.apiKey;
    need({ apiKey: token }, 'apiKey');
    return {
      url: 'https://api.hubapi.com/account-info/v3/details',
      headers: bearer(token),
      account: (b: { portalId?: number }) => ({
        externalAccountId: id(b.portalId),
        accountName: b.portalId ? `HubSpot ${b.portalId}` : 'HubSpot Portal',
      }),
    };
  },
  SALESFORCE: (c) => {
    need(c, 'accessToken', 'apiBaseUrl');
    return {
      url: `${c.apiBaseUrl}/services/oauth2/userinfo`,
      headers: bearer(c.accessToken),
      account: (b: { user_id?: string; email?: string; name?: string }) => ({
        externalAccountId: b.user_id,
        accountEmail: b.email,
        accountName: b.name,
      }),
    };
  },
  PIPEDRIVE: (c) => {
    if (!c.accessToken) need(c, 'apiKey');
    return {
      ...(c.accessToken
        ? {
            url: `${c.apiBaseUrl ?? 'https://api.pipedrive.com'}/v1/users/me`,
            headers: bearer(c.accessToken),
          }
        : { url: `https://api.pipedrive.com/v1/users/me?api_token=${encodeURIComponent(c.apiKey)}` }),
      account: (b: {
        data?: { id?: number; company_id?: number; email?: string; company_name?: string };
      }) => ({
        externalAccountId: b.data?.id ? `${b.data.company_id}:${b.data.id}` : undefined,
        accountEmail: b.data?.email,
        accountName: b.data?.company_name ?? 'Pipedrive Account',
      }),
    };
  },
  CAL_COM: (c) => {
    const token = c.accessToken || c.apiKey;
    need({ apiKey: token }, 'apiKey');
    return {
      url: 'https://api.cal.com/v2/me',
      headers: bearer(token),
      account: (b: { data?: { id?: number; email?: string; name?: string } }) => ({
        externalAccountId: id(b.data?.id),
        accountEmail: b.data?.email,
        accountName: b.data?.name ?? undefined,
      }),
    };
  },
  CALENDLY: (c) => {
    const token = c.accessToken || c.apiKey;
    need({ apiKey: token }, 'apiKey');
    return {
      url: 'https://api.calendly.com/users/me',
      headers: bearer(token),
      account: (b: { resource?: { uri?: string; email?: string; name?: string } }) => ({
        externalAccountId: b.resource?.uri,
        accountEmail: b.resource?.email,
        accountName: b.resource?.name,
      }),
    };
  },
  GOOGLE_CALENDAR: (c) => {
    need(c, 'accessToken');
    return {
      url: 'https://www.googleapis.com/calendar/v3/calendars/primary',
      headers: bearer(c.accessToken),
      // The primary calendar's id is the account's email address
      account: (b: { id?: string }) => ({ externalAccountId: b.id, accountEmail: b.id }),
    };
  },
  LINKEDIN_PARTNER: (c) => {
    need(c, 'accessToken');
    return {
      url: 'https://api.linkedin.com/v2/userinfo',
      headers: bearer(c.accessToken),
      account: (b: { sub?: string; email?: string; name?: string }) => ({
        externalAccountId: b.sub,
        accountEmail: b.email,
        accountName: b.name,
      }),
    };
  },
  N8N: (c) => {
    need(c, 'baseUrl', 'apiKey');
    const base = c.baseUrl.trim().replace(/\/$/, '');
    if (!/^https?:\/\//i.test(base)) throw new Error('The n8n address must start with https://');
    return {
      url: `${base}/api/v1/workflows?limit=1`,
      headers: { 'X-N8N-API-KEY': c.apiKey },
      account: () => ({ externalAccountId: base, accountName: base }),
    };
  },
};

/**
 * Checks a connection against the live provider.
 * NEVER reports success without a real 2xx response.
 */
export async function testExternalConnector(input: {
  provider: string;
  credentials: Record<string, string>;
}): Promise<ConnectionTestResult> {
  const provider = input.provider.toUpperCase();
  const { credentials } = input;
  if (provider === 'GMAIL') return testGmailConnection(credentials.accessToken ?? '');
  if (provider === 'OUTLOOK' || provider === 'MICROSOFT_CALENDAR') {
    return testOutlookConnection(credentials.accessToken ?? '');
  }

  const start = Date.now();
  const elapsed = () => Date.now() - start;
  try {
    const check = CHECKS[provider]?.(credentials);
    if (!check) {
      const adapter = getProviderAdapter(provider);
      if (!adapter) return { ok: false, latencyMs: 0, error: `${provider} can't be connected yet.` };
      return await adapter.testConnection(credentials);
    }
    // Some addresses are typed in by customers, so private networks are off limits
    const res = await secureFetch(check.url, {
      method: check.method ?? 'GET',
      headers: check.headers,
      signal: AbortSignal.timeout(10_000),
    });
    if (res.status === 401 || res.status === 403) {
      return { ok: false, latencyMs: elapsed(), error: `The key was rejected (HTTP ${res.status})` };
    }
    if (!res.ok) {
      return { ok: false, latencyMs: elapsed(), error: `The provider answered HTTP ${res.status}` };
    }
    const account = check.account((await res.json().catch(() => ({}))) as never);
    return { ok: true, latencyMs: elapsed(), ...account };
  } catch (err) {
    return {
      ok: false,
      latencyMs: elapsed(),
      error: err instanceof Error ? err.message : 'Connection test failed',
    };
  }
}

export async function postSlackNotification(input: {
  botToken: string;
  channel: string;
  text: string;
}): Promise<{ ok: boolean; error?: string }> {
  const res = await secureFetch('https://slack.com/api/chat.postMessage', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${input.botToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ channel: input.channel, text: input.text }),
    signal: AbortSignal.timeout(10_000),
  });
  const data = (await res.json()) as { ok?: boolean; error?: string };
  return { ok: Boolean(data.ok), error: data.error };
}
