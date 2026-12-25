import { prisma } from '@neqtra/database';
import { getAccessToken } from './integration-auth.js';

/** A valid access token for a stored sign-in, renewed shortly before it expires. */
export async function resolveFreshOAuthAccessToken(
  _provider: string,
  oauthToken: { id: string }
): Promise<string> {
  const { integrationId } = await prisma.oAuthToken.findUniqueOrThrow({
    where: { id: oauthToken.id },
    select: { integrationId: true },
  });
  return getAccessToken(integrationId);
}
