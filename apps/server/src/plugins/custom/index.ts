/**
 * Your own cards: a Today card of values Mantel reads from links (a JSON value by its path, or
 * the first line of a plain-text page, checked every few minutes) and cards that scripts, Home
 * Assistant or an iPhone Shortcut push with an API token (`PUT /api/cards/:key`). A pushed card
 * can expire by itself, ring a banner once, and has an OK button that clears it.
 */
import {
  entries,
  parseDataLink,
  type ConfigValue,
  type DataLinkRef,
  type IntegrationConfig,
  type PluginActionResponse,
  type PluginBlocksInput,
  type PluginLineInput,
  type TestResult,
} from '@mantel/shared';
import { kvGet, kvSet } from '../../db/index.js';
import { HttpError } from '../../errors.js';
import type { ProviderContext } from '../../providers/types.js';
import { humanError } from '../registry.js';
import { AlertOnce, httpUrl, num, plural, str, type PackDeps } from '../pack/util.js';
import type { Plugin, PluginStatusFields } from '../types.js';
import { manifest } from './manifest.js';

export interface Pushed {
  text: string;
  sub?: string;
  icon?: string;
  tone?: 'normal' | 'warn' | 'good';
  at: string;
  /** ISO time it leaves the wall, or null to stay until cleared. */
  until: string | null;
}

export interface Pulled {
  value: string | null;
  error: string | null;
  at: string;
}

const KV = 'plugin.custom.pushed';
export const CARD_KEY = /^[a-z0-9][a-z0-9_-]{0,40}$/;

/** `main.temp`, `items[0].name`, `items.0.name` → the value there; undefined when missing. */
export function valueAt(json: unknown, path: string): unknown {
  const parts = path
    .replace(/\[(\d+)\]/g, '.$1')
    .split('.')
    .map((p) => p.trim())
    .filter(Boolean);
  let cur: unknown = json;
  for (const p of parts) {
    if (cur === null || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[p];
  }
  return cur;
}

/** A value as the card writes it: 72.46 → "72.5", true → "Yes", text trimmed. */
export function show(v: unknown): string | null {
  if (v === undefined || v === null) return null;
  if (typeof v === 'number')
    return Number.isInteger(v) ? String(v) : String(Math.round(v * 10) / 10);
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (typeof v === 'string') return v.trim().slice(0, 80) || null;
  return JSON.stringify(v).slice(0, 80);
}

/** Read one link: the JSON value at its path, or the first line of plain text. */
export async function readLink(fetcher: typeof fetch, link: DataLinkRef): Promise<string> {
  const res = await fetcher(httpUrl(link.url), {
    headers: { accept: 'application/json, text/plain;q=0.9, */*;q=0.5' },
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`The link answered ${res.status}.`);
  const text = await res.text();
  if (link.path) {
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      throw new Error('That link did not return JSON. Leave “where” empty for plain text.');
    }
    const v = show(valueAt(json, link.path));
    if (v === null) throw new Error(`Nothing at “${link.path}” in that JSON.`);
    return v;
  }
  const first = text
    .replace(/<[^>]+>/g, ' ')
    .split('\n')
    .map((l) => l.trim())
    .find(Boolean);
  if (!first) throw new Error('That link returned nothing.');
  // A JSON number or string with no path is still fine.
  try {
    const v = show(JSON.parse(text));
    if (v !== null && !text.trim().startsWith('{') && !text.trim().startsWith('[')) return v;
  } catch {
    /* plain text */
  }
  return first.slice(0, 80);
}

const ICONS: Array<[RegExp, string]> = [
  [/temp|°|degrees|heat|cool/i, 'thermometer'],
  [/water|pool|rain|humid|moisture/i, 'drop'],
  [/car|ev\b|charge|battery|range/i, 'car'],
  [/power|energy|solar|kwh|watt/i, 'bolt'],
  [/song|music|playing/i, 'music'],
];
export const iconFor = (label: string) => ICONS.find(([re]) => re.test(label))?.[1] ?? 'gauge';

const withUnit = (value: string, unit: string) =>
  !unit ? value : /^[°%]/.test(unit) ? `${value}${unit}` : `${value} ${unit}`;

export const linksOf = (c: IntegrationConfig): DataLinkRef[] =>
  entries(c.links).flatMap((e) => parseDataLink(e) ?? []);

export function customCard(
  title: string,
  pushed: Array<[string, Pushed]>,
  links: DataLinkRef[],
  pulled: (url: string, label: string) => Pulled | undefined,
): PluginBlocksInput {
  const lines: PluginLineInput[] = [
    ...pushed.map(([key, p]) => ({
      id: `push|${key}`,
      icon: p.icon ?? 'bell',
      text: p.text,
      ...(p.sub ? { sub: p.sub } : {}),
      tone: p.tone ?? 'normal',
      actions: [{ name: 'clear', label: 'OK', args: { key } }],
    })),
    ...links.map((l) => {
      const v = pulled(l.url, l.label);
      return {
        id: `link|${l.label}`,
        icon: iconFor(`${l.label} ${l.unit}`),
        text: v?.value ? withUnit(v.value, l.unit) : '—',
        sub: v?.error && !v.value ? `${l.label} · not reachable` : l.label,
      };
    }),
  ];
  return {
    title,
    icon: 'gauge',
    lines,
    empty: 'Add a link in Settings, Plugins, Your own cards, or push one with an API token.',
  };
}

export function customPlugin(deps: PackDeps = {}): Plugin {
  let ctx: ProviderContext | null = null;
  let config: IntegrationConfig = {};
  const values = new Map<string, Pulled>();
  let memory: Record<string, Pushed> = {};
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  const alerts = new AlertOnce(() => ctx, 'custom');
  const now = () => ctx?.now() ?? new Date();
  const fetcher = deps.fetch ?? fetch;
  const title = (c = config) => str(c.title) || 'Around the house';
  const mockLinks = (c = config) => Boolean(deps.mock) && linksOf(c).length === 0;
  const keyOf = (url: string, label: string) => `${label}|${url}`;

  const stored = (): Record<string, Pushed> =>
    ctx ? (kvGet<Record<string, Pushed>>(ctx.db, KV) ?? {}) : memory;
  const save = (p: Record<string, Pushed>) => {
    memory = p;
    if (ctx) kvSet(ctx.db, KV, p);
  };
  const changed = () => ctx?.emit({ type: 'plugin.changed', payload: { id: 'custom' } });

  /** Pushed cards still on the wall, newest first (expired ones are dropped on the way). */
  const pushed = (): Array<[string, Pushed]> => {
    const all = stored();
    const t = now().getTime();
    const live = Object.entries(all).filter(([, p]) => !p.until || Date.parse(p.until) > t);
    if (live.length !== Object.keys(all).length) save(Object.fromEntries(live));
    return live.sort(([, a], [, b]) => Date.parse(b.at) - Date.parse(a.at));
  };

  const sampleValues: Record<string, string> = { Pool: '82', 'People in space': '12' };
  const MOCK_LINKS: DataLinkRef[] = [
    { label: 'Pool', url: 'https://example.com/pool.json', path: 'temp', unit: '°F' },
    { label: 'People in space', url: 'https://example.com/astros.json', path: 'number', unit: '' },
  ];
  const shownLinks = (c = config) => (mockLinks(c) ? MOCK_LINKS : linksOf(c));
  const pulled = (c: IntegrationConfig) => (url: string, label: string) =>
    mockLinks(c)
      ? { value: sampleValues[label] ?? null, error: null, at: now().toISOString() }
      : values.get(keyOf(url, label));

  const read = async (links: DataLinkRef[]) => {
    for (const l of links) {
      const k = keyOf(l.url, l.label);
      try {
        values.set(k, { value: await readLink(fetcher, l), error: null, at: now().toISOString() });
      } catch (err) {
        const old = values.get(k);
        values.set(k, {
          value: old?.value ?? null,
          error: humanError(err),
          at: now().toISOString(),
        });
      }
    }
  };

  const loop = async () => {
    clearTimeout(timer);
    if (stopped) return;
    if (!mockLinks()) {
      const before = JSON.stringify([...values.values()].map((v) => v.value));
      await read(linksOf(config)).catch(() => {});
      if (JSON.stringify([...values.values()].map((v) => v.value)) !== before) changed();
    }
    const minutes = Math.max(1, num(config.every, 15));
    timer = setTimeout(() => void loop(), minutes * 60_000);
  };

  return {
    manifest,
    start(c) {
      ctx = c;
    },
    stop() {
      stopped = true;
      clearTimeout(timer);
    },
    apply(next) {
      config = next;
      changed();
      void loop();
    },
    async test(next): Promise<TestResult> {
      const links = linksOf(next);
      if (!links.length)
        return {
          ok: true,
          message: 'No links yet. Pushed cards still work: see the guide for the API call.',
        };
      if (deps.mock)
        return {
          ok: true,
          message: `${plural(links.length, 'link')} (mock mode, nothing was read).`,
        };
      const found: string[] = [];
      for (const l of links)
        try {
          found.push(`${l.label}: ${withUnit(await readLink(fetcher, l), l.unit)}`);
        } catch (err) {
          return { ok: false, message: `${l.label}: ${humanError(err)}` };
        }
      return { ok: true, message: `${found.join('; ')}.` };
    },
    status(): PluginStatusFields {
      const links = linksOf(config);
      const p = pushed().length;
      if (!links.length && !p)
        return deps.mock
          ? { state: 'connected', summary: '2 sample values', lastOkAt: null, lastError: null }
          : {
              state: 'not_set_up',
              summary: 'No links or pushed cards yet',
              lastOkAt: null,
              lastError: null,
            };
      const errors = links
        .map((l) => values.get(keyOf(l.url, l.label)))
        .filter((v) => v?.error && !v.value);
      return {
        state: errors.length && errors.length === links.length && !p ? 'error' : 'connected',
        summary: [links.length ? plural(links.length, 'link') : '', p ? `${p} pushed` : '']
          .filter(Boolean)
          .join(', '),
        lastOkAt: null,
        lastError: errors[0]?.error ?? null,
      };
    },
    async preview(c, name) {
      if (name !== 'card') return undefined;
      const links = shownLinks(c);
      if (!mockLinks(c) && !deps.mock)
        await read(links.filter((l) => !values.has(keyOf(l.url, l.label))));
      return customCard(title(c), pushed(), links, pulled(c));
    },
    blocks(name) {
      if (name === 'card') return customCard(title(), pushed(), shownLinks(), pulled(config));
      if (name === 'ambient') {
        const [first] = pushed();
        if (!first || now().getTime() - Date.parse(first[1].at) > 2 * 3600_000) return null;
        return { title: first[1].text, icon: first[1].icon ?? 'bell', lines: [] };
      }
      return undefined;
    },
    async action(name, args: Record<string, ConfigValue>): Promise<PluginActionResponse> {
      const key = str(args.key).toLowerCase();
      if (!CARD_KEY.test(key))
        throw new HttpError(
          'bad_request',
          'A card key is letters, digits, - and _, like dishwasher.',
        );
      const all = { ...stored() };
      if (name === 'clear') {
        const had = key in all;
        delete all[key];
        save(all);
        changed();
        return { ok: true, message: had ? 'Cleared.' : 'That card was already gone.' };
      }
      if (name === 'push') {
        const text = str(args.text);
        if (!text) throw new HttpError('bad_request', 'A card needs text.');
        const t = now();
        const minutes = typeof args.minutes === 'number' ? args.minutes : 0;
        const tone = str(args.tone);
        const card: Pushed = {
          text: text.slice(0, 200),
          ...(str(args.sub) ? { sub: str(args.sub).slice(0, 200) } : {}),
          ...(str(args.icon) ? { icon: str(args.icon) } : {}),
          ...(tone === 'warn' || tone === 'good' ? { tone } : {}),
          at: t.toISOString(),
          until: minutes > 0 ? new Date(t.getTime() + minutes * 60_000).toISOString() : null,
        };
        all[key] = card;
        save(all);
        changed();
        if (args.banner === true)
          alerts.send({
            key: `${key}|${card.at}`,
            title: card.text,
            ...(card.sub ? { text: card.sub } : {}),
            icon: card.icon ?? 'bell',
            chime: true,
            actions: [{ name: 'clear', label: 'OK', args: { key }, tone: 'normal' }],
          });
        return { ok: true, message: `“${card.text}” is on the wall.` };
      }
      throw new HttpError('not_found', `Your own cards has no action "${name}".`);
    },
  };
}
