/**
 * Ring, straight from Ring's own Partner API (a "private app" for one household). It adds what
 * Home Assistant cannot give: footage from any time Ring kept (scroll back through 24/7
 * recording or past events), the event history, and Ring's own live video. The display never
 * talks to Ring: Ring's API only answers servers, so every call goes through Mantel's server.
 */
import { z } from 'zod';
import type { PluginManifest } from './plugins.js';

export const RingDeviceKind = z.enum(['doorbell', 'camera', 'other']);
export type RingDeviceKind = z.infer<typeof RingDeviceKind>;

export const RingDevice = z.object({
  /** Ring's device id. */
  id: z.string(),
  name: z.string(),
  kind: RingDeviceKind,
  /** Battery cameras end a live session after 30 seconds (wired ones after 60). */
  battery: z.boolean(),
  /** null when Ring did not say. */
  online: z.boolean().nullable(),
});
export type RingDevice = z.infer<typeof RingDevice>;

/** Where the live view gets its video: Home Assistant (default) or Ring's own API. */
export const RingLiveVia = z.enum(['homeassistant', 'ring']);
export type RingLiveVia = z.infer<typeof RingLiveVia>;

export const RingStatusResponse = z.object({
  /** The plugin has its client id, secret and signing key. */
  configured: z.boolean(),
  /** A Ring account is linked and its tokens still work. */
  linked: z.boolean(),
  /** The Ring account's email, masked ("j***@gmail.com"). */
  account: z.string().nullable(),
  devices: z.array(RingDevice),
  liveVia: RingLiveVia,
  /** How many days back the timeline offers. */
  days: z.number().int().min(1).max(60),
  /** Written for a person; null when all is well. */
  problem: z.string().nullable(),
});
export type RingStatusResponse = z.infer<typeof RingStatusResponse>;

export const RingEventKind = z.enum(['motion', 'ring', 'other']);
export type RingEventKind = z.infer<typeof RingEventKind>;

export const RingEvent = z.object({
  id: z.string(),
  deviceId: z.string(),
  kind: RingEventKind,
  /** Ring's finer kind when it gives one: `human`, `vehicle`, `package`... */
  subType: z.string().nullable(),
  /** Epoch milliseconds. */
  at: z.number(),
});
export type RingEvent = z.infer<typeof RingEvent>;

export const RingEventsQuery = z.object({
  /** Epoch ms; defaults to 24 hours before `to`. */
  from: z.coerce.number().optional(),
  /** Epoch ms; defaults to now. */
  to: z.coerce.number().optional(),
});
export const RingEventsResponse = z.object({ events: z.array(RingEvent) });
export type RingEventsResponse = z.infer<typeof RingEventsResponse>;

/** Longest clip Ring hands out in one request (15 minutes). */
export const RING_MAX_CLIP_MS = 900_000;

export const RingClipQuery = z.object({
  key: z.string().optional(),
  /** Epoch ms where the clip starts. */
  start: z.coerce.number(),
  /** Milliseconds; at most `RING_MAX_CLIP_MS`. */
  duration: z.coerce.number().int().min(1000).max(RING_MAX_CLIP_MS).default(60_000),
});

export const RingSnapshotQuery = z.object({
  key: z.string().optional(),
  /** Epoch ms of the picture wanted; now when missing. */
  at: z.coerce.number().optional(),
  t: z.string().optional(),
});

export const RingLiveRequest = z.object({ offer: z.string().min(1).max(64_000) });
export const RingLiveResponse = z.object({
  /** Mantel's id for Ring's WHEP session; close it with `ringLiveClose`. */
  session: z.string(),
  answer: z.string(),
  /** Ring ends a session by itself after this many seconds (30 battery, 60 wired). */
  maxSeconds: z.number().int(),
});
export type RingLiveResponse = z.infer<typeof RingLiveResponse>;
export const RingOk = z.object({ ok: z.literal(true) });

/** Ring's Partner API endpoints Mantel uses. */
export const RING_API = 'https://api.amazonvision.com';
export const RING_OAUTH = 'https://oauth.ring.com/oauth/token';

/** The paths Ring's servers and the Ring app call. They must be reachable over HTTPS. */
export const RING_PUBLIC_PATHS = {
  link: '/api/ring/link',
  token: '/api/ring/token-exchange',
  webhook: '/api/ring/webhook',
  home: '/settings#integrations',
} as const;

const f = (
  x: Partial<PluginManifest['fields'][number]> &
    Pick<PluginManifest['fields'][number], 'key' | 'label' | 'type'>,
): PluginManifest['fields'][number] => ({
  required: false,
  advanced: false,
  readOnly: false,
  ...x,
});

export const ringManifest: PluginManifest = {
  id: 'ring',
  name: 'Ring (developer API)',
  description:
    'Scroll back through Ring recordings on the wall, and use Ring’s own live video. Uses a private app from Ring’s developer program.',
  category: 'home',
  step: null,
  connect: 'fields',
  optional: true,
  docs: 'ring.md',
  directions: [
    'Mantel must be reachable over HTTPS from the internet at the address below, for example through a Cloudflare Tunnel. Ring’s servers call it to finish linking and to send motion and doorbell events.',
    'Sign up at the [Ring developer console](https://developer.amazon.com/ring/console/apps) and finish the identity check.',
    'Under Private Apps, create an app named Mantel with the Video and Device scopes. Save the Client ID, Client Secret and HMAC Signature Key: Ring shows them only once.',
    'Under Account linking, paste the four addresses shown below, then save and run Validate account linking.',
    'Paste the three values here and save. Then, in the Ring app, open My Ring Apps, choose Mantel, pick your cameras and confirm. Enter Mantel’s admin PIN when the page asks.',
  ],
  fields: [
    f({
      key: 'clientId',
      label: 'Client ID',
      type: 'text',
      required: true,
      getItHere: {
        label: 'Ring developer console, Private Apps',
        url: 'https://developer.amazon.com/ring/console/apps',
      },
      env: 'RING_CLIENT_ID',
    }),
    f({
      key: 'clientSecret',
      label: 'Client secret',
      type: 'secret',
      required: true,
      env: 'RING_CLIENT_SECRET',
    }),
    f({
      key: 'hmacKey',
      label: 'HMAC signature key',
      type: 'secret',
      required: true,
      help: 'Checks that link requests and events really come from Ring.',
      env: 'RING_HMAC_KEY',
    }),
    f({
      key: 'liveVia',
      label: 'Live view uses',
      type: 'select',
      default: 'homeassistant',
      options: [
        { value: 'homeassistant', label: 'Home Assistant (sound, longer sessions)' },
        { value: 'ring', label: 'Ring’s API (video only, 30 to 60 s sessions)' },
      ],
      help: 'Try both and keep whichever starts faster on your wall.',
    }),
    f({
      key: 'days',
      label: 'Days of history to offer',
      type: 'number',
      default: 7,
      min: 1,
      max: 60,
      help: 'How far back the timeline scrolls. Ring keeps what your plan keeps; older days show nothing.',
    }),
    f({
      key: 'accountLinkUrl',
      label: 'Account Link URL',
      type: 'url',
      readOnly: true,
      help: 'Paste into the Ring developer console, Account linking.',
    }),
    f({ key: 'tokenExchangeUrl', label: 'Token Exchange URL', type: 'url', readOnly: true }),
    f({ key: 'webhookUrl', label: 'Webhook URL', type: 'url', readOnly: true }),
    f({ key: 'homepageUrl', label: 'App Homepage URL', type: 'url', readOnly: true }),
  ],
  contributes: { events: ['ring.event'] },
};
