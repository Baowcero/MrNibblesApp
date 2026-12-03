import { Platform } from 'react-native';
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { api } from './api';

// Show a banner even while the app is open.
Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
});

let current: string | null = null;

/**
 * Asks for permission and gives the phone's Firebase token to the server, which sends pushes to it.
 * Android only for now, and not in Expo Go (it has no Firebase): there this quietly does nothing.
 */
export async function registerPush(): Promise<void> {
  if (Platform.OS !== 'android' || Constants.appOwnership === 'expo') return;
  try {
    await Notifications.setNotificationChannelAsync('default', { name: 'Mr Nibbles', importance: Notifications.AndroidImportance.HIGH });
    let { status } = await Notifications.getPermissionsAsync();
    if (status !== 'granted') status = (await Notifications.requestPermissionsAsync()).status;
    if (status !== 'granted') return;
    const token = (await Notifications.getDevicePushTokenAsync()).data;
    if (typeof token !== 'string' || token.length < 20) return;
    current = token;
    await api('devices', { body: { platform: 'android', push_token: token } });
  } catch { /* push is a bonus: never block the app */ }
}

/** Call before signing out, so this phone stops getting the previous person's notifications. */
export async function unregisterPush(): Promise<void> {
  if (!current) return;
  const token = current;
  current = null;
  try { await api(`devices/${encodeURIComponent(token)}`, { method: 'DELETE' }); } catch { /* the server drops dead tokens by itself */ }
}

/** Runs the callback with the notification's target ("order:<id>") when the person taps a push. */
export function onPushTap(fn: (target: string) => void): () => void {
  const sub = Notifications.addNotificationResponseReceivedListener((r) => {
    const t = r.notification.request.content.data?.target;
    if (typeof t === 'string' && t) fn(t);
  });
  return () => sub.remove();
}
