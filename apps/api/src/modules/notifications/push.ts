import crypto from 'node:crypto';
import { generateRequestDetails } from 'web-push';
import { prisma, type PushDevice } from '@neqtra/database';
import { env } from '../../config/env.js';
import { logger } from '../../lib/logger.js';

/** What a person can choose to be notified about, per device. */
export const PUSH_TYPES = [
  'EMAIL',
  'CALL',
  'APPROVAL',
  'MEETING',
  'TEAM',
  'WORKFLOW_ALERT',
  'PROBLEM',
] as const;
export type PushType = (typeof PUSH_TYPES)[number];

export interface PushContent {
  title: string;
  body: string;
  /** Opened when the notification is tapped. */
  url: string;
  /** A newer notification with the same tag replaces the older one. */
  tag?: string;
  /** Adds an "Approve & send" button, which uses this code. */
  approveToken?: string;
}

const KEEP_TRYING_SECONDS = 24 * 60 * 60;
const TIMEOUT_MS = 10_000;

/** The browser makers' own services. Requests to any other address are refused. */
const PUSH_SERVICES =
  /^(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|web\.push\.apple\.com|([\w-]+\.)+notify\.windows\.com)$/;

export function isPushService(endpoint: string): boolean {
  try {
    const url = new URL(endpoint);
    return url.protocol === 'https:' && !url.port && PUSH_SERVICES.test(url.hostname);
  } catch {
    return false;
  }
}

let keys: { publicKey: string; privateKey: string } | undefined;

/**
 * Identifies this installation to the push services. Made from ENCRYPTION_KEY, so it needs no
 * setup and devices stay connected when the app moves to another server.
 */
export function vapidKeys() {
  if (!keys) {
    const ecdh = crypto.createECDH('prime256v1');
    ecdh.setPrivateKey(
      crypto.createHmac('sha256', env.ENCRYPTION_KEY).update('web-push-vapid').digest()
    );
    keys = {
      publicKey: ecdh.getPublicKey('base64url'),
      privateKey: ecdh.getPrivateKey('base64url').padStart(43, 'A'),
    };
  }
  return keys;
}

/** The content is encrypted for the device; the push service can't read it. */
export async function sendPush(device: PushDevice, content: PushContent): Promise<boolean> {
  try {
    const request = generateRequestDetails(
      { endpoint: device.endpoint, keys: { p256dh: device.p256dh, auth: device.auth } },
      JSON.stringify(content),
      {
        vapidDetails: {
          // Push services want a contact address; a local one is refused
          subject: env.APP_URL.startsWith('https:') ? env.APP_URL : 'mailto:push@example.com',
          ...vapidKeys(),
        },
        TTL: KEEP_TRYING_SECONDS,
        urgency: 'high',
      }
    );
    const res = await fetch(request.endpoint, {
      method: request.method,
      headers: request.headers as Record<string, string>,
      body: request.body,
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.ok) return true;
    if (res.status === 404 || res.status === 410) {
      // The app was removed from that device, or notifications were blocked there
      await prisma.pushDevice.deleteMany({ where: { id: device.id } });
    } else {
      logger.warn({ status: res.status, deviceId: device.id }, 'Push notification refused');
    }
  } catch (err) {
    logger.warn({ err, deviceId: device.id }, 'Push notification failed');
  }
  return false;
}

export async function pushToUsers(
  userIds: string[],
  type: PushType,
  contentFor: (device: PushDevice) => PushContent
) {
  const devices = await prisma.pushDevice.findMany({
    where: { userId: { in: userIds }, types: { has: type } },
  });
  await Promise.all(devices.map((device) => sendPush(device, contentFor(device))));
}
