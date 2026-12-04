import { Injectable, Logger } from '@nestjs/common';

/**
 * Sends push notifications through Firebase Cloud Messaging.
 * Set FIREBASE_SERVICE_ACCOUNT_JSON (the service account key as one line of JSON) and run `npm i firebase-admin` in apps/api.
 * Without the key it runs in dev mode: nothing is sent, the message is only logged.
 */
@Injectable()
export class PushSender {
  private readonly log = new Logger('Push');
  private messaging: any | null | undefined;

  private async init() {
    if (this.messaging !== undefined) return this.messaging;
    // Either the key as JSON, or the same JSON encoded as base64 (easier to paste into a hosting dashboard).
    const b64 = process.env.FIREBASE_SERVICE_ACCOUNT_BASE64;
    const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON ?? (b64 ? Buffer.from(b64, 'base64').toString('utf8') : undefined);
    if (!raw) {
      this.log.warn('FIREBASE_SERVICE_ACCOUNT_BASE64 / FIREBASE_SERVICE_ACCOUNT_JSON is not set: push runs in dev mode (logged only)');
      return (this.messaging = null);
    }
    try {
      // Names kept in variables so the API still builds where firebase-admin is not installed (dev mode).
      const appPkg = 'firebase-admin/app';
      const messagingPkg = 'firebase-admin/messaging';
      const { initializeApp, getApps, cert }: any = await import(appPkg);
      const { getMessaging }: any = await import(messagingPkg);
      const app = getApps().length ? getApps()[0] : initializeApp({ credential: cert(JSON.parse(raw)) });
      return (this.messaging = getMessaging(app));
    } catch (e) {
      this.log.error(`Could not start Firebase (is firebase-admin installed?): ${(e as Error).message}`);
      return (this.messaging = null);
    }
  }

  /** Returns the tokens Firebase says are no longer valid, so they can be removed. */
  async send(tokens: string[], title: string, body: string, data: Record<string, string> = {}): Promise<string[]> {
    if (tokens.length === 0) return [];
    const messaging = await this.init();
    if (!messaging) {
      this.log.log(`[dev] push to ${tokens.length} device(s): ${title} - ${body}`);
      return [];
    }
    const res = await messaging.sendEachForMulticast({ tokens, notification: { title, body }, data });
    const dead: string[] = [];
    res.responses.forEach((r: any, i: number) => {
      const code = r.error?.code as string | undefined;
      if (code === 'messaging/registration-token-not-registered' || code === 'messaging/invalid-registration-token') dead.push(tokens[i]!);
    });
    return dead;
  }
}
