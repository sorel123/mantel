/**
 * The three addresses Ring itself calls (outside the contract, no device key):
 *
 * - `POST /api/ring/token-exchange`: Ring's server posts the authorization code (form data)
 *   right after you approve Mantel in the Ring app. Mantel trades it for tokens within the
 *   60 seconds Ring allows and holds them, unclaimed.
 * - `GET /api/ring/link?nonce&time`: then Ring sends your browser here. The nonce proves which
 *   Ring account it is; Mantel asks for its admin PIN (the "sign in to the partner" step), and
 *   `POST` of the same address claims the tokens and tells Ring the link is complete.
 * - `POST /api/ring/webhook`: motion and doorbell events, signed with the HMAC key.
 */
import type { Hono } from 'hono';
import type { DeviceAuth } from '../../auth.js';
import { HttpError } from '../../errors.js';
import { log } from '../../log.js';
import type { RingProvider } from '../../providers/types.js';

const esc = (s: string) => s.replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`);

function page(title: string, body: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<style>
body{font:17px/1.45 -apple-system,system-ui,sans-serif;margin:0;background:#f4f1ec;color:#1d1b18;display:grid;place-items:center;min-height:100vh}
main{background:#fff;border-radius:20px;padding:28px;max-width:380px;width:calc(100% - 48px);box-shadow:0 10px 40px rgba(0,0,0,.08)}
h1{font-size:22px;margin:0 0 8px}p{margin:0 0 16px;color:#5b564f}
input{width:100%;box-sizing:border-box;font-size:22px;letter-spacing:.3em;text-align:center;padding:12px;border:1px solid #d8d2c8;border-radius:12px;margin-bottom:14px}
button{width:100%;font:600 17px system-ui;padding:14px;border:0;border-radius:12px;background:#1f5c4a;color:#fff}
.err{color:#a33a2a}
</style></head><body><main>${body}</main></body></html>`;
}

function pinForm(nonce: string, time: string, error?: string): string {
  return page(
    'Link Ring to Mantel',
    `<h1>Link Ring to Mantel</h1>
<p>Enter Mantel’s admin PIN to let this Mantel see your Ring cameras.</p>
${error ? `<p class="err">${esc(error)}</p>` : ''}
<form method="post">
<input type="hidden" name="nonce" value="${esc(nonce)}">
<input type="hidden" name="time" value="${esc(time)}">
<input name="pin" type="password" inputmode="numeric" autocomplete="off" autofocus aria-label="Admin PIN">
<button type="submit">Link</button>
</form>`,
  );
}

const expired = page(
  'Link expired',
  '<h1>That link has expired</h1><p>Start again from the Ring app: My Ring Apps, Mantel. If it keeps happening, check that Mantel is set up in Settings with the same Client ID.</p>',
);

export function mountRingPublic(api: Hono, auth: DeviceAuth, ring: () => RingProvider) {
  api.post('/ring/token-exchange', async (c) => {
    const form = await c.req.parseBody().catch(() => ({}) as Record<string, unknown>);
    const code = typeof form.code === 'string' ? form.code : '';
    const clientId = typeof form.client_id === 'string' ? form.client_id : '';
    if (!code) return c.text('missing code', 400);
    try {
      await ring().tokenExchange(code, clientId);
      return c.text('ok');
    } catch (err) {
      log.warn('ring: token exchange failed', { err: String(err) });
      return c.text('token exchange failed', err instanceof HttpError ? (err.status as 400) : 502);
    }
  });

  api.get('/ring/link', (c) => {
    const nonce = c.req.query('nonce') ?? '';
    const time = c.req.query('time') ?? '';
    if (!ring().linkPending(nonce, time)) return c.html(expired, 400);
    return c.html(pinForm(nonce, time));
  });

  api.post('/ring/link', async (c) => {
    const form = await c.req.parseBody().catch(() => ({}) as Record<string, unknown>);
    const nonce = typeof form.nonce === 'string' ? form.nonce : '';
    const time = typeof form.time === 'string' ? form.time : '';
    const pin = typeof form.pin === 'string' ? form.pin : '';
    if (!ring().linkPending(nonce, time)) return c.html(expired, 400);
    if (!pin || !auth.verifyPin(pin))
      return c.html(pinForm(nonce, time, 'That PIN is wrong.'), 403);
    try {
      await ring().linkConfirm(nonce, time);
    } catch (err) {
      return c.html(
        page(
          'Could not link',
          `<h1>Ring did not finish the link</h1><p>${esc(err instanceof Error ? err.message : String(err))}</p>`,
        ),
        502,
      );
    }
    return c.html(
      page(
        'Ring linked',
        '<h1>Ring is linked</h1><p>Your cameras now appear on the wall. You can close this page.</p>',
      ),
    );
  });

  api.post('/ring/webhook', async (c) => {
    const raw = await c.req.text();
    const ok = await ring().webhook(raw, c.req.header('x-signature'));
    // 401 tells Ring not to retry a request we can never accept.
    return ok ? c.json({ ok: true }) : c.json({ error: 'bad signature' }, 401);
  });
}
