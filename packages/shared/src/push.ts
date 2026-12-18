// Push notifications to phones and browsers (Web Push).
import { z } from "zod";

/** What the browser's PushSubscription.toJSON() gives, as the app sends it. */
export const PushSubscribeSchema = z.object({
  endpoint: z.string().url().startsWith("https://").max(1000),
  keys: z.object({
    p256dh: z.string().min(10).max(200),
    auth: z.string().min(4).max(100),
  }),
});
export type PushSubscribeInput = z.infer<typeof PushSubscribeSchema>;

export const PushUnsubscribeSchema = z.object({ endpoint: z.string().max(1000) });

export interface PushConfigDto {
  /** False until the server has VAPID keys. */
  enabled: boolean;
  /** The VAPID public key (base64url), for PushManager.subscribe. */
  publicKey: string | null;
}

/** What the service worker receives and shows. */
export interface PushPayload {
  title: string;
  body: string;
  /** Opened when the notification is tapped (a path in the app). */
  url: string;
  /** Notifications with the same tag replace each other (one per conversation). */
  tag: string;
  /** The person has quiet hours on: the device shows it silently from 10 PM to 6 AM. */
  quiet?: boolean;
  kind: string;
}
