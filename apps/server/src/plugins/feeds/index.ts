/**
 * News feeds: any RSS or Atom feed as a Today card (local news, a school blog, Merriam-Webster's
 * word of the day). Each feed's newest items, with how long ago; checked every 30 minutes.
 * Optional: the first line of each item's summary under it, and the newest headline on Ambient.
 */
import {
  entries,
  parseFeed,
  type FeedRef,
  type IntegrationConfig,
  type PluginBlocksInput,
  type TestResult,
} from '@mantel/shared';
import type { ProviderContext } from '../../providers/types.js';
import { decode } from '../../providers/real/headlines.js';
import { humanError } from '../registry.js';
import { bool, every, httpUrl, num, plural, type PackDeps } from '../pack/util.js';
import type { Plugin, PluginStatusFields } from '../types.js';
import { manifest } from './manifest.js';

export interface FeedItem {
  title: string;
  link: string;
  /** ISO time, when the feed gives one. */
  date: string | null;
  summary: string;
}

export interface FeedResult {
  /** The name typed in Settings, else the feed's own title. */
  name: string;
  items: FeedItem[];
}

const tag = (block: string, name: string) =>
  block.match(new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)</${name}>`, 'i'))?.[1] ?? '';

/** An RSS or Atom document → its title and items, newest first when they carry dates. */
export function parseFeedXml(xml: string): { title: string; items: FeedItem[] } {
  const head = xml.split(/<(item|entry)\b/i)[0] ?? '';
  const title = decode(tag(head, 'title'));
  const items: FeedItem[] = [];
  for (const block of xml.match(/<(item|entry)\b[\s\S]*?<\/\1>/gi) ?? []) {
    const t = decode(tag(block, 'title'));
    if (!t) continue;
    const href = /<link\b[^>]*href="([^"]+)"/i.exec(block)?.[1];
    const link = decode(href ?? tag(block, 'link'));
    const raw =
      tag(block, 'pubDate') ||
      tag(block, 'updated') ||
      tag(block, 'published') ||
      tag(block, 'dc:date');
    const ms = Date.parse(decode(raw));
    // Summaries are often escaped HTML: decode twice to drop its tags too.
    const summary = decode(
      decode(tag(block, 'description') || tag(block, 'summary') || tag(block, 'content')),
    );
    items.push({
      title: t,
      link,
      date: Number.isFinite(ms) ? new Date(ms).toISOString() : null,
      summary,
    });
  }
  if (items.every((i) => i.date)) items.sort((a, b) => Date.parse(b.date!) - Date.parse(a.date!));
  return { title, items };
}

/** "2 h ago", "Yesterday", "3 days ago". */
export function ago(iso: string | null, now: Date): string {
  if (!iso) return '';
  const min = Math.round((now.getTime() - Date.parse(iso)) / 60_000);
  if (min < 1) return 'Just now';
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  return d === 1 ? 'Yesterday' : `${d} days ago`;
}

/** The first sentence or so of a summary, for the line under a headline. */
export function firstLine(text: string, max = 120): string {
  const t = text.replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  const stop = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('; '));
  return stop > 40 ? cut.slice(0, stop + 1) : `${cut.slice(0, cut.lastIndexOf(' '))}…`;
}

export async function fetchFeed(fetcher: typeof fetch, ref: FeedRef): Promise<FeedResult> {
  const res = await fetcher(httpUrl(ref.url), {
    headers: { accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml' },
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`The feed answered ${res.status}. Check the link still works.`);
  const text = await res.text();
  if (!/<(rss|feed|rdf:RDF)\b/i.test(text))
    throw new Error(
      'That link is a web page, not a feed. Look for an RSS or Atom link on the site.',
    );
  const doc = parseFeedXml(text);
  return { name: ref.name || doc.title || new URL(httpUrl(ref.url)).hostname, items: doc.items };
}

export const feedsOf = (c: IntegrationConfig): FeedRef[] =>
  entries(c.feeds).flatMap((e) => parseFeed(e) ?? []);

/** Mock mode: a word of the day and a news feed. */
export function mockFeeds(now: Date): FeedResult[] {
  const hoursAgo = (h: number) => new Date(now.getTime() - h * 3600_000).toISOString();
  return [
    {
      name: 'Word of the day',
      items: [
        {
          title: 'perspicacious',
          link: '',
          date: hoursAgo(5),
          summary:
            'Perspicacious means having or showing an ability to notice and understand things that are difficult or not obvious.',
        },
      ],
    },
    {
      name: 'Local news',
      items: [
        {
          title: 'City opens the new splash pad at Riverside Park',
          link: '',
          date: hoursAgo(1),
          summary: '',
        },
        {
          title: 'Snow expected Tuesday night; schools watching the forecast',
          link: '',
          date: hoursAgo(3),
          summary: '',
        },
        {
          title: 'Library adds Saturday story time for little ones',
          link: '',
          date: hoursAgo(26),
          summary: '',
        },
      ],
    },
  ];
}

export function feedsCard(
  results: FeedResult[],
  now: Date,
  opts: { perFeed: number; summaries: boolean; configured: boolean },
): PluginBlocksInput {
  const lines = results.flatMap((f) =>
    f.items.slice(0, opts.perFeed).map((i, n) => {
      const sum = opts.summaries && i.summary ? firstLine(i.summary) : '';
      const meta = [results.length > 1 ? f.name : '', ago(i.date, now)].filter(Boolean).join(' · ');
      return {
        id: `${f.name}|${n}`,
        icon: /word/i.test(f.name) ? 'book' : 'news',
        text: i.title,
        ...(sum || meta ? { sub: sum ? `${sum}${meta ? ` · ${meta}` : ''}` : meta } : {}),
      };
    }),
  );
  return {
    title: results.length === 1 ? results[0]!.name : 'News',
    icon: 'news',
    lines,
    empty: opts.configured
      ? 'Nothing new in the feeds.'
      : 'Add a feed in Settings, Plugins, News feeds.',
  };
}

export function feedsPlugin(deps: PackDeps = {}): Plugin {
  let ctx: ProviderContext | null = null;
  let config: IntegrationConfig = {};
  let results: FeedResult[] = [];
  /** By link, so a preview can show a feed that was fetched before. */
  const cache = new Map<string, FeedResult>();
  let lastOkAt: string | null = null;
  let lastError: string | null = null;
  let stopTick: (() => void) | null = null;
  const now = () => ctx?.now() ?? new Date();
  const fetcher = deps.fetch ?? fetch;
  const mock = (c = config) => Boolean(deps.mock) && feedsOf(c).length === 0;
  const opts = (c: IntegrationConfig) => ({
    perFeed: Math.round(num(c.perFeed, 4)),
    summaries: bool(c.summaries, false),
    configured: feedsOf(c).length > 0 || Boolean(deps.mock),
  });

  const load = async (refs: FeedRef[]) => {
    const out: FeedResult[] = [];
    const errors: string[] = [];
    for (const ref of refs) {
      try {
        const r = await fetchFeed(fetcher, ref);
        cache.set(ref.url, r);
        out.push(r);
      } catch (err) {
        errors.push(`${ref.name || ref.url}: ${humanError(err)}`);
        const old = cache.get(ref.url);
        if (old) out.push(old);
      }
    }
    return { out, errors };
  };

  const refresh = async () => {
    if (mock()) return;
    const refs = feedsOf(config);
    if (!refs.length) {
      results = [];
      return;
    }
    const { out, errors } = await load(refs);
    const before = JSON.stringify(results);
    results = out;
    lastError = errors[0] ?? null;
    if (out.length) lastOkAt = now().toISOString();
    if (JSON.stringify(results) !== before)
      ctx?.emit({ type: 'plugin.changed', payload: { id: 'feeds' } });
  };

  const shown = (c = config) => (mock(c) ? mockFeeds(now()) : results);

  return {
    manifest,
    start(c) {
      ctx = c;
      stopTick = every(30 * 60_000, refresh);
    },
    stop() {
      stopTick?.();
    },
    apply(next) {
      config = next;
      void refresh();
    },
    async test(next): Promise<TestResult> {
      const refs = feedsOf(next);
      if (!refs.length) return { ok: false, message: 'Add a feed link first.' };
      if (deps.mock)
        return {
          ok: true,
          message: `${plural(refs.length, 'feed')} (mock mode, nothing was fetched).`,
        };
      const { out, errors } = await load(refs);
      if (errors.length && !out.length) return { ok: false, message: errors[0]! };
      return {
        ok: !errors.length,
        message: [
          out.map((f) => `${f.name}: ${plural(f.items.length, 'item')}`).join('; '),
          ...errors,
        ].join('. '),
      };
    },
    status(): PluginStatusFields {
      if (mock())
        return { state: 'connected', summary: '2 sample feeds', lastOkAt, lastError: null };
      const refs = feedsOf(config);
      if (!refs.length)
        return { state: 'not_set_up', summary: 'No feeds yet', lastOkAt: null, lastError: null };
      return {
        state: lastError && !results.length ? 'error' : 'connected',
        summary: `${plural(refs.length, 'feed')}${results[0] ? `, latest: ${results[0].items[0]?.title ?? 'nothing yet'}` : ''}`,
        lastOkAt,
        lastError,
      };
    },
    async preview(c, name) {
      if (name !== 'card') return undefined;
      if (mock(c)) return feedsCard(mockFeeds(now()), now(), opts(c));
      // Feeds seen before come from the cache; a new link is fetched once, quickly.
      const refs = feedsOf(c);
      const out: FeedResult[] = [];
      for (const ref of refs) {
        const hit = cache.get(ref.url);
        if (hit) out.push({ ...hit, name: ref.name || hit.name });
        else if (!deps.mock)
          try {
            const r = await fetchFeed(fetcher, ref);
            cache.set(ref.url, r);
            out.push(r);
          } catch {
            /* the preview leaves out a feed that does not answer */
          }
      }
      return feedsCard(out, now(), opts(c));
    },
    blocks(name) {
      if (name === 'card') return feedsCard(shown(), now(), opts(config));
      if (name === 'ambient') {
        if (!bool(config.ambient, false)) return null;
        const newest = shown()
          .flatMap((f) => f.items.slice(0, 1))
          .sort((a, b) => Date.parse(b.date ?? '') - Date.parse(a.date ?? ''))[0];
        return newest ? { title: newest.title, icon: 'news', lines: [] } : null;
      }
      return undefined;
    },
  };
}
