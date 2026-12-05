import { MOCK_WEBRTC_ANSWER, type HomeEntity, type MediaPlayer } from '@mantel/shared';
import { homeConfig, homeDiscovery, homeState, mediaPlayers } from '@mantel/shared/fixtures';
import { HttpError, notFound } from '../../errors.js';
import { homeConfigToYaml } from '../real/home-config.js';
import type { HaRegistry } from '../real/home-client.js';
import { HomeConfigStore } from '../real/home-store.js';
import { connectionStatus, disabledError, resolveView, type HomeConnection } from '../real/home.js';
import {
  integrationValues,
  type HomeProvider,
  type HomeSetup,
  type ProviderContext,
} from '../types.js';
import { artworkSvg, cameraSvg } from './cameras.js';

/** HA's hs (hue 0-360, saturation 0-100) to rgb, for the mock's colour lights. */
function hsToRgb(h: number, s: number): [number, number, number] {
  const f = (n: number) => {
    const k = (n + h / 60) % 6;
    const v = 1 - (s / 100) * Math.max(0, Math.min(k, 4 - k, 1));
    return Math.round(v * 255);
  };
  return [f(5), f(3), f(1)];
}

/** The mockup's scene presets: [on, brightness %] for each light, in fixture order. */
const scenePresets: Record<string, Record<string, [boolean, number]>> = {
  'scene.morning': {
    living_room_ceiling: [true, 70],
    living_room_lamp: [true, 40],
    kitchen_counter: [true, 100],
    kitchen_island: [false, 60],
    bedroom_bedside: [false, 30],
    bedroom_closet: [false, 80],
    ava_lamp: [true, 55],
    leo_lamp: [false, 50],
  },
  'scene.focus': {
    living_room_ceiling: [true, 90],
    living_room_lamp: [false, 40],
    kitchen_counter: [true, 80],
    kitchen_island: [false, 60],
    bedroom_bedside: [false, 30],
    bedroom_closet: [false, 80],
    ava_lamp: [false, 55],
    leo_lamp: [false, 50],
  },
  'scene.movie': {
    living_room_ceiling: [false, 70],
    living_room_lamp: [true, 15],
    kitchen_counter: [false, 100],
    kitchen_island: [false, 60],
    bedroom_bedside: [false, 30],
    bedroom_closet: [false, 80],
    ava_lamp: [false, 55],
    leo_lamp: [false, 50],
  },
  'scene.goodnight': {
    living_room_ceiling: [false, 70],
    living_room_lamp: [false, 40],
    kitchen_counter: [false, 100],
    kitchen_island: [false, 60],
    bedroom_bedside: [true, 10],
    bedroom_closet: [false, 80],
    ava_lamp: [false, 55],
    leo_lamp: [false, 50],
  },
};

const queue = [
  { title: 'Bluey', artist: 'Season 3 · Episode 12', durationSeconds: 470 },
  { title: 'Bluey', artist: 'Season 3 · Episode 13', durationSeconds: 455 },
  { title: 'Bluey', artist: 'Season 3 · Episode 14', durationSeconds: 482 },
];

/**
 * Applies service calls to in-memory fixture state and echoes `home.state` like HA would. The
 * stored allow-list (the fixture one until it is edited on the settings page) decides which
 * rooms and entities the Home screen gets, through the same `resolveView` the real provider
 * uses, so saving the picker changes the mock Home screen too.
 */
export function mockHome(ctx: ProviderContext): HomeProvider {
  const state = homeState(ctx.now());
  const players = mediaPlayers(ctx.now());
  const changed: HomeEntity[] = [];
  let episode = 0;

  const discovery = homeDiscovery(ctx.now());
  const registry: HaRegistry = {
    areas: discovery.areas.map((a) => ({ area_id: a.id, name: a.name })),
    devices: [],
    entities: discovery.entities.map((e) => ({
      entity_id: e.id,
      area_id: e.areaId,
      device_id: null,
      platform: e.platform ?? 'mock',
      hidden_by: null,
      disabled_by: null,
      entity_category: null,
    })),
  };
  // The address and token are the plugin registry's (saved in Settings, else the mock defaults).
  const connection = (): HomeConnection => {
    const v = integrationValues(ctx, 'homeassistant');
    const saved = v.sources?.url === 'store' || v.sources?.token === 'store';
    return {
      enabled: v.enabled,
      url: v.config.url ? String(v.config.url) : 'http://homeassistant.local:8123',
      token: v.secrets.token ?? 'mock-token',
      source: saved ? 'settings' : 'env',
    };
  };
  const store = new HomeConfigStore(ctx.db, { fallback: homeConfig(ctx.now()) }, () =>
    ctx.emit({ type: 'display.reload', payload: {} }),
  );
  let webrtcSession: string | null = null;
  let webrtcSeq = 0;
  const guard = () => {
    if (!connection().enabled) throw disabledError();
  };

  /** The fixture state seen through the stored allow-list. */
  const view = () => {
    const v = resolveView(store.get(), registry, ctx.settings().people);
    const byId = new Map(state.entities.map((e) => [e.id, e]));
    const entities: HomeEntity[] = [];
    for (const [id, allowed] of v.allowed) {
      const e = byId.get(id);
      if (!e) continue;
      const attrs = { ...e.attrs, ...allowed.extra };
      if (allowed.ref.read_only) attrs.read_only = true;
      entities.push({ ...e, name: allowed.ref.name ?? e.name, attrs });
    }
    const alexa = store.get().alexa;
    return {
      areas: v.areas,
      entities,
      presence: state.presence.filter((p) => v.presence.some((m) => m.person === p.personId)),
      announceTargets: alexa ? alexa.targets : [],
    };
  };

  const setup: HomeSetup = {
    enabled: () => connection().enabled,
    connection: () => {
      const conn = connection();
      if (!conn.enabled || !conn.url || !conn.token) return connectionStatus(conn, null);
      return {
        enabled: true,
        url: conn.url,
        hasToken: true,
        source: conn.source,
        state: 'connected',
        summary: `Connected to Home Assistant ${discovery.haVersion} (${discovery.entities.length} entities, mock).`,
        lastOkAt: ctx.now().toISOString(),
        entityCount: discovery.entities.length,
      };
    },
    async ready() {},
    async discover() {
      guard();
      const live = new Map(state.entities.map((e) => [e.id, e.state]));
      return {
        ...discovery,
        entities: discovery.entities.map((e) => ({ ...e, state: live.get(e.id) ?? e.state })),
      };
    },
    config: () => store.get(),
    putConfig: (raw) => store.put(raw),
    importYaml: (text) => store.importYaml(text),
    exportYaml: () => homeConfigToYaml(store.get()),
  };

  const touch = (e: HomeEntity) => {
    e.lastChanged = ctx.now().toISOString();
    changed.push(e);
  };

  const apply = (e: HomeEntity, service: string, data: Record<string, unknown>) => {
    const on = (v: boolean) => (e.state = v ? 'on' : 'off');
    switch (`${e.kind}.${service}`) {
      case 'light.turn_on': {
        on(true);
        const pct = typeof data.brightness_pct === 'number' ? data.brightness_pct : undefined;
        const raw = typeof data.brightness === 'number' ? data.brightness : undefined;
        e.attrs = {
          ...e.attrs,
          brightness:
            raw ?? (pct !== undefined ? Math.round(pct * 2.55) : (e.attrs.brightness ?? 255)),
        };
        // Colour lights: hs or rgb picks a colour, a kelvin picks a white (as HA reports them).
        if (Array.isArray(data.hs_color)) {
          const [h, sat] = data.hs_color as [number, number];
          e.attrs = {
            ...e.attrs,
            color_mode: 'hs',
            hs_color: [h, sat],
            rgb_color: hsToRgb(h, sat),
            color_temp_kelvin: null,
          };
        } else if (Array.isArray(data.rgb_color)) {
          e.attrs = {
            ...e.attrs,
            color_mode: 'hs',
            rgb_color: data.rgb_color,
            color_temp_kelvin: null,
          };
        } else if (typeof data.color_temp_kelvin === 'number') {
          e.attrs = {
            ...e.attrs,
            color_mode: 'color_temp',
            color_temp_kelvin: data.color_temp_kelvin,
            rgb_color: null,
            hs_color: null,
          };
        }
        return;
      }
      case 'light.turn_off':
      case 'switch.turn_off':
        on(false);
        if (e.kind === 'light') e.attrs = { ...e.attrs, brightness: null };
        return;
      case 'switch.turn_on':
        on(true);
        return;
      case 'light.toggle':
      case 'switch.toggle':
        return apply(e, e.state === 'on' ? 'turn_off' : 'turn_on', data);
      case 'climate.set_temperature': {
        const { temperature, target_temp_low: low, target_temp_high: high } = data;
        if (typeof temperature === 'number') e.attrs = { ...e.attrs, temperature };
        else if (typeof low === 'number' && typeof high === 'number')
          e.attrs = { ...e.attrs, target_temp_low: low, target_temp_high: high };
        else throw new HttpError('bad_request', 'temperature (or a low and high) is required');
        return;
      }
      case 'climate.set_hvac_mode': {
        const mode = String(data.hvac_mode ?? e.state);
        e.state = mode;
        const t = (e.attrs.temperature as number | null) ?? 68;
        if (mode === 'heat_cool')
          e.attrs = {
            ...e.attrs,
            temperature: null,
            target_temp_low: (e.attrs.target_temp_low as number | undefined) ?? t - 2,
            target_temp_high: (e.attrs.target_temp_high as number | undefined) ?? t + 4,
          };
        else if (mode !== 'off' && e.attrs.temperature == null)
          e.attrs = { ...e.attrs, temperature: (e.attrs.target_temp_low as number) ?? 68 };
        e.attrs.hvac_action = mode === 'off' ? 'off' : 'idle';
        return;
      }
      case 'lock.lock':
        e.state = 'locked';
        return;
      case 'lock.unlock':
        e.state = 'unlocked';
        return;
      case 'cover.open_cover':
        e.state = 'open';
        return;
      case 'cover.close_cover':
        e.state = 'closed';
        return;
      case 'scene.turn_on': {
        const preset = scenePresets[e.id] ?? {};
        for (const [id, [isOn, pct]] of Object.entries(preset)) {
          const light = state.entities.find((x) => x.id === `light.${id}`);
          if (!light) continue;
          apply(light, isOn ? 'turn_on' : 'turn_off', { brightness_pct: pct });
          if (!isOn) light.attrs = { ...light.attrs, brightness: null };
          touch(light);
        }
        return;
      }
      default:
        throw new HttpError('bad_request', `service ${service} is not supported for ${e.kind}`);
    }
  };

  const findPlayer = (id: string) => {
    const p = players.find((x) => x.id === id);
    if (!p) throw notFound(`media player ${id}`);
    return p;
  };
  /** Where playback is now, counting time since the last update while playing. */
  const position = (p: MediaPlayer) => {
    if (p.positionSeconds === undefined) return undefined;
    const elapsed =
      p.state === 'playing' && p.updatedAt
        ? (ctx.now().getTime() - new Date(p.updatedAt).getTime()) / 1000
        : 0;
    return Math.min(p.durationSeconds ?? Infinity, p.positionSeconds + Math.max(0, elapsed));
  };

  return {
    setup,
    async state() {
      guard();
      return structuredClone(view());
    },
    async call({ entityId, service, data }) {
      guard();
      const v = view();
      const shown = v.entities.find((e) => e.id === entityId);
      const entity = state.entities.find((e) => e.id === entityId);
      if (!entity || !shown)
        throw new HttpError('forbidden', `${entityId} is not an allowed entity`);
      if (shown.attrs.read_only)
        throw new HttpError('forbidden', `${entityId} is read-only on the display`);
      changed.length = 0;
      apply(entity, service, data ?? {});
      touch(entity);
      for (const e of changed) ctx.emit({ type: 'home.state', payload: { entity: e } });
      return { ok: true, entity };
    },
    async announce({ targets }) {
      const all = view().announceTargets.map((t) => t.id);
      const chosen = targets ?? all;
      const unknown = chosen.filter((t) => !all.includes(t));
      if (unknown.length)
        throw new HttpError('forbidden', `${unknown.join(', ')} is not an announce target`);
      return { ok: true, targets: chosen };
    },
    async cameraSnapshot(entityId) {
      guard();
      const cam = state.entities.find((e) => e.id === entityId && e.kind === 'camera');
      if (!cam) return null;
      return {
        contentType: 'image/svg+xml',
        body: cameraSvg(cam.id, cam.name, ctx.now(), false),
      };
    },
    async cameraStream(entityId) {
      guard();
      const cam = state.entities.find((e) => e.id === entityId && e.kind === 'camera');
      if (!cam) return null;
      return { contentType: 'image/svg+xml', body: cameraSvg(cam.id, cam.name, ctx.now(), true) };
    },
    // A fake WebRTC path: the offer is taken and answered with a description no browser can
    // use, so the display falls back to the animated stream above, as with an older HA.
    async webrtcOffer(entityId) {
      guard();
      const cam = state.entities.find((e) => e.id === entityId && e.kind === 'camera');
      if (!cam) throw notFound(`camera ${entityId}`);
      webrtcSession = `mock-${++webrtcSeq}`;
      return {
        session: webrtcSession,
        answer: MOCK_WEBRTC_ANSWER,
        candidates: [],
        expiresAt: new Date(ctx.now().getTime() + 120_000).toISOString(),
      };
    },
    async webrtcConfig(entityId) {
      guard();
      if (!state.entities.some((e) => e.id === entityId && e.kind === 'camera'))
        throw notFound(`camera ${entityId}`);
      return { iceServers: [] };
    },
    async webrtcCandidate(_entityId, session) {
      guard();
      if (session !== webrtcSession) throw notFound('live view');
    },
    async webrtcCandidates(_entityId, session) {
      guard();
      return { candidates: [], closed: session !== webrtcSession };
    },
    async webrtcClose(_entityId, session) {
      if (session === webrtcSession) webrtcSession = null;
    },
    async media() {
      guard();
      return { players: structuredClone(players) };
    },
    async mediaCall({ playerId, action }) {
      guard();
      const p = findPlayer(playerId);
      const pos = position(p);
      if (pos !== undefined) p.positionSeconds = Math.round(pos);
      const next: Partial<Record<typeof action, MediaPlayer['state']>> = {
        play: 'playing',
        pause: 'paused',
        play_pause: p.state === 'playing' ? 'paused' : 'playing',
        turn_on: 'idle',
        turn_off: 'off',
      };
      p.state = next[action] ?? p.state;
      if ((action === 'next' || action === 'previous') && p.title) {
        episode = (episode + (action === 'next' ? 1 : queue.length - 1)) % queue.length;
        Object.assign(p, queue[episode], { positionSeconds: 0 });
      }
      p.updatedAt = ctx.now().toISOString();
      ctx.emit({ type: 'media.state', payload: { player: p } });
      return { ok: true, player: p };
    },
    async mediaArtwork(playerId) {
      const p = players.find((x) => x.id === playerId);
      if (!p?.artworkUrl || !p.title) return null;
      return { contentType: 'image/svg+xml', body: artworkSvg(p.title) };
    },
  };
}
