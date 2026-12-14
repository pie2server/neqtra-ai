import { prisma } from '@neqtra/database';
import { decryptSecret, encryptSecret } from '@neqtra/shared';
import { refreshGmailToken, refreshOutlookToken } from '@neqtra/integrations';
import { env } from '../config/env.js';

/**
 * Decrypts a persisted OAuthToken access token and refreshes it with the vendor
 * when within 120 seconds of expiry, persisting the rotated encrypted secret.
 */
export async function resolveFreshOAuthAccessToken(
  provider: string,
  oauthToken: {
    id: string;
    encryptedAccessToken: string;
    encryptedRefreshToken: string | null;
    expiresAt: Date | null;
  }
): Promise<string> {
  let token = decryptSecret(oauthToken.encryptedAccessToken, env.ENCRYPTION_KEY);
  const expiresSoon =
    oauthToken.expiresAt && oauthToken.expiresAt.getTime() <= Date.now() + 120_000;

  if (!expiresSoon || !oauthToken.encryptedRefreshToken) {
    return token;
  }

  const refreshToken = decryptSecret(oauthToken.encryptedRefreshToken, env.ENCRYPTION_KEY);
  const isGoogle = provider === 'GMAIL' || provider === 'GOOGLE_CALENDAR';
  const refreshed = isGoogle
    ? await refreshGmailToken({
        clientId: process.env.GOOGLE_CLIENT_ID || '',
        clientSecret: process.env.GOOGLE_CLIENT_SECRET || '',
        refreshToken,
      })
    : await refreshOutlookToken({
        clientId: process.env.MICROSOFT_CLIENT_ID || '',
        clientSecret: process.env.MICROSOFT_CLIENT_SECRET || '',
        refreshToken,
      });

  token = refreshed.access_token;
  await prisma.oAuthToken.update({
    where: { id: oauthToken.id },
    data: {
      encryptedAccessToken: encryptSecret(token, env.ENCRYPTION_KEY),
      expiresAt: new Date(Date.now() + refreshed.expires_in * 1000),
    },
  });
  return token;
}
