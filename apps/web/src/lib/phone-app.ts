import { create } from 'zustand';
import { api, API_BASE } from './api';

/** Chrome's offer to install the app. Other browsers need the steps shown on the Get app page. */
interface InstallPrompt extends Event {
  prompt: () => Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export const useInstall = create<{ prompt: InstallPrompt | null }>(() => ({ prompt: null }));

export interface PushDevice {
  id: string;
  endpoint: string;
  label: string;
  types: string[];
}
export interface PushSettings {
  publicKey: string;
  devices: PushDevice[];
}

const agent = navigator.userAgent;
// iPads say they are a Mac, but Macs have no touch screen
export const isIphone = /iPhone|iPad/.test(agent) || (/Mac/.test(agent) && navigator.maxTouchPoints > 1);
export const isAndroid = /Android/.test(agent);
export const isInstalled = () =>
  matchMedia('(display-mode: standalone)').matches ||
  (navigator as { standalone?: boolean }).standalone === true;

/** Phones can only open and install the app from a real https address. */
export const isOnline =
  location.protocol === 'https:' && !/^(localhost|127\.|\[)/.test(location.hostname);

/** iPhones allow notifications only in the installed app. */
export const canNotify = () =>
  'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

export function startPhoneApp() {
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    useInstall.setState({ prompt: event as InstallPrompt });
  });
  window.addEventListener('appinstalled', () => useInstall.setState({ prompt: null }));
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker
      .register(`/sw.js?api=${encodeURIComponent(API_BASE)}`)
      .catch((err) => console.warn('Notifications are unavailable', err));
  }
}

export async function currentSubscription(): Promise<PushSubscription | null> {
  if (!canNotify()) return null;
  const registration = await navigator.serviceWorker.getRegistration();
  return (await registration?.pushManager.getSubscription()) ?? null;
}

function deviceLabel(): string {
  const device = /iPhone/.test(agent)
    ? 'iPhone'
    : isIphone
      ? 'iPad'
      : isAndroid
        ? 'Android phone'
        : /Mac/.test(agent)
          ? 'Mac'
          : /Windows/.test(agent)
            ? 'Windows computer'
            : 'Computer';
  if (isInstalled()) return `${device} (app)`;
  const browser = /Edg\//.test(agent)
    ? 'Edge'
    : /Firefox\//.test(agent)
      ? 'Firefox'
      : /Chrome\//.test(agent)
        ? 'Chrome'
        : 'Safari';
  return `${device} (${browser})`;
}

const SUBSCRIBE_TIMEOUT_MS = 90_000;

const toBytes = (base64url: string) =>
  Uint8Array.from(atob(base64url.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

const saveDevice = (subscription: PushSubscription, types: string[]) =>
  api.put<{ id: string }>('/notifications/push', {
    subscription: subscription.toJSON(),
    label: deviceLabel(),
    types,
  });

/** Must be called from a tap, or the browser won't ask for permission. */
export async function turnOnNotifications(publicKey: string, types: string[]) {
  if ((await Notification.requestPermission()) !== 'granted') {
    throw new Error(
      'Notifications are blocked for Neqtra. Allow them in your browser or phone settings, then try again.'
    );
  }
  const registration = await navigator.serviceWorker.ready;
  // One made for another installation of Neqtra can't be used
  await (await registration.pushManager.getSubscription())?.unsubscribe();
  // A browser's first time can take half a minute. Don't retry sooner: when both requests
  // finish, the address from the second one no longer works.
  const subscription = await Promise.race([
    registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: toBytes(publicKey),
    }),
    new Promise<never>((_, reject) =>
      setTimeout(
        () =>
          reject(
            new Error('Your browser’s notification service didn’t answer. Reload the page and try again.')
          ),
        SUBSCRIBE_TIMEOUT_MS
      )
    ),
  ]);
  return saveDevice(subscription, types);
}

export async function changeNotificationTypes(types: string[]) {
  const subscription = await currentSubscription();
  if (!subscription) throw new Error('Notifications are off on this device.');
  return saveDevice(subscription, types);
}

/** Also called on sign-out, so the next person doesn't see this person's messages. */
export async function turnOffNotifications() {
  const subscription = await currentSubscription();
  if (!subscription) return;
  const registration = await navigator.serviceWorker.ready;
  for (const notification of await registration.getNotifications()) notification.close();
  const { devices } = await api.get<PushSettings>('/notifications/push');
  const device = devices.find((d) => d.endpoint === subscription.endpoint);
  if (device) await api.delete(`/notifications/push/${device.id}`);
  await subscription.unsubscribe();
}
