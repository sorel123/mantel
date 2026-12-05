/**
 * The Ring provider behind the `ring` plugin: account linking, tokens, devices, the event log,
 * clips, snapshots and WHEP live video. Tokens and the event log live in SQLite `kv`, like
 * Google's tokens. Nothing is downloaded ahead of time: a clip is fetched from Ring when the
 * wall asks for it and streamed straight through.
 */
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import type { RingDevice, RingEvent, RingLiveVia, RingStatusResponse } from '@mantel/shared';
import { kvGet, kvSet } from '../../db/index.js';
import { HttpError } from '../../errors.js';
import { log } from '../../log.js';
import type { ProviderContext, RingBytes, RingProvider } from '../../providers/types.js';
import {
  RingApiError,
  RingClient,
  maskEmail,
  ringProblem,
  toEvent,
  type RingTokens,
} from './client.js';

const TOKENS_KEY = 'ring.tokens';
const EVENTS_KEY = 'ring.events';
const HW_KEY = 'ring.hardwareId';
/** Ring's nonce is good for 10 minutes. */
const NONCE_MS = 600_000;
/** Refresh this long before the access token runs out. */
const REFRESH_EARLY_MS = 5 * 60_000;
const DEVICES_TTL_MS = 10 * 60_000;
const HISTORY_TTL_MS = 2 * 60_000;
const MAX_EVENTS = 5000;

interface Linked extends RingTokens {
  accountId: string;
  email?: string;
  linkedAt: string;
  /** Set when Ring refused the refresh token; the wall says to link again. */
  revoked?: boolean;
}

interface Unclaimed extends RingTokens {
  accountId: string;
  email?: string;
  at: number;
}

export interface RingSettings {
  clientId: string;
  clientSecret: string;
  hmacKey: string;
  liveVia: RingLiveVia;
  days: number;
}

/** HMAC-SHA256 of `<time>:<account_id>`, URL-safe Base64 without padding (Ring's nonce). */
export function ringNonce(hmacKey: string, time: string, accountId: string): string {
  return createHmac('sha256', hmacKey).update(`${time}:${accountId}`).digest('base64url');
}

/** Webhooks sign the raw body: `X-Signature: sha256=<hex>`. */
export function webhookSignature(hmacKey: string, raw: string): string {
  return createHmac('sha256', hmacKey).update(raw, 'utf8').digest('hex');
}

function same(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export class RingService implements RingProvider {
  private settings: RingSettings = {
    clientId: '',
    clientSecret: '',
    hmacKey: '',
    liveVia: 'homeassistant',
    days: 7,
  };
  private readonly client: RingClient;
  private unclaimed: Unclaimed[] = [];
  private refreshing: Promise<string> | null = null;
  private devicesCache: { at: number; list: RingDevice[] } | null = null;
  private historyAt = new Map<string, number>();
  private seenRequests: string[] = [];
  private live = new Map<string, { deviceId: string; path: string; timer: NodeJS.Timeout }>();
  lastOkAt: string | null = null;
  lastError: string | null = null;

  constructor(
    private readonly ctx: ProviderContext,
    opts: { fetch?: typeof fetch } = {},
  ) {
    this.client = new RingClient({
      creds: () => ({ clientId: this.settings.clientId, clientSecret: this.settings.clientSecret }),
      hardwareId: () => this.hardwareId(),
      ...(opts.fetch ? { fetch: opts.fetch } : {}),
    });
  }

  configure(next: RingSettings) {
    const changedApp = next.clientId !== this.settings.clientId;
    this.settings = next;
    if (changedApp) {
      this.devicesCache = null;
      this.unclaimed = [];
    }
  }

  configured(): boolean {
    return Boolean(this.settings.clientId && this.settings.clientSecret && this.settings.hmacKey);
  }

  linked(): Linked | null {
    const t = kvGet<Linked>(this.ctx.db, TOKENS_KEY);
    return t && !t.revoked ? t : null;
  }

  /** One stable id per Mantel install, which Ring wants in `Hardware_Id`. */
  private hardwareId(): string {
    let id = kvGet<string>(this.ctx.db, HW_KEY);
    if (!id) {
      id = randomUUID();
      kvSet(this.ctx.db, HW_KEY, id);
    }
    return id;
  }

  private now() {
    return this.ctx.now().getTime();
  }

  /** A good access token, refreshed (once, however many callers wait) when it is nearly out. */
  private async token(): Promise<string> {
    if (!this.configured()) throw new HttpError('disabled', 'Ring is not set up');
    const t = kvGet<Linked>(this.ctx.db, TOKENS_KEY);
    if (!t) throw new HttpError('disabled', 'No Ring account is linked yet');
    if (t.revoked)
      throw new HttpError(
        'upstream_error',
        'Ring ended the link. Link Mantel again from the Ring app.',
      );
    if (t.expiresAt - REFRESH_EARLY_MS > Date.now()) return t.accessToken;
    this.refreshing ??= this.client
      .refresh(t.refreshToken)
      .then((next) => {
        kvSet(this.ctx.db, TOKENS_KEY, { ...t, ...next } satisfies Linked);
        return next.accessToken;
      })
      .catch((err: unknown) => {
        if (err instanceof RingApiError && (err.status === 400 || err.status === 401)) {
          kvSet(this.ctx.db, TOKENS_KEY, { ...t, revoked: true } satisfies Linked);
          this.lastError = 'Ring ended the link. Link Mantel again from the Ring app.';
          throw new HttpError('upstream_error', this.lastError);
        }
        throw err;
      })
      .finally(() => {
        this.refreshing = null;
      });
    return this.refreshing;
  }

  /** Run a call with a token; turn Ring's failures into an error a person can read. */
  private async run<T>(fn: (token: string) => Promise<T>): Promise<T> {
    const token = await this.token();
    try {
      const out = await fn(token);
      this.lastOkAt = new Date().toISOString();
      this.lastError = null;
      return out;
    } catch (err) {
      if (err instanceof HttpError) throw err;
      this.lastError = ringProblem(err);
      if (err instanceof RingApiError && err.status === 404)
        throw new HttpError('not_found', this.lastError);
      throw new HttpError('upstream_error', this.lastError);
    }
  }

  async devices(): Promise<RingDevice[]> {
    if (this.devicesCache && this.now() - this.devicesCache.at < DEVICES_TTL_MS)
      return this.devicesCache.list;
    const list = await this.run((t) => this.client.devices(t));
    this.devicesCache = { at: this.now(), list };
    return list;
  }

  async status(): Promise<RingStatusResponse> {
    const t = kvGet<Linked>(this.ctx.db, TOKENS_KEY);
    const base = {
      configured: this.configured(),
      account: maskEmail(t?.email),
      liveVia: this.settings.liveVia,
      days: this.settings.days,
    };
    if (!this.configured())
      return { ...base, linked: false, devices: [], problem: 'Ring is not set up in Settings.' };
    if (!t || t.revoked)
      return {
        ...base,
        linked: false,
        devices: [],
        problem: t?.revoked
          ? 'Ring ended the link. Link Mantel again from the Ring app (My Ring Apps).'
          : 'No Ring account is linked yet. In the Ring app open My Ring Apps and choose Mantel.',
      };
    try {
      // Checks (and refreshes) the sign-in even when the device list is cached.
      await this.run(() => this.token());
      return { ...base, linked: true, devices: await this.devices(), problem: null };
    } catch (err) {
      return {
        ...base,
        linked: true,
        devices: this.devicesCache?.list ?? [],
        problem: err instanceof Error ? err.message : String(err),
      };
    }
  }

  /* ---- the event log: webhooks as they come, plus Ring's history when the wall looks ---- */

  private stored(): RingEvent[] {
    return kvGet<RingEvent[]>(this.ctx.db, EVENTS_KEY) ?? [];
  }

  private remember(events: RingEvent[]): RingEvent[] {
    const byId = new Map(this.stored().map((e) => [e.id, e]));
    const added: RingEvent[] = [];
    for (const e of events)
      if (!byId.has(e.id)) {
        byId.set(e.id, e);
        added.push(e);
      }
    if (!added.length) return added;
    const oldest = this.now() - Math.max(this.settings.days, 1) * 86_400_000;
    const kept = [...byId.values()]
      .filter((e) => e.at >= oldest)
      .sort((a, b) => a.at - b.at)
      .slice(-MAX_EVENTS);
    kvSet(this.ctx.db, EVENTS_KEY, kept);
    return added;
  }

  async events(deviceId: string, from: number, to: number) {
    const last = this.historyAt.get(deviceId) ?? 0;
    if (this.now() - last > HISTORY_TTL_MS) {
      this.historyAt.set(deviceId, this.now());
      try {
        this.remember(await this.run((t) => this.client.history(t, deviceId)));
      } catch (err) {
        // The webhook log still answers; say why history is missing in the log only.
        log.warn('ring: event history failed', { deviceId, err: String(err) });
      }
    }
    return {
      events: this.stored().filter((e) => e.deviceId === deviceId && e.at >= from && e.at <= to),
    };
  }

  /* ---- footage ---- */

  async clip(deviceId: string, start: number, duration: number, signal: AbortSignal) {
    const res = await this.run((t) => this.client.clip(t, deviceId, start, duration, signal));
    if (!res.body) return null;
    const headers: Record<string, string> = {};
    for (const h of ['x-media-timestamp', 'x-media-length', 'content-length'] as const) {
      const v = res.headers.get(h);
      if (v) headers[h] = v;
    }
    return {
      contentType: res.headers.get('content-type') ?? 'video/mp4',
      body: res.body as ReadableStream<Uint8Array>,
      headers,
    } satisfies RingBytes;
  }

  async snapshot(deviceId: string, at?: number) {
    const res = await this.run((t) => this.client.snapshot(t, deviceId, at));
    return {
      contentType: res.headers.get('content-type') ?? 'image/jpeg',
      body: new Uint8Array(await res.arrayBuffer()),
    } satisfies RingBytes;
  }

  async liveOffer(deviceId: string, offer: string) {
    const device = (await this.devices()).find((d) => d.id === deviceId);
    const { answer, location } = await this.run((t) => this.client.whep(t, deviceId, offer));
    const session = randomUUID();
    const maxSeconds = device?.battery ? 30 : 60;
    // Ring ends it by itself; forget it a little after.
    const timer = setTimeout(() => this.live.delete(session), (maxSeconds + 30) * 1000);
    timer.unref();
    this.live.set(session, { deviceId, path: location, timer });
    return { session, answer, maxSeconds };
  }

  async liveClose(deviceId: string, session: string) {
    const s = this.live.get(session);
    if (!s || s.deviceId !== deviceId) return;
    clearTimeout(s.timer);
    this.live.delete(session);
    const token = await this.token().catch(() => null);
    if (token) await this.client.whepClose(token, s.path);
  }

  /* ---- account linking (one-way, started from the Ring app) ---- */

  async tokenExchange(code: string, clientId: string) {
    if (!this.configured()) throw new HttpError('disabled', 'Ring is not set up in Mantel');
    if (clientId !== this.settings.clientId) throw new HttpError('forbidden', 'Unknown client');
    const tokens = await this.client.exchange(code);
    const me = await this.client.me(tokens.accessToken);
    const at = Date.now();
    this.unclaimed = [
      ...this.unclaimed.filter((u) => at - u.at < NONCE_MS && u.accountId !== me.accountId),
      { ...tokens, ...me, at },
    ];
    log.info('ring: tokens received, waiting for the link page');
  }

  private match(nonce: string, time: string): Unclaimed | null {
    const t = Number(time);
    const now = Date.now();
    if (!Number.isFinite(t) || t > now + 30_000 || now - t > NONCE_MS) return null;
    if (!this.settings.hmacKey) return null;
    return (
      this.unclaimed.find((u) =>
        same(ringNonce(this.settings.hmacKey, time, u.accountId), nonce),
      ) ?? null
    );
  }

  linkPending(nonce: string, time: string) {
    return this.match(nonce, time) !== null;
  }

  async linkConfirm(nonce: string, time: string) {
    const u = this.match(nonce, time);
    if (!u)
      throw new HttpError('not_found', 'That link has expired. Start again from the Ring app.');
    try {
      await this.client.completeLink(u.accessToken, nonce);
    } catch (err) {
      this.lastError = ringProblem(err);
      throw new HttpError('upstream_error', this.lastError);
    }
    this.unclaimed = this.unclaimed.filter((x) => x !== u);
    const linked: Linked = {
      accessToken: u.accessToken,
      refreshToken: u.refreshToken,
      expiresAt: u.expiresAt,
      accountId: u.accountId,
      ...(u.email ? { email: u.email } : {}),
      linkedAt: new Date().toISOString(),
    };
    kvSet(this.ctx.db, TOKENS_KEY, linked);
    this.devicesCache = null;
    this.lastOkAt = linked.linkedAt;
    this.lastError = null;
    log.info('ring: account linked');
    this.ctx.emit({ type: 'plugin.changed', payload: { id: 'ring' } });
  }

  unlink() {
    const t = kvGet<Linked>(this.ctx.db, TOKENS_KEY);
    if (t) kvSet(this.ctx.db, TOKENS_KEY, { ...t, revoked: true } satisfies Linked);
  }

  /* ---- webhooks ---- */

  async webhook(raw: string, signature: string | undefined) {
    if (!this.settings.hmacKey || !signature) return false;
    const given = signature
      .replace(/^sha256=/i, '')
      .trim()
      .toLowerCase();
    if (!same(webhookSignature(this.settings.hmacKey, raw), given)) return false;
    let body: Record<string, unknown>;
    try {
      body = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return true; // Signed but not JSON: nothing to do, and no retries wanted.
    }
    const meta = (body.meta ?? {}) as Record<string, unknown>;
    const requestId = typeof meta.request_id === 'string' ? meta.request_id : null;
    if (requestId) {
      if (this.seenRequests.includes(requestId)) return true;
      this.seenRequests = [...this.seenRequests.slice(-199), requestId];
    }
    const data = (body.data ?? {}) as Record<string, unknown>;
    const type = String(data.type ?? '');
    if (type === 'app_integration_removed') {
      this.unlink();
      this.ctx.emit({ type: 'plugin.changed', payload: { id: 'ring' } });
      return true;
    }
    if (/device_(added|removed|online|offline)/.test(type)) {
      this.devicesCache = null;
      return true;
    }
    if (type !== 'motion_detected' && type !== 'button_press') return true;
    const event = toEvent(data);
    if (!event) return true;
    for (const e of this.remember([event]))
      this.ctx.emit({ type: 'ring.event', payload: { event: e } });
    return true;
  }
}
