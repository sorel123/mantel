/**
 * Sports (v4 G): follow teams through ESPN's public site API (no key; it is the JSON espn.com
 * itself loads, undocumented but stable for years and widely used by home dashboards), plus any
 * team schedule as an .ics link. Each team's last result and next game, the live score while it
 * is on, and the final with a banner. Checks every 15 minutes, every minute while a game is live.
 * Settings picks teams from ESPN's list for a league (`options('teams', league)`).
 */
import {
  addDays,
  parseTeams,
  sportOf,
  type TeamRef,
  type IntegrationConfig,
  type PluginBlocksInput,
  type PluginChipInput,
  type TestResult,
} from '@mantel/shared';
import type { ProviderContext } from '../../providers/types.js';
import { HttpError } from '../../errors.js';
import { humanError } from '../registry.js';
import {
  AlertOnce,
  bool,
  clock,
  dayDiff,
  dayWord,
  enabled,
  fetchIcsEvents,
  inDays,
  plural,
  str,
  type PackDeps,
} from '../pack/util.js';
import type { Plugin, PluginStatusFields } from '../types.js';
import { manifest } from './manifest.js';

const ESPN = 'https://site.api.espn.com/apis/site/v2/sports';

export interface Game {
  team: string;
  /** "Lions vs Packers" or "Lions 24, Packers 17". */
  text: string;
  state: 'pre' | 'in' | 'post';
  start: string;
  /** "4th 2:11", "Final (OT)". */
  detail: string;
  /** For the chip: "DET 24–17 GB". */
  short: string;
  result?: 'Won' | 'Lost' | 'Tied';
  id: string;
}

export { parseTeams, sportOf, type TeamRef };

/* ---------- ESPN's JSON, read defensively ---------- */

type Json = Record<string, unknown>;
const o = (v: unknown): Json => (v && typeof v === 'object' ? (v as Json) : {});
const a = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const s = (v: unknown): string =>
  typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '';
const score = (c: Json) => s(o(c.score).displayValue) || s(c.score);

/** One ESPN event (from a team's schedule or `nextEvent`) as a Game, seen from `teamId`. */
export function gameFrom(event: unknown, teamAbbr: string): Game | null {
  const ev = o(event);
  const comp = o(a(ev.competitions)[0]);
  const competitors = a(comp.competitors).map(o);
  if (competitors.length < 2) return null;
  const status = o(o(comp.status ?? ev.status).type);
  const state = (s(status.state) || 'pre') as Game['state'];
  const home = competitors.find((c) => c.homeAway === 'home') ?? competitors[0]!;
  const away = competitors.find((c) => c !== home) ?? competitors[1]!;
  const name = (c: Json) =>
    s(o(c.team).shortDisplayName) || s(o(c.team).displayName) || s(o(c.team).abbreviation);
  const abbr = (c: Json) => s(o(c.team).abbreviation);
  const ours = competitors.find((c) => abbr(c).toLowerCase() === teamAbbr.toLowerCase()) ?? home;
  const theirs = ours === home ? away : home;
  const start = s(comp.date) || s(ev.date);
  const text =
    state === 'pre'
      ? `${name(ours)} ${ours === home ? 'vs' : 'at'} ${name(theirs)}`
      : `${name(ours)} ${score(ours)}, ${name(theirs)} ${score(theirs)}`;
  const a1 = Number(score(ours));
  const b1 = Number(score(theirs));
  const result =
    state === 'post' && Number.isFinite(a1) && Number.isFinite(b1)
      ? a1 > b1 || ours.winner === true
        ? 'Won'
        : a1 < b1
          ? 'Lost'
          : 'Tied'
      : undefined;
  return {
    team: name(ours),
    text,
    state,
    start,
    detail: s(status.shortDetail) || s(status.detail) || s(status.description),
    short: `${abbr(ours)} ${score(ours)}–${score(theirs)} ${abbr(theirs)}`,
    ...(result ? { result } : {}),
    id: s(ev.id) || `${start}|${text}`,
  };
}

/** The game to show for a team: live first, then today's final, then the next one, then the last. */
export function pickGame(games: Game[], now: Date): Game | null {
  const live = games.find((g) => g.state === 'in');
  if (live) return live;
  const sorted = [...games].sort((x, y) => Date.parse(x.start) - Date.parse(y.start));
  const recentFinal = sorted
    .filter((g) => g.state === 'post' && now.getTime() - Date.parse(g.start) < 18 * 3600_000)
    .at(-1);
  if (recentFinal) return recentFinal;
  return (
    sorted.find((g) => g.state === 'pre' && Date.parse(g.start) > now.getTime() - 4 * 3600_000) ??
    sorted.filter((g) => g.state === 'post').at(-1) ??
    null
  );
}

/** How long a final stays on the card as the team's last result. */
const RECENT_DAYS = 7;

/**
 * What a team's rows show: the live game alone while one is on; otherwise its last result (from
 * the past week) and its next game. With `both` off, only `pickGame`'s one game.
 */
export function pickGames(games: Game[], now: Date, both = true): Game[] {
  if (!both) {
    const g = pickGame(games, now);
    return g ? [g] : [];
  }
  const live = games.find((g) => g.state === 'in');
  if (live) return [live];
  const sorted = [...games].sort((x, y) => Date.parse(x.start) - Date.parse(y.start));
  const last = sorted
    .filter(
      (g) => g.state === 'post' && now.getTime() - Date.parse(g.start) < RECENT_DAYS * 86_400_000,
    )
    .at(-1);
  const next = sorted.find(
    (g) => g.state === 'pre' && Date.parse(g.start) > now.getTime() - 4 * 3600_000,
  );
  return [last, next].filter((g): g is Game => Boolean(g));
}

/** ESPN's teams in a league, for the picker: `det` → "Detroit Lions" (soccer by id). */
export async function espnTeams(
  fetcher: typeof fetch,
  league: string,
): Promise<Array<{ value: string; label: string }>> {
  const sport = sportOf(league);
  if (!sport) return [];
  const res = await fetcher(`${ESPN}/${sport}/${league}/teams?limit=500`, {
    headers: { accept: 'application/json' },
  });
  if (!res.ok) throw new Error(`ESPN answered ${res.status}.`);
  const json = o(await res.json());
  const teams = a(o(a(o(a(json.sports)[0]).leagues)[0]).teams).map((t) => o(o(t).team));
  return teams
    .map((t) => ({
      value: (sport === 'soccer' ? s(t.id) : s(t.abbreviation) || s(t.id)).toLowerCase(),
      label: s(t.displayName) || s(t.name) || s(t.abbreviation),
    }))
    .filter((t) => t.value && t.label)
    .sort((x, y) => x.label.localeCompare(y.label));
}

/** Mock mode's team lists (the network is never asked). */
const MOCK_TEAMS: Record<string, Array<{ value: string; label: string }>> = {
  nfl: [
    { value: 'chi', label: 'Chicago Bears' },
    { value: 'det', label: 'Detroit Lions' },
    { value: 'gb', label: 'Green Bay Packers' },
    { value: 'min', label: 'Minnesota Vikings' },
  ],
  nba: [
    { value: 'chi', label: 'Chicago Bulls' },
    { value: 'det', label: 'Detroit Pistons' },
  ],
  nhl: [
    { value: 'bos', label: 'Boston Bruins' },
    { value: 'det', label: 'Detroit Red Wings' },
  ],
  mlb: [{ value: 'det', label: 'Detroit Tigers' }],
};

async function espnGames(fetcher: typeof fetch, ref: TeamRef): Promise<Game[]> {
  const base = `${ESPN}/${sportOf(ref.league)}/${ref.league}/teams/${encodeURIComponent(ref.team)}`;
  const get = async (url: string) => {
    const res = await fetcher(url, { headers: { accept: 'application/json' } });
    if (res.status === 404 || res.status === 400)
      throw new Error(
        `ESPN does not know ${ref.league}/${ref.team}. Check the short name in the team’s espn.com address.`,
      );
    if (!res.ok) throw new Error(`ESPN answered ${res.status}.`);
    return o(await res.json());
  };
  const [team, schedule] = await Promise.all([
    get(base),
    get(`${base}/schedule`).catch(() => ({}) as Json),
  ]);
  const abbr = s(o(team.team).abbreviation) || ref.team;
  const events = [...a(o(team.team).nextEvent), ...a(o(schedule).events)];
  const seen = new Set<string>();
  return events
    .map((e) => gameFrom(e, abbr))
    .filter((g): g is Game => g !== null && !seen.has(g.id) && Boolean(seen.add(g.id)));
}

/** Mock mode: a live game, and for two more teams last week's result and the next game. */
export function mockGames(now: Date): Game[] {
  const iso = (d: Date) => d.toISOString();
  const at = (days: number, h: number) => {
    const d = new Date(addDays(now, days));
    d.setHours(h, 0, 0, 0);
    return d;
  };
  return [
    {
      team: 'Lions',
      text: 'Lions 24, Packers 17',
      state: 'in',
      start: iso(new Date(now.getTime() - 2.5 * 3600_000)),
      detail: '4th 2:11',
      short: 'DET 24–17 GB',
      id: 'm1',
    },
    {
      team: 'Pistons',
      text: 'Pistons 112, Knicks 104',
      state: 'post',
      start: iso(at(-2, 19)),
      detail: 'Final',
      short: 'DET 112–104 NY',
      result: 'Won',
      id: 'm2',
    },
    {
      team: 'Pistons',
      text: 'Pistons at Bulls',
      state: 'pre',
      start: iso(at(2, 20)),
      detail: '',
      short: 'DET at CHI',
      id: 'm3',
    },
    {
      team: 'Red Wings',
      text: 'Red Wings 2, Bruins 3',
      state: 'post',
      start: iso(new Date(now.getTime() - 15 * 3600_000)),
      detail: 'Final (OT)',
      short: 'DET 2–3 BOS',
      result: 'Lost',
      id: 'm4',
    },
    {
      team: 'Red Wings',
      text: 'Red Wings vs Maple Leafs',
      state: 'pre',
      start: iso(at(4, 19)),
      detail: '',
      short: 'DET vs TOR',
      id: 'm5',
    },
  ];
}

export function sportsCard(games: Game[], now: Date, configured: boolean): PluginBlocksInput {
  const live = games.filter((g) => g.state === 'in');
  return {
    title: live.length === 1 ? `${live[0]!.team} are playing` : 'Sports',
    icon: 'trophy',
    lines: games.map((g) => {
      const d = new Date(g.start);
      const when = `${dayWord(d, now)} ${clock(d)}`;
      const extra = inDays(d, now);
      return {
        id: g.id,
        icon:
          g.state === 'in'
            ? 'trophy'
            : g.state === 'post'
              ? g.result === 'Won'
                ? 'check'
                : 'trophy'
              : 'calendar',
        text: g.text,
        sub:
          g.state === 'in'
            ? `Live · ${g.detail}`
            : g.state === 'post'
              ? `${g.detail || 'Final'}${g.result ? ` · ${g.result}` : ''}${
                  dayDiff(d, now) < 0 ? ` · ${dayWord(d, now)}` : ''
                }`
              : `${when}${extra ? ` · ${extra}` : ''}`,
        tone:
          g.state === 'in' ? ('warn' as const) : g.result === 'Won' ? ('good' as const) : 'normal',
      };
    }),
    empty: configured ? 'No games coming up.' : 'Pick your teams in Settings, Plugins, Sports.',
  };
}

export function sportsPlugin(deps: PackDeps = {}): Plugin {
  let ctx: ProviderContext | null = null;
  let config: IntegrationConfig = {};
  let games: Game[] = [];
  let lastOkAt: string | null = null;
  let lastError: string | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  const alerts = new AlertOnce(() => ctx, 'sports');
  const now = () => ctx?.now() ?? new Date();
  const fetcher = deps.fetch ?? fetch;
  const configured = () => parseTeams(config.teams).length > 0 || Boolean(str(config.icsUrl));
  const mock = () => deps.mock && !configured();
  const both = () => str(config.show) !== 'next';
  const teamCache = new Map<
    string,
    { at: number; teams: Array<{ value: string; label: string }> }
  >();

  const shown = (): Game[] => (mock() ? mockGames(now()) : games);

  const refresh = async () => {
    if (mock() || !configured()) {
      games = [];
      return;
    }
    const t = now();
    const out: Game[] = [];
    const errors: string[] = [];
    for (const ref of parseTeams(config.teams)) {
      try {
        out.push(...pickGames(await espnGames(fetcher, ref), t, both()));
      } catch (err) {
        errors.push(humanError(err));
      }
    }
    const ics = str(config.icsUrl);
    if (ics)
      try {
        const evs = await fetchIcsEvents(
          fetcher,
          ics,
          new Date(t.getTime() - 3 * 3600_000),
          addDays(t, 21),
        );
        const next = evs.sort((x, y) => Date.parse(x.start) - Date.parse(y.start))[0];
        if (next)
          out.push({
            team: str(config.icsName) || 'Team',
            text: `${str(config.icsName) ? `${str(config.icsName)}: ` : ''}${next.title}`,
            state: 'pre',
            start: next.start,
            detail: next.location ?? '',
            short: str(config.icsName) || next.title,
            id: `ics|${next.uid}`,
          });
      } catch (err) {
        errors.push(humanError(err));
      }
    const before = JSON.stringify(games);
    // Live games first; then each team's rows together, in the order the teams were added.
    const live = out.filter((g) => g.state === 'in');
    games = [...live, ...out.filter((g) => g.state !== 'in')];
    lastError = errors[0] ?? null;
    if (out.length || !errors.length) lastOkAt = t.toISOString();
    if (JSON.stringify(games) !== before)
      ctx?.emit({ type: 'plugin.changed', payload: { id: 'sports' } });
    if (ctx && bool(config.finals, true) && enabled(ctx, 'sports'))
      for (const g of games.filter(
        (x) => x.state === 'post' && t.getTime() - Date.parse(x.start) < 8 * 3600_000,
      ))
        alerts.send({
          key: `final|${g.id}`,
          title: g.result === 'Won' ? `${g.team} won!` : `Final: ${g.text}`,
          text: g.text,
          icon: 'trophy',
        });
  };

  const loop = async () => {
    clearTimeout(timer);
    await refresh().catch(() => {});
    if (stopped) return;
    const live = games.some((g) => g.state === 'in');
    const soon = games.some(
      (g) => g.state === 'pre' && Math.abs(Date.parse(g.start) - now().getTime()) < 20 * 60_000,
    );
    timer = setTimeout(() => void loop(), live || soon ? 60_000 : 15 * 60_000);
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
      void loop();
    },
    async test(next): Promise<TestResult> {
      const refs = parseTeams(next.teams);
      if (!refs.length && !str(next.icsUrl))
        return { ok: false, message: 'Add a team as league/team (nfl/det), or a schedule link.' };
      if (deps.mock)
        return {
          ok: true,
          message: `Following ${plural(refs.length, 'team')} (mock mode, nothing was contacted).`,
        };
      try {
        const found: string[] = [];
        for (const ref of refs) {
          const g = pickGame(await espnGames(fetcher, ref), now());
          found.push(
            g
              ? `${g.text} (${g.state === 'pre' ? dayWord(new Date(g.start), now()) : g.state === 'in' ? 'live' : 'final'})`
              : `${ref.team.toUpperCase()}: no games`,
          );
        }
        if (str(next.icsUrl)) {
          const evs = await fetchIcsEvents(fetcher, str(next.icsUrl), now(), addDays(now(), 60));
          found.push(`${plural(evs.length, 'game')} on the schedule link`);
        }
        return { ok: true, message: `Found: ${found.join('; ')}.` };
      } catch (err) {
        return { ok: false, message: humanError(err) };
      }
    },
    status(): PluginStatusFields {
      if (mock())
        return {
          state: 'connected',
          summary: 'Following 3 teams (sample)',
          lastOkAt,
          lastError: null,
        };
      if (!configured())
        return { state: 'not_set_up', summary: 'No teams yet', lastOkAt: null, lastError: null };
      const n = parseTeams(config.teams).length + (str(config.icsUrl) ? 1 : 0);
      return {
        state: lastError && !games.length ? 'error' : 'connected',
        summary: `Following ${plural(n, 'team')}`,
        lastOkAt,
        lastError,
      };
    },
    async options(name, q) {
      if (name !== 'teams') return [];
      const league = q.trim().toLowerCase();
      if (deps.mock) return MOCK_TEAMS[league] ?? [];
      const hit = teamCache.get(league);
      if (hit && Date.now() - hit.at < 86_400_000) return hit.teams;
      try {
        const teams = await espnTeams(fetcher, league);
        teamCache.set(league, { at: Date.now(), teams });
        return teams;
      } catch (err) {
        throw new HttpError(
          'upstream_error',
          `Could not get the teams from ESPN: ${humanError(err)}`,
        );
      }
    },
    blocks(name) {
      const list = shown();
      if (name === 'card') return sportsCard(list, now(), configured() || Boolean(deps.mock));
      if (name === 'ambient') {
        const live = list.find((g) => g.state === 'in');
        if (live) return { title: `${live.text} · ${live.detail}`, icon: 'trophy', lines: [] };
        const today = list.find(
          (g) => g.state === 'pre' && dayDiff(now(), new Date(g.start)) === 0,
        );
        if (today)
          return {
            title: `${today.text} at ${clock(new Date(today.start))}`,
            icon: 'trophy',
            lines: [],
          };
        return null;
      }
      return undefined;
    },
    chip(name): PluginChipInput | null | undefined {
      if (name !== 'chip') return undefined;
      const live = shown().find((g) => g.state === 'in');
      return live
        ? { text: live.short, icon: 'trophy', tone: 'warn', label: `${live.text}, ${live.detail}` }
        : null;
    },
  };
}
