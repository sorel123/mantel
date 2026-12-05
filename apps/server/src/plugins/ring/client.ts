/**
 * Ring's Partner API (developer.amazon.com/docs/ring), as one household's private app uses it.
 * Every call must come from a server (Ring blocks browsers with CORS) and carry `User-Agent`,
 * `Hardware_Id` and a Bearer token; a missing header gets a 406 from Ring's firewall.
 *
 * Ring's docs give exact shapes for the token, clip and WHEP calls. For the device list and
 * event history they only say "JSON:API", so those parsers read the usual JSON:API places and
 * fall back gently; `describe()` logs the first answer so the shapes can be tightened.
 */
import { RING_API, RING_OAUTH, type RingDevice, type RingEvent } from '@mantel/shared';
import { log } from '../../log.js';
import { VERSION } from '../../version.js';

export interface RingTokens {
  accessToken: string;
  refreshToken: string;
  /** Epoch ms. */
  expiresAt: number;
}

export interface RingCreds {
  clientId: string;
  clientSecret: string;
}

export class RingApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'RingApiError';
  }
}

/** Say what went wrong in words a person can act on. */
export function ringProblem(err: unknown): string {
  if (err instanceof RingApiError) {
    switch (err.status) {
      case 401:
        return 'Ring refused the sign-in. Link Mantel again from the Ring app (My Ring Apps).';
      case 403:
        return 'Ring said this app may not do that. Check the app’s scopes in the Ring developer console.';
      case 406:
        return 'Ring’s firewall turned the request away (406). Ring blocks some cloud and VPN addresses; Mantel’s server must call from your home connection.';
      case 429:
        return 'Ring asked Mantel to slow down. It tries again shortly.';
      case 503:
        return 'That camera is offline.';
      default:
        return `Ring answered ${err.status}: ${err.message}`;
    }
  }
  return err instanceof Error ? err.message : String(err);
}

const str = (v: unknown) => (typeof v === 'string' && v ? v : undefined);
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

/** "jay@example.com" becomes "j***@example.com". */
export function maskEmail(email: string | undefined): string | null {
  if (!email) return null;
  const [user, domain] = email.split('@');
  if (!domain || !user) return email;
  return `${user[0]}***@${domain}`;
}

/** A device from Ring's JSON:API list, with its `included` status if Ring sent one. */
export function toDevice(item: unknown, included: unknown[] = []): RingDevice | null {
  const d = obj(item);
  const id = str(d.id);
  if (!id) return null;
  const a = obj(d.attributes);
  const type = [str(d.type), str(a.type), str(a.kind), str(a.device_type), str(a.model)]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  const kind: RingDevice['kind'] = /doorbell|doorbot|lpd|ding/.test(type)
    ? 'doorbell'
    : /cam|stickup|flood|spot|video|indoor|outdoor/.test(type) || a.video !== undefined
      ? 'camera'
      : 'other';
  const power = `${str(a.power_source) ?? ''} ${str(a.power) ?? ''}`.toLowerCase();
  const battery =
    a.battery_powered === true || /battery|solar/.test(power) || num(a.battery_life) !== undefined;
  // Status may sit on the device, in a relationship, or in `included`.
  const statusItem = included
    .map(obj)
    .find(
      (x) =>
        /status/.test(str(x.type) ?? '') && (x.id === id || obj(x.attributes).device_id === id),
    );
  const s = obj(statusItem?.attributes ?? a.status ?? {});
  const onlineRaw = s.online ?? s.connected ?? s.status ?? a.online;
  const online =
    typeof onlineRaw === 'boolean'
      ? onlineRaw
      : typeof onlineRaw === 'string'
        ? /^(online|connected|true)$/i.test(onlineRaw)
        : null;
  return {
    id,
    name: str(a.name) ?? str(a.description) ?? str(a.label) ?? id,
    kind,
    battery,
    online,
  };
}

/** Epoch ms from a number (ms or s) or an ISO string. */
export function toMs(v: unknown): number | undefined {
  const n = num(v);
  if (n !== undefined) return n < 1e12 ? n * 1000 : n;
  const s = str(v);
  if (s) {
    const t = Date.parse(s);
    return Number.isNaN(t) ? undefined : t;
  }
  return undefined;
}

/**
 * One event, from a webhook's `data` or an Event History item. Ring's webhook (v1.1) puts the
 * type in `data.type` ("motion_detected", "button_press"), the device in `attributes.source` and
 * the time in `attributes.timestamp`; motion has `attributes.sub_type` ("human").
 */
export function toEvent(item: unknown, deviceHint?: string): RingEvent | null {
  const d = obj(item);
  const a = obj(d.attributes);
  const type =
    `${str(d.type) ?? ''} ${str(a.type) ?? ''} ${str(a.event_type) ?? ''} ${str(a.kind) ?? ''}`.toLowerCase();
  const kind: RingEvent['kind'] = /button|ding|ring|press/.test(type)
    ? 'ring'
    : /motion/.test(type)
      ? 'motion'
      : 'other';
  const at = toMs(a.timestamp ?? a.time ?? a.created_at ?? a.start_time ?? d.timestamp);
  const deviceId =
    str(a.source) ?? str(a.device_id) ?? str(obj(obj(d.relationships).device).id) ?? deviceHint;
  if (at === undefined || !deviceId) return null;
  return {
    id: str(d.id) ?? `${deviceId}_${kind}_${at}`,
    deviceId,
    kind,
    subType: str(a.sub_type) ?? str(a.subType) ?? str(a.cv_type) ?? null,
    at,
  };
}

export interface RingClientOptions {
  creds: () => RingCreds;
  hardwareId: () => string;
  fetch?: typeof fetch;
}

export class RingClient {
  private readonly f: typeof fetch;
  private described = new Set<string>();

  constructor(private readonly opts: RingClientOptions) {
    this.f = opts.fetch ?? fetch;
  }

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    return {
      'User-Agent': `Mantel/${VERSION}`,
      Hardware_Id: this.opts.hardwareId(),
      ...extra,
    };
  }

  /** Log the first answer of each kind (keys only) so unknown shapes can be fixed from a log. */
  private describe(what: string, body: unknown) {
    if (this.described.has(what)) return;
    this.described.add(what);
    const keys = (v: unknown, depth = 0): unknown => {
      if (Array.isArray(v)) return v.length ? [keys(v[0], depth + 1)] : [];
      if (v && typeof v === 'object' && depth < 4)
        return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, keys(x, depth + 1)]));
      return typeof v;
    };
    log.info(`ring: first ${what} answer`, { shape: JSON.stringify(keys(body)) });
  }

  private async token(form: Record<string, string>): Promise<RingTokens> {
    const { clientId, clientSecret } = this.opts.creds();
    const res = await this.f(RING_OAUTH, {
      method: 'POST',
      headers: this.headers({ 'Content-Type': 'application/x-www-form-urlencoded' }),
      body: new URLSearchParams({ ...form, client_id: clientId, client_secret: clientSecret }),
    });
    const text = await res.text();
    if (!res.ok) throw new RingApiError(res.status, text.slice(0, 200) || res.statusText);
    const b = obj(JSON.parse(text));
    const accessToken = str(b.access_token);
    const refreshToken = str(b.refresh_token);
    if (!accessToken || !refreshToken) throw new RingApiError(502, 'Ring sent no tokens');
    return {
      accessToken,
      refreshToken,
      expiresAt: Date.now() + (num(b.expires_in) ?? 14_400) * 1000,
    };
  }

  /** One-way account linking: Ring POSTed `code`; it is good for 60 seconds. */
  exchange(code: string): Promise<RingTokens> {
    return this.token({ grant_type: 'authorization_code', code });
  }

  /** Each refresh returns a new refresh token and ends the old one: save it straight away. */
  refresh(refreshToken: string): Promise<RingTokens> {
    return this.token({ grant_type: 'refresh_token', refresh_token: refreshToken });
  }

  async call(
    token: string,
    path: string,
    init: {
      method?: string;
      body?: string;
      type?: string;
      accept?: string;
      signal?: AbortSignal;
    } = {},
  ): Promise<Response> {
    const res = await this.f(`${RING_API}${path}`, {
      method: init.method ?? 'GET',
      headers: this.headers({
        Authorization: `Bearer ${token}`,
        ...(init.type ? { 'Content-Type': init.type } : {}),
        ...(init.accept ? { Accept: init.accept } : {}),
      }),
      ...(init.body !== undefined ? { body: init.body } : {}),
      redirect: 'follow',
      ...(init.signal ? { signal: init.signal } : {}),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      let detail = text.slice(0, 200);
      try {
        const errs = obj(JSON.parse(text)).errors;
        if (Array.isArray(errs))
          detail = str(obj(errs[0]).detail) ?? str(obj(errs[0]).title) ?? detail;
      } catch {
        // Not JSON; keep the text.
      }
      throw new RingApiError(res.status, detail || res.statusText);
    }
    return res;
  }

  async json(token: string, path: string, init: Parameters<RingClient['call']>[2] = {}) {
    const res = await this.call(token, path, {
      accept: 'application/vnd.api+json, application/json',
      ...init,
    });
    const text = await res.text();
    return text ? (JSON.parse(text) as unknown) : null;
  }

  async me(token: string): Promise<{ accountId: string; email: string | undefined }> {
    const body = obj(await this.json(token, '/v1/users/me'));
    this.describe('users/me', body);
    const data = obj(body.data ?? body);
    const a = obj(data.attributes);
    const accountId = str(data.id) ?? str(a.account_id) ?? str(a.id);
    if (!accountId) throw new RingApiError(502, 'Ring did not say which account this is');
    return { accountId, email: str(a.email) ?? str(a.email_address) };
  }

  async devices(token: string): Promise<RingDevice[]> {
    const body = obj(await this.json(token, '/v1/devices?include=status,capabilities'));
    this.describe('devices', body);
    const data = Array.isArray(body.data) ? body.data : [];
    const included = Array.isArray(body.included) ? body.included : [];
    return data.map((d) => toDevice(d, included)).filter((d): d is RingDevice => d !== null);
  }

  async history(token: string, deviceId: string): Promise<RingEvent[]> {
    const body = obj(
      await this.json(token, `/v1/history/devices/${encodeURIComponent(deviceId)}/events`),
    );
    this.describe('history', body);
    const data = Array.isArray(body.data)
      ? body.data
      : Array.isArray(body.events)
        ? body.events
        : [];
    return data.map((e) => toEvent(e, deviceId)).filter((e): e is RingEvent => e !== null);
  }

  /** Ring's account-linking handshake, after the nonce matched: verify, then complete. */
  async completeLink(token: string, nonce: string): Promise<void> {
    await this.call(token, '/v1/accounts/me/app-integrations', {
      method: 'POST',
      type: 'application/json',
      body: JSON.stringify({ account_identifier: 'mantel-household', nonce }),
    });
    await this.call(token, '/v1/accounts/me/app-integrations', {
      method: 'PATCH',
      type: 'application/json',
      body: JSON.stringify({ status: 'completed' }),
    });
  }

  /** MP4 of what the camera recorded from `start` (epoch ms) for `duration` ms. */
  clip(token: string, deviceId: string, start: number, duration: number, signal?: AbortSignal) {
    return this.call(token, `/v1/devices/${encodeURIComponent(deviceId)}/media/video/download`, {
      method: 'POST',
      type: 'application/json',
      body: JSON.stringify({
        timestamp: Math.round(start),
        duration: Math.round(duration),
        video_options: { codec: 'avc' },
        audio_options: { audio_enabled: true },
      }),
      ...(signal ? { signal } : {}),
    });
  }

  snapshot(token: string, deviceId: string, at?: number) {
    return this.call(token, `/v1/devices/${encodeURIComponent(deviceId)}/media/image/download`, {
      method: 'POST',
      type: 'application/json',
      body: JSON.stringify(at ? { timestamp: Math.round(at) } : {}),
    });
  }

  /** WHEP: the offer in, the answer and the session's URL out. */
  async whep(token: string, deviceId: string, offer: string) {
    const res = await this.call(
      token,
      `/v1/devices/${encodeURIComponent(deviceId)}/media/streaming/whep/sessions`,
      { method: 'POST', type: 'application/sdp', body: offer, accept: 'application/sdp' },
    );
    const answer = await res.text();
    const location = res.headers.get('location');
    if (!location) throw new RingApiError(502, 'Ring sent no session address');
    return { answer, location: new URL(location, RING_API).pathname };
  }

  async whepClose(token: string, path: string) {
    await this.call(token, path, { method: 'DELETE' }).catch(() => undefined);
  }
}
