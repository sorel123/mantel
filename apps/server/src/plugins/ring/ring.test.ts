import { createHmac } from 'node:crypto';
import { RING_API, RING_OAUTH } from '@mantel/shared';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../config.js';
import { openDb } from '../../db/index.js';
import type { ProviderContext } from '../../providers/types.js';
import { maskEmail, toDevice, toEvent } from './client.js';
import { ringPlugin, ringUrls, settingsFrom } from './index.js';
import { RingService, ringNonce, webhookSignature } from './service.js';

const HMAC = 'hmac-secret';
/** Recent, so the event log (kept for `days`) does not prune it. */
const T = Date.now() - 3_600_000;

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string;
}

/** Ring's API as the docs describe it, recording every call. */
function fakeRing() {
  const calls: Call[] = [];
  let refreshes = 0;
  const f = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = String(input);
    const headers = Object.fromEntries(new Headers(init.headers).entries());
    const body =
      init.body instanceof URLSearchParams ? init.body.toString() : String(init.body ?? '');
    const method = init.method ?? 'GET';
    calls.push({ url, method, headers, body });
    const json = (v: unknown, status = 200) =>
      new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json' } });
    if (url === RING_OAUTH) {
      const form = new URLSearchParams(body);
      if (form.get('grant_type') === 'refresh_token') {
        if (form.get('refresh_token') === 'dead') return json({ error: 'invalid_grant' }, 400);
        refreshes++;
        return json({
          access_token: `access-${refreshes + 1}`,
          refresh_token: `refresh-${refreshes + 1}`,
          expires_in: 14400,
        });
      }
      return json({ access_token: 'access-1', refresh_token: 'refresh-1', expires_in: 14400 });
    }
    const path = url.replace(RING_API, '');
    if (path === '/v1/users/me')
      return json({
        data: {
          id: 'ava1.ring.account.42',
          type: 'users',
          attributes: { email: 'jay@example.com' },
        },
      });
    if (path.startsWith('/v1/devices?'))
      return json({
        data: [
          {
            id: 'dev-door',
            type: 'devices',
            attributes: { name: 'Front Door', type: 'doorbell', power_source: 'wired' },
          },
          {
            id: 'dev-yard',
            type: 'devices',
            attributes: { name: 'Backyard', type: 'stickup_cam', power_source: 'battery' },
          },
        ],
        included: [{ id: 'dev-door', type: 'device_status', attributes: { online: true } }],
      });
    if (path.startsWith('/v1/history/devices/dev-door/events'))
      return json({
        data: [
          {
            id: 'h1',
            type: 'motion_detected',
            attributes: { source: 'dev-door', timestamp: T, sub_type: 'human' },
          },
        ],
      });
    if (path === '/v1/accounts/me/app-integrations') return json({ data: {} }, 200);
    if (path === '/v1/devices/dev-door/media/video/download')
      return new Response(new Uint8Array([0, 0, 0, 24]), {
        status: 206,
        headers: {
          'content-type': 'video/mp4',
          'x-media-timestamp': '1700000005000',
          'x-media-length': '3000',
        },
      });
    if (path === '/v1/devices/dev-door/media/streaming/whep/sessions')
      return new Response('v=0\r\ns=ring-answer\r\n', {
        status: 201,
        headers: {
          'content-type': 'application/sdp',
          location: `${RING_API}/v1/devices/dev-door/media/streaming/whep/sessions/s-9`,
        },
      });
    if (path.endsWith('/whep/sessions/s-9') && method === 'DELETE')
      return new Response(null, { status: 204 });
    return json({ errors: [{ status: '404', title: 'Not Found' }] }, 404);
  }) as typeof fetch;
  return { fetch: f, calls };
}

function setup() {
  const db = openDb(':memory:');
  const emitted: unknown[] = [];
  const ctx = {
    config: loadConfig({ DATA_DIR: ':memory:', PUBLIC_URL: 'https://mantel.example.com' }),
    db,
    emit: (e: unknown) => emitted.push(e),
    now: () => new Date(),
    markSynced: () => {},
    settings: () => ({}) as never,
  } as unknown as ProviderContext;
  const ring = fakeRing();
  const service = new RingService(ctx, { fetch: ring.fetch });
  service.configure({
    clientId: 'cid',
    clientSecret: 'secret',
    hmacKey: HMAC,
    liveVia: 'ring',
    days: 7,
  });
  return { ctx, service, ring, emitted };
}

async function link(s: ReturnType<typeof setup>) {
  await s.service.tokenExchange('code-1', 'cid');
  const time = String(Date.now());
  const nonce = ringNonce(HMAC, time, 'ava1.ring.account.42');
  expect(s.service.linkPending(nonce, time)).toBe(true);
  await s.service.linkConfirm(nonce, time);
  return { nonce, time };
}

describe('Ring developer API', () => {
  it('reads devices and events in the shapes it is likely to get', () => {
    expect(toDevice({ id: 'a', attributes: { name: 'Door', type: 'doorbell_v3' } })).toEqual({
      id: 'a',
      name: 'Door',
      kind: 'doorbell',
      battery: false,
      online: null,
    });
    expect(
      toEvent({ type: 'button_press', attributes: { source: 'a', timestamp: 1_700_000_000 } }),
    ).toMatchObject({
      deviceId: 'a',
      kind: 'ring',
      at: 1_700_000_000_000,
    });
    expect(toEvent({ type: 'motion_detected', attributes: {} })).toBeNull();
    expect(maskEmail('jay@example.com')).toBe('j***@example.com');
  });

  it('gives the four addresses for Ring’s console from PUBLIC_URL', () => {
    expect(ringUrls('https://m.example.com/')).toEqual({
      accountLinkUrl: 'https://m.example.com/api/ring/link',
      tokenExchangeUrl: 'https://m.example.com/api/ring/token-exchange',
      webhookUrl: 'https://m.example.com/api/ring/webhook',
      homepageUrl: 'https://m.example.com/settings#integrations',
    });
    expect(settingsFrom({ days: 400, liveVia: 'nope' }, {})).toMatchObject({
      days: 60,
      liveVia: 'homeassistant',
    });
  });

  it('links an account: code exchange, nonce match, then verify and complete with Ring', async () => {
    const s = setup();
    expect((await s.service.status()).linked).toBe(false);
    const { nonce } = await link(s);
    const exchange = s.ring.calls.find((c) => c.url === RING_OAUTH)!;
    expect(new URLSearchParams(exchange.body).get('grant_type')).toBe('authorization_code');
    expect(exchange.headers['hardware_id']).toMatch(/^[0-9a-f-]{36}$/);
    expect(exchange.headers['user-agent']).toMatch(/^Mantel\//);
    const integ = s.ring.calls.filter((c) => c.url.endsWith('/v1/accounts/me/app-integrations'));
    expect(integ.map((c) => c.method)).toEqual(['POST', 'PATCH']);
    expect(JSON.parse(integ[0]!.body)).toMatchObject({ nonce });
    expect(JSON.parse(integ[1]!.body)).toEqual({ status: 'completed' });
    const status = await s.service.status();
    expect(status).toMatchObject({ linked: true, account: 'j***@example.com', liveVia: 'ring' });
    expect(status.devices.map((d) => [d.name, d.kind, d.battery, d.online])).toEqual([
      ['Front Door', 'doorbell', false, true],
      ['Backyard', 'camera', true, null],
    ]);
  });

  it('refuses a stale or forged nonce and a wrong client id', async () => {
    const s = setup();
    await s.service.tokenExchange('code-1', 'cid');
    const old = String(Date.now() - 700_000);
    expect(s.service.linkPending(ringNonce(HMAC, old, 'ava1.ring.account.42'), old)).toBe(false);
    const now = String(Date.now());
    expect(s.service.linkPending(ringNonce('other-key', now, 'ava1.ring.account.42'), now)).toBe(
      false,
    );
    await expect(s.service.tokenExchange('code-2', 'someone-else')).rejects.toMatchObject({
      code: 'forbidden',
    });
  });

  it('refreshes the access token when it is nearly out, saving the new refresh token', async () => {
    const s = setup();
    await link(s);
    const { kvGet, kvSet } = await import('../../db/index.js');
    const t = kvGet<Record<string, unknown>>(s.ctx.db, 'ring.tokens')!;
    kvSet(s.ctx.db, 'ring.tokens', { ...t, expiresAt: Date.now() + 1000 });
    await s.service.status();
    expect(kvGet<Record<string, unknown>>(s.ctx.db, 'ring.tokens')).toMatchObject({
      accessToken: 'access-2',
      refreshToken: 'refresh-2',
    });
    // A refused refresh ends the link and says how to fix it.
    kvSet(s.ctx.db, 'ring.tokens', { ...t, refreshToken: 'dead', expiresAt: 0 });
    const status = await s.service.status();
    expect(status.linked).toBe(true);
    expect(status.problem).toMatch(/Link Mantel again/);
    expect((await s.service.status()).linked).toBe(false);
  });

  it('accepts only signed webhooks, logs motion and rings, and pushes them to displays', async () => {
    const s = setup();
    await link(s);
    const raw = JSON.stringify({
      meta: { version: '1.1', request_id: 'r-1' },
      data: {
        id: `dev-door_button_press_${T}`,
        type: 'button_press',
        attributes: { source: 'dev-door', source_type: 'devices', timestamp: T },
      },
    });
    expect(await s.service.webhook(raw, 'sha256=00')).toBe(false);
    expect(await s.service.webhook(raw, `sha256=${webhookSignature(HMAC, raw)}`)).toBe(true);
    // The same delivery again (Ring retries) is not pushed twice.
    expect(await s.service.webhook(raw, `sha256=${webhookSignature(HMAC, raw)}`)).toBe(true);
    expect(s.emitted.filter((e) => (e as { type: string }).type === 'ring.event')).toHaveLength(1);
    expect(createHmac('sha256', HMAC).update(raw).digest('hex')).toBe(webhookSignature(HMAC, raw));
  });

  it('merges Ring’s history with the webhook log for the timeline', async () => {
    const s = setup();
    await link(s);
    const { events } = await s.service.events('dev-door', T - 60_000, T + 60_000);
    expect(events).toEqual([
      { id: 'h1', deviceId: 'dev-door', kind: 'motion', subType: 'human', at: T },
    ]);
  });

  it('streams a clip through with Ring’s timing headers, and relays WHEP live video', async () => {
    const s = setup();
    await link(s);
    const clip = await s.service.clip(
      'dev-door',
      1_700_000_000_000,
      10_000,
      new AbortController().signal,
    );
    expect(clip?.headers).toMatchObject({
      'x-media-timestamp': '1700000005000',
      'x-media-length': '3000',
    });
    const req = s.ring.calls.find((c) => c.url.endsWith('/media/video/download'))!;
    expect(JSON.parse(req.body)).toMatchObject({ timestamp: 1_700_000_000_000, duration: 10_000 });

    const live = await s.service.liveOffer('dev-door', 'v=0\r\ns=offer\r\n');
    expect(live).toMatchObject({ answer: 'v=0\r\ns=ring-answer\r\n', maxSeconds: 60 });
    const offer = s.ring.calls.find((c) => c.url.endsWith('/whep/sessions'))!;
    expect(offer.headers['content-type']).toBe('application/sdp');
    await s.service.liveClose('dev-door', live.session);
    expect(s.ring.calls.at(-1)).toMatchObject({ method: 'DELETE' });
  });

  it('reports set-up steps in its status and test', async () => {
    const s = setup();
    const plugin = ringPlugin(s.ctx);
    plugin.apply({}, {});
    expect(plugin.status().state).toBe('not_set_up');
    expect((await plugin.test({ clientId: 'cid' }, {})).ok).toBe(false);
    expect(plugin.computed?.()).toMatchObject({
      webhookUrl: 'https://mantel.example.com/api/ring/webhook',
    });
  });
});

describe('Ring’s own calls into Mantel (linking page and webhook)', () => {
  it('takes the code, asks for the admin PIN, completes the link and takes signed events', async () => {
    const { createApp } = await import('../../app.js');
    const ring = fakeRing();
    const created = createApp(
      loadConfig({ DATA_DIR: ':memory:', PUBLIC_URL: 'https://mantel.example.com' }),
      {
        env: { RING_CLIENT_ID: 'cid', RING_CLIENT_SECRET: 'secret', RING_HMAC_KEY: HMAC },
        fetch: ring.fetch,
      },
    );
    await created.ready;
    created.deps.auth.setPin('2468');
    const app = created.app;
    const form = (v: Record<string, string>) => ({
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(v).toString(),
    });

    expect(
      (await app.request('/api/ring/token-exchange', form({ code: 'c', client_id: 'cid' }))).status,
    ).toBe(200);
    const time = String(Date.now());
    const nonce = ringNonce(HMAC, time, 'ava1.ring.account.42');
    const page = await app.request(`/api/ring/link?nonce=${nonce}&time=${time}`);
    expect(page.status).toBe(200);
    expect(await page.text()).toContain('admin PIN');
    expect((await app.request('/api/ring/link?nonce=x&time=1')).status).toBe(400);

    expect((await app.request('/api/ring/link', form({ nonce, time, pin: '0000' }))).status).toBe(
      403,
    );
    const done = await app.request('/api/ring/link', form({ nonce, time, pin: '2468' }));
    expect(done.status).toBe(200);
    expect(await done.text()).toContain('Ring is linked');

    const raw = JSON.stringify({
      data: { type: 'motion_detected', attributes: { source: 'dev-door', timestamp: T } },
    });
    const hook = (sig: string) =>
      app.request('/api/ring/webhook', {
        method: 'POST',
        headers: { 'x-signature': sig },
        body: raw,
      });
    expect((await hook('sha256=bad')).status).toBe(401);
    expect((await hook(`sha256=${webhookSignature(HMAC, raw)}`)).status).toBe(200);
    created.close();
  });
});
