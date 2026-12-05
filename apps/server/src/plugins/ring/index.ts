/** The `ring` plugin: Ring's developer API through a household's own private app. */
import { RING_PUBLIC_PATHS, type IntegrationConfig, type TestResult } from '@mantel/shared';
import type { ProviderContext } from '../../providers/types.js';
import type { Plugin, PluginStatusFields } from '../types.js';
import { ringProblem } from './client.js';
import { manifest } from './manifest.js';
import { RingService, type RingSettings } from './service.js';

export function settingsFrom(
  config: IntegrationConfig,
  secrets: Record<string, string>,
): RingSettings {
  const days = typeof config.days === 'number' ? config.days : Number(config.days);
  return {
    clientId: typeof config.clientId === 'string' ? config.clientId.trim() : '',
    clientSecret: secrets.clientSecret?.trim() ?? '',
    hmacKey: secrets.hmacKey?.trim() ?? '',
    liveVia: config.liveVia === 'ring' ? 'ring' : 'homeassistant',
    days: Number.isFinite(days) ? Math.min(60, Math.max(1, Math.round(days))) : 7,
  };
}

/** The four addresses to paste into Ring's console, from PUBLIC_URL. */
export function ringUrls(publicUrl: string): IntegrationConfig {
  const base = publicUrl.replace(/\/+$/, '');
  return {
    accountLinkUrl: `${base}${RING_PUBLIC_PATHS.link}`,
    tokenExchangeUrl: `${base}${RING_PUBLIC_PATHS.token}`,
    webhookUrl: `${base}${RING_PUBLIC_PATHS.webhook}`,
    homepageUrl: `${base}${RING_PUBLIC_PATHS.home}`,
  };
}

export function ringPlugin(
  ctx: ProviderContext,
  opts: { fetch?: typeof fetch } = {},
): Plugin & {
  service: RingService;
} {
  const service = new RingService(ctx, opts);
  const publicUrl = () => ctx.config.PUBLIC_URL;
  return {
    manifest,
    service,
    start() {},
    stop() {},
    apply(config, secrets) {
      service.configure(settingsFrom(config, secrets));
    },
    computed() {
      return ringUrls(publicUrl());
    },
    async test(config, secrets): Promise<TestResult> {
      const s = settingsFrom(config, secrets);
      if (!s.clientId || !s.clientSecret || !s.hmacKey)
        return {
          ok: false,
          message: 'Paste the Client ID, Client secret and HMAC signature key first.',
        };
      if (!publicUrl().startsWith('https://'))
        return {
          ok: false,
          message:
            'Ring needs Mantel at an https:// address it can reach. Set PUBLIC_URL to that address (for example your Cloudflare Tunnel) and restart Mantel.',
        };
      if (!service.linked())
        return {
          ok: true,
          message:
            'Saved. Now open the Ring app, My Ring Apps, choose Mantel and pick your cameras.',
        };
      try {
        const list = await service.devices();
        return {
          ok: true,
          message: `Linked: ${list.length} Ring device${list.length === 1 ? '' : 's'} (${list
            .map((d) => d.name)
            .slice(0, 6)
            .join(', ')}).`,
        };
      } catch (err) {
        return { ok: false, message: ringProblem(err) };
      }
    },
    status(): PluginStatusFields {
      if (!service.configured())
        return {
          state: 'not_set_up',
          summary: 'Needs a private app from Ring’s developer console',
          lastOkAt: null,
          lastError: null,
        };
      const linked = service.linked();
      if (!linked)
        return {
          state: 'not_set_up',
          summary: 'Saved. Link it from the Ring app (My Ring Apps)',
          lastOkAt: service.lastOkAt,
          lastError: service.lastError,
        };
      return {
        state: service.lastError ? 'error' : 'connected',
        summary: `Linked${linked.email ? ` to ${linked.email.replace(/^(.).*@/, '$1***@')}` : ''}`,
        lastOkAt: service.lastOkAt,
        lastError: service.lastError,
      };
    },
  };
}
