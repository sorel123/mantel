/**
 * Mock Ring developer API: three linked cameras, a believable week of motion and rings, and
 * drawn snapshots for any moment. Clips answer "no footage" (there is no video to hand out),
 * so the timeline shows its stills; Ring live video fails at once, like Home Assistant's mock.
 */
import { MOCK_WEBRTC_ANSWER } from '@mantel/shared';
import { ringDevices, ringEvents, ringStatus } from '@mantel/shared/fixtures';
import { HttpError } from '../../errors.js';
import { integrationValues, type ProviderContext, type RingProvider } from '../types.js';
import { cameraSvg } from './cameras.js';

export function mockRing(ctx: ProviderContext): RingProvider {
  const device = (id: string) => {
    const d = ringDevices.find((x) => x.id === id);
    if (!d) throw new HttpError('not_found', `Ring device ${id} not found`);
    return d;
  };
  return {
    async status() {
      const { config, enabled } = integrationValues(ctx, 'ring');
      const s = ringStatus();
      const days = Number(config.days);
      return {
        ...s,
        linked: enabled,
        devices: enabled ? s.devices : [],
        liveVia: config.liveVia === 'ring' ? 'ring' : 'homeassistant',
        days: Number.isFinite(days) && days > 0 ? Math.min(60, days) : s.days,
      };
    },
    async events(deviceId, from, to) {
      device(deviceId);
      return { events: ringEvents(deviceId, from, Math.min(to, ctx.now().getTime())) };
    },
    async clip(deviceId) {
      device(deviceId);
      return null;
    },
    async snapshot(deviceId, at) {
      const d = device(deviceId);
      const entity = d.id.replace(/^ring-/, 'camera.').replace(/-/g, '_');
      return {
        contentType: 'image/svg+xml',
        body: cameraSvg(entity, d.name, at ? new Date(at) : ctx.now(), false),
      };
    },
    async liveOffer(deviceId) {
      const d = device(deviceId);
      return {
        session: `ring-mock-${Date.now()}`,
        answer: MOCK_WEBRTC_ANSWER,
        maxSeconds: d.battery ? 30 : 60,
      };
    },
    async liveClose() {},
    async tokenExchange() {},
    linkPending: () => false,
    async linkConfirm() {
      throw new HttpError('not_found', 'Mock mode has no Ring link to finish.');
    },
    async webhook() {
      return false;
    },
  };
}
