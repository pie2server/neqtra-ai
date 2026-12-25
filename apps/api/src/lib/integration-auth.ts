import { prisma } from '@neqtra/database';
import { AppError, decryptSecret, encryptSecret } from '@neqtra/shared';
import { OAuthTokenError, refreshOAuthToken } from '@neqtra/integrations';
import { env } from '../config/env.js';
import { notifyMembers } from '../modules/notifications/notify.js';

const refreshing = new Map<string, Promise<string>>();

/** A valid access token for a connected account, renewed shortly before it expires. */
export async function getAccessToken(integrationId: string): Promise<string> {
  const token = await prisma.oAuthToken.findFirst({
    where: { integrationId },
    orderBy: { createdAt: 'desc' },
  });
  if (!token) {
    throw new AppError(422, 'INTEGRATION_NOT_AUTHORIZED', 'This connection has no saved sign-in.');
  }
  if (!token.expiresAt || token.expiresAt.getTime() > Date.now() + 60_000) {
    return decryptSecret(token.encryptedAccessToken, env.ENCRYPTION_KEY);
  }

  // Some providers accept each refresh token only once, so parallel callers must share the result
  const active = refreshing.get(token.id);
  if (active) return active;
  const run = renew(token).finally(() => refreshing.delete(token.id));
  refreshing.set(token.id, run);
  return run;
}

async function renew(token: {
  id: string;
  integrationId: string;
  encryptedRefreshToken: string | null;
}): Promise<string> {
  const { provider, displayName, organizationId, workspaceId } = await prisma.integration.findUniqueOrThrow({
    where: { id: token.integrationId },
    select: { provider: true, displayName: true, organizationId: true, workspaceId: true },
  });
  const requireReconnect = async () => {
    const message = `${displayName} needs to be reconnected in Integrations.`;
    await prisma.integration.update({
      where: { id: token.integrationId },
      data: { status: 'REQUIRES_REAUTH', lastError: message },
    });
    await notifyMembers({
      organizationId,
      workspaceId,
      permission: 'integrations:manage',
      type: 'PROBLEM',
      title: `Reconnect ${displayName}`,
      body: 'Neqtra can no longer use it. Until you reconnect it, email or bookings stand still.',
      linkUrl: '/app/integrations',
      dedupeKey: `connection_${token.integrationId}`,
    });
    return new AppError(422, 'REAUTH_REQUIRED', message);
  };
  if (!token.encryptedRefreshToken) throw await requireReconnect();

  let renewed;
  try {
    renewed = await refreshOAuthToken(
      provider,
      decryptSecret(token.encryptedRefreshToken, env.ENCRYPTION_KEY)
    );
  } catch (err) {
    // 400 means access was revoked or expired; anything else (network, 5xx) may be temporary
    if (err instanceof OAuthTokenError && err.status === 400) throw await requireReconnect();
    throw err;
  }
  await prisma.oAuthToken.update({
    where: { id: token.id },
    data: {
      encryptedAccessToken: encryptSecret(renewed.accessToken, env.ENCRYPTION_KEY),
      ...(renewed.refreshToken
        ? { encryptedRefreshToken: encryptSecret(renewed.refreshToken, env.ENCRYPTION_KEY) }
        : {}),
      expiresAt: renewed.expiresIn ? new Date(Date.now() + renewed.expiresIn * 1000) : null,
    },
  });
  return renewed.accessToken;
}

/** The API key of an account that is connected with one. */
export async function getStoredApiKey(integrationId: string): Promise<string> {
  const saved = await prisma.integrationCredential.findFirst({
    where: { integrationId },
    orderBy: { createdAt: 'desc' },
  });
  const apiKey =
    saved && (JSON.parse(decryptSecret(saved.encryptedPayload, env.ENCRYPTION_KEY)) as { apiKey?: string }).apiKey;
  if (!apiKey) throw new AppError(422, 'INTEGRATION_NOT_AUTHORIZED', 'This connection has no saved API key.');
  return apiKey;
}
