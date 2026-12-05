/**
 * The plain-text setup lists the plugin pack reads (birthdays, pet care, habits, school day), in
 * one place for both sides: the server parses them, and Settings turns them into rows to edit and
 * back into the same text. Keeping one copy means what the row editor writes is exactly what the
 * plugin reads; `plugin-setup.test.ts` checks every format round-trips.
 */

/** "a; b\nc" → ["a", "b", "c"]: setup fields take one entry per line or separated by semicolons. */
export function entries(text: unknown): string[] {
  if (typeof text !== 'string') return [];
  return text
    .split(/[;\n]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export const cap = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

export const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

/** "7:30", "17:30", "7pm", "7:30 am" → minutes after midnight, or null. */
export function parseClock(text: string): number | null {
  const m = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm|a|p)?$/i.exec(text.trim());
  if (!m) return null;
  let h = Number(m[1]);
  const min = Number(m[2] ?? 0);
  const ap = m[3]?.toLowerCase();
  if (ap?.startsWith('p') && h < 12) h += 12;
  if (ap?.startsWith('a') && h === 12) h = 0;
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
}

/* ---------- birthdays ---------- */

export interface Birthday {
  name: string;
  month: number; // 1-12
  day: number;
  year: number | null;
  kind: 'birthday' | 'anniversary';
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** "Mia 2015-03-14", "Grandma 03-02", "Rose 3/2/1950", "Mom and Dad anniversary 2010-06-12", "Leo Mar 9". */
export function parseBirthday(text: string): Birthday | null {
  let rest = text.trim();
  let year: number | null = null;
  let month = 0;
  let day = 0;
  const iso = /(\d{4})-(\d{1,2})-(\d{1,2})\s*$/.exec(rest);
  const md = /(?:^|\s)(\d{1,2})[-/](\d{1,2})(?:[-/](\d{4}))?\s*$/.exec(rest);
  const word = /(?:^|\s)([a-z]{3})[a-z]*\.?\s+(\d{1,2})(?:,?\s+(\d{4}))?\s*$/i.exec(rest);
  if (iso) {
    [year, month, day] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
    rest = rest.slice(0, iso.index);
  } else if (md) {
    [month, day] = [Number(md[1]), Number(md[2])];
    year = md[3] ? Number(md[3]) : null;
    rest = rest.slice(0, md.index);
  } else if (word && MONTHS.includes(word[1]!.toLowerCase())) {
    month = MONTHS.indexOf(word[1]!.toLowerCase()) + 1;
    day = Number(word[2]);
    year = word[3] ? Number(word[3]) : null;
    rest = rest.slice(0, word.index);
  } else return null;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  rest = rest.replace(/[:,-]\s*$/, '').trim();
  const anniversary = /\banniversary\b/i.test(rest);
  const name = rest
    .replace(/[’']s\s+(birthday|anniversary)\b/i, '')
    .replace(/\b(birthday|anniversary)\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!name) return null;
  return { name, month, day, year, kind: anniversary ? 'anniversary' : 'birthday' };
}

/* ---------- pet care ---------- */

export interface PetTask {
  /** `biscuit/dinner`. */
  key: string;
  pet: string;
  label: string;
  /** Minutes after midnight, or null for "any time today". */
  minutes: number | null;
}

/** "Biscuit: breakfast 7:30, dinner 17:30, walk; Luna: meds 8pm" → tasks. */
export function parsePets(text: unknown): PetTask[] {
  const out: PetTask[] = [];
  for (const entry of entries(text)) {
    const colon = entry.indexOf(':');
    if (colon < 1) continue;
    const pet = entry.slice(0, colon).trim();
    for (const part of entry.slice(colon + 1).split(',')) {
      const words = part.trim().split(/\s+/).filter(Boolean);
      if (!words.length) continue;
      // The time is the last one or two words ("7:30", "7:30 pm", "8pm").
      let minutes: number | null = null;
      for (const n of [2, 1]) {
        if (words.length > n) {
          const m = parseClock(words.slice(-n).join(' '));
          if (m !== null) {
            minutes = m;
            words.splice(-n);
            break;
          }
        }
      }
      const label = cap(words.join(' '));
      out.push({ key: `${slug(pet)}/${slug(label)}`, pet, label, minutes });
    }
  }
  return out;
}

/* ---------- habits ---------- */

export interface Habit {
  key: string;
  name: string;
  every: number;
  person: string | null;
}

const WORDS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  ten: 10,
  other: 2,
};

/** "Water the plants every 5 days", "Vitamins daily for Jay", "Filter every 3 months", "Bins weekly". */
export function parseHabit(text: string): Habit | null {
  let rest = text.trim();
  let person: string | null = null;
  const forM = /\s+for\s+([A-Z][\w'’-]*(?:\s+[A-Z][\w'’-]*)?)\s*$/.exec(rest);
  if (forM) {
    person = forM[1]!;
    rest = rest.slice(0, forM.index);
  }
  const pats: Array<[RegExp, (m: RegExpExecArray) => number]> = [
    [/\s+(?:every\s+day|daily)$/i, () => 1],
    [/\s+(?:every\s+week|weekly)$/i, () => 7],
    [/\s+(?:every\s+month|monthly)$/i, () => 30],
    [/\s+every\s+(\d+|[a-z]+)\s+days?$/i, (m) => Number(m[1]) || WORDS[m[1]!.toLowerCase()] || NaN],
    [
      /\s+every\s+(\d+|[a-z]+)\s+weeks?$/i,
      (m) => 7 * (Number(m[1]) || WORDS[m[1]!.toLowerCase()] || NaN),
    ],
    [
      /\s+every\s+(\d+|[a-z]+)\s+months?$/i,
      (m) => 30 * (Number(m[1]) || WORDS[m[1]!.toLowerCase()] || NaN),
    ],
  ];
  for (const [re, f] of pats) {
    const m = re.exec(rest);
    if (!m) continue;
    const every = f(m);
    const name = cap(rest.slice(0, m.index).trim());
    if (!name || !Number.isFinite(every) || every < 1) return null;
    return { key: slug(`${name} ${person ?? ''}`), name, every, person };
  }
  return null;
}

/* ---------- school day ---------- */

export const WEEKDAYS: Record<string, number> = {
  sun: 0,
  mon: 1,
  tue: 2,
  wed: 3,
  thu: 4,
  fri: 5,
  sat: 6,
};

/** "Mon: Pizza; Tue: Tacos" → weekday → menu. */
export function parseMenu(text: unknown): Map<number, string> {
  const out = new Map<number, string>();
  for (const e of entries(text)) {
    const m = /^([a-z]{3})[a-z]*\.?\s*[:-]\s*(.+)$/i.exec(e);
    const day = m ? WEEKDAYS[m[1]!.toLowerCase()] : undefined;
    if (m && day !== undefined) out.set(day, m[2]!.trim());
  }
  return out;
}

export interface Closure {
  from: string;
  to: string;
  name: string;
}

/** "2026-11-26 Thanksgiving; 2026-12-21..2027-01-01 Winter break; 2027-01-18". */
export function parseClosures(text: unknown): Closure[] {
  return entries(text).flatMap((e) => {
    const m = /^(\d{4}-\d{2}-\d{2})(?:\s*(?:\.\.|to|–|-)\s*(\d{4}-\d{2}-\d{2}))?\s*(.*)$/.exec(e);
    return m
      ? [
          {
            from: m[1]!,
            to: m[2] ?? m[1]!,
            name: m[3]!.replace(/^[:,-]\s*/, '').trim() || 'No school',
          },
        ]
      : [];
  });
}

/* ---------- sports teams ---------- */

/** Leagues ESPN covers, as its addresses write them, for the team picker. */
export const SPORTS_LEAGUES: Array<{ value: string; label: string; sport: string }> = [
  { value: 'nfl', label: 'NFL', sport: 'football' },
  { value: 'nba', label: 'NBA', sport: 'basketball' },
  { value: 'wnba', label: 'WNBA', sport: 'basketball' },
  { value: 'mlb', label: 'MLB', sport: 'baseball' },
  { value: 'nhl', label: 'NHL', sport: 'hockey' },
  { value: 'usa.1', label: 'MLS', sport: 'soccer' },
  { value: 'usa.nwsl', label: 'NWSL', sport: 'soccer' },
  { value: 'college-football', label: 'College football', sport: 'football' },
  { value: 'mens-college-basketball', label: 'Men’s college basketball', sport: 'basketball' },
  { value: 'womens-college-basketball', label: 'Women’s college basketball', sport: 'basketball' },
  { value: 'college-baseball', label: 'College baseball', sport: 'baseball' },
  { value: 'eng.1', label: 'Premier League', sport: 'soccer' },
  { value: 'esp.1', label: 'La Liga', sport: 'soccer' },
  { value: 'ger.1', label: 'Bundesliga', sport: 'soccer' },
  { value: 'ita.1', label: 'Serie A', sport: 'soccer' },
  { value: 'fra.1', label: 'Ligue 1', sport: 'soccer' },
  { value: 'uefa.champions', label: 'Champions League', sport: 'soccer' },
];

/** League → ESPN sport path; soccer leagues are written like `eng.1`, `usa.1`, `uefa.champions`. */
export const sportOf = (league: string): string | null =>
  SPORTS_LEAGUES.find((l) => l.value === league)?.sport ??
  (/^[a-z]{3,5}\.[a-z0-9_]+$|^mls$|^nwsl$/.test(league) ? 'soccer' : null);

export interface TeamRef {
  league: string;
  team: string;
}

/** "nfl/det; eng.1/359" → teams (the team is ESPN's short name or id). */
export function parseTeams(text: unknown): TeamRef[] {
  return entries(text).flatMap((e) => {
    const [league, team] = e
      .toLowerCase()
      .split('/')
      .map((x) => x.trim());
    return league && team && sportOf(league) ? [{ league, team }] : [];
  });
}

/* ---------- news feeds and data links ---------- */

const URL_RE = /^(https?|webcal):\/\/\S+$/i;

export interface FeedRef {
  name: string;
  url: string;
}

/** "NPR https://feeds.npr.org/1001/rss.xml" or a bare link → a feed. */
export function parseFeed(text: string): FeedRef | null {
  const words = text.trim().split(/\s+/);
  const url = words.at(-1) ?? '';
  if (!URL_RE.test(url)) return null;
  return { name: words.slice(0, -1).join(' '), url };
}

export interface DataLinkRef {
  label: string;
  url: string;
  /** Where the value sits in the JSON (`main.temp`, `items.0.name`); empty for plain text. */
  path: string;
  /** Written after the value: "°F", "people". */
  unit: string;
}

/** "Pool | https://… | temp | °F": a label, a link, an optional JSON path and unit. */
export function parseDataLink(text: string): DataLinkRef | null {
  const [label = '', url = '', path = '', unit = ''] = text.split('|').map((x) => x.trim());
  if (!label || !URL_RE.test(url)) return null;
  return { label, url, path, unit };
}

/* ---------- rows: the same lists as Settings edits them ---------- */

/** Which list a `text` setup field holds; Settings shows a row editor for it instead of a box. */
export const SETUP_ROW_FORMATS = [
  'birthdays',
  'pets',
  'habits',
  'weekMenu',
  'closures',
  'teams',
  'feeds',
  'dataLinks',
] as const;
export type SetupRowFormat = (typeof SETUP_ROW_FORMATS)[number];

export interface BirthdayRow {
  name: string;
  /** 1-12, 0 when not picked yet. */
  month: number;
  day: number;
  year: number | null;
  anniversary: boolean;
}
export interface PetJobRow {
  label: string;
  /** "07:30" (24 h, as a time box gives it) or "" for any time today. */
  time: string;
}
export interface PetRow {
  pet: string;
  jobs: PetJobRow[];
}
export type HabitUnit = 'days' | 'weeks' | 'months';
export interface HabitRow {
  name: string;
  every: number;
  unit: HabitUnit;
  person: string;
}
/** Weekday (0 Sunday … 6 Saturday) → lunch. */
export type WeekMenuRow = { day: number; lunch: string };
export interface ClosureRow {
  from: string;
  /** "" for a single day. */
  to: string;
  name: string;
}

export type TeamRow = TeamRef;
export type FeedRow = FeedRef;
export type DataLinkRow = DataLinkRef;

export interface RowsByFormat {
  birthdays: BirthdayRow;
  pets: PetRow;
  habits: HabitRow;
  weekMenu: WeekMenuRow;
  closures: ClosureRow;
  teams: TeamRow;
  feeds: FeedRow;
  dataLinks: DataLinkRow;
}

/** What a list holds as rows, plus the entries that could not be read (kept, never dropped). */
export interface ReadRows<F extends SetupRowFormat> {
  rows: Array<RowsByFormat[F]>;
  unread: string[];
}

const pad = (n: number) => String(n).padStart(2, '0');
/** Characters that would split an entry or a part of one. */
const clean = (s: string, also = '') =>
  s
    .replace(new RegExp(`[;\\n${also}]`, 'g'), ' ')
    .replace(/\s+/g, ' ')
    .trim();
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** Days in a month, Feb counting 29 (a birthday may be on it). */
export const daysInMonth = (month: number) =>
  month === 2 ? 29 : [4, 6, 9, 11].includes(month) ? 30 : 31;

/** Turn a list's text into rows. */
export function readRows<F extends SetupRowFormat>(format: F, text: unknown): ReadRows<F> {
  const rows: unknown[] = [];
  const unread: string[] = [];
  for (const e of entries(text)) {
    const row = readOne(format, e);
    if (row) rows.push(row);
    else unread.push(e);
  }
  if (format === 'weekMenu') {
    // One row per weekday, school days first; weekend rows only when they have something.
    const byDay = new Map((rows as WeekMenuRow[]).map((r) => [r.day, r.lunch]));
    const days = [1, 2, 3, 4, 5, ...[6, 0].filter((d) => byDay.has(d))];
    return {
      rows: days.map((day) => ({ day, lunch: byDay.get(day) ?? '' })),
      unread,
    } as ReadRows<F>;
  }
  return { rows, unread } as ReadRows<F>;
}

function readOne(format: SetupRowFormat, e: string): unknown {
  switch (format) {
    case 'birthdays': {
      const b = parseBirthday(e);
      return b
        ? ({
            name: b.name,
            month: b.month,
            day: b.day,
            year: b.year,
            anniversary: b.kind === 'anniversary',
          } satisfies BirthdayRow)
        : null;
    }
    case 'pets': {
      const tasks = parsePets(e);
      if (!tasks.length) return null;
      return {
        pet: tasks[0]!.pet,
        jobs: tasks.map((t) => ({
          label: t.label,
          time:
            t.minutes === null ? '' : `${pad(Math.floor(t.minutes / 60))}:${pad(t.minutes % 60)}`,
        })),
      } satisfies PetRow;
    }
    case 'habits': {
      const h = parseHabit(e);
      if (!h) return null;
      const unit: HabitUnit = h.every % 30 === 0 ? 'months' : h.every % 7 === 0 ? 'weeks' : 'days';
      const every = unit === 'months' ? h.every / 30 : unit === 'weeks' ? h.every / 7 : h.every;
      return { name: h.name, every, unit, person: h.person ?? '' } satisfies HabitRow;
    }
    case 'weekMenu': {
      const m = parseMenu(e);
      const [day, lunch] = [...m.entries()][0] ?? [];
      return day === undefined ? null : ({ day, lunch: lunch! } satisfies WeekMenuRow);
    }
    case 'teams':
      return parseTeams(e)[0] ?? null;
    case 'feeds':
      return parseFeed(e);
    case 'dataLinks':
      return parseDataLink(e);
    case 'closures': {
      const c = parseClosures(e)[0];
      if (!c) return null;
      // A bare date reads as "No school"; keep the name empty so the box shows the placeholder.
      const named = c.name !== 'No school' || /no school/i.test(e);
      return {
        from: c.from,
        to: c.to === c.from ? '' : c.to,
        name: named ? c.name : '',
      } satisfies ClosureRow;
    }
  }
}

/** Why a row cannot be saved yet, for a person; null when it is complete. */
export function rowProblem<F extends SetupRowFormat>(
  format: F,
  row: RowsByFormat[F],
): string | null {
  switch (format) {
    case 'birthdays': {
      const r = row as BirthdayRow;
      if (!clean(r.name)) return 'Add a name.';
      if (!r.month || !r.day) return 'Pick the month and day.';
      if (r.day > daysInMonth(r.month)) return 'That month has fewer days.';
      if (r.year !== null && (r.year < 1880 || r.year > 2200)) return 'Check the year.';
      return null;
    }
    case 'pets': {
      const r = row as PetRow;
      if (!clean(r.pet, ':,')) return 'Add the pet’s name.';
      if (!r.jobs.some((j) => clean(j.label, ':,'))) return 'Add at least one job.';
      return null;
    }
    case 'habits': {
      const r = row as HabitRow;
      if (!clean(r.name)) return 'Say what it is.';
      if (!Number.isInteger(r.every) || r.every < 1) return 'How often, at least 1.';
      return null;
    }
    case 'weekMenu':
      return null;
    case 'teams': {
      const r = row as TeamRow;
      if (!r.league || !sportOf(r.league)) return 'Pick the league.';
      if (!/^[a-z0-9-]+$/i.test(r.team.trim())) return 'Pick the team.';
      return null;
    }
    case 'feeds': {
      const r = row as FeedRow;
      if (!URL_RE.test(r.url.trim())) return 'Paste the feed’s link, starting with https://.';
      return null;
    }
    case 'dataLinks': {
      const r = row as DataLinkRow;
      if (!clean(r.label, '|')) return 'Give it a name.';
      if (!URL_RE.test(r.url.trim())) return 'Paste the link, starting with https://.';
      return null;
    }
    case 'closures': {
      const r = row as ClosureRow;
      if (!ISO.test(r.from)) return 'Pick the day.';
      if (r.to && (!ISO.test(r.to) || r.to < r.from)) return 'The last day is before the first.';
      return null;
    }
  }
  return null;
}

/** "Jay", "Aunt Rose": what a habit's "for" can hold (the parser wants capitalised words). */
const personName = (s: string) =>
  clean(s)
    .replace(/[^\p{L}\p{N}'’\- ]/gu, '')
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map(cap)
    .join(' ');

/** One row as the text the plugin reads; null for a row that is not complete (or is empty). */
export function writeRow<F extends SetupRowFormat>(format: F, row: RowsByFormat[F]): string | null {
  if (rowProblem(format, row)) return null;
  switch (format) {
    case 'birthdays': {
      const r = row as BirthdayRow;
      const name = clean(r.name);
      const date = `${r.year ? `${r.year}-` : ''}${pad(r.month)}-${pad(r.day)}`;
      const kind = r.anniversary && !/\banniversary\b/i.test(name) ? ' anniversary' : '';
      return `${name}${kind} ${date}`;
    }
    case 'pets': {
      const r = row as PetRow;
      const jobs = r.jobs
        .map((j) => {
          const label = clean(j.label, ':,');
          if (!label) return null;
          const m = /^(\d{1,2}):(\d{2})$/.exec(j.time);
          return m ? `${label} ${Number(m[1])}:${m[2]}` : label;
        })
        .filter(Boolean);
      return `${clean(r.pet, ':,')}: ${jobs.join(', ')}`;
    }
    case 'habits': {
      const r = row as HabitRow;
      const one = { days: 'daily', weeks: 'weekly', months: 'monthly' }[r.unit];
      const how = r.every === 1 ? one : `every ${r.every} ${r.unit}`;
      const person = personName(r.person);
      return `${clean(r.name)} ${how}${person ? ` for ${person}` : ''}`;
    }
    case 'weekMenu': {
      const r = row as WeekMenuRow;
      const lunch = clean(r.lunch);
      return lunch ? `${DAY_NAMES[r.day]}: ${lunch}` : null;
    }
    case 'teams': {
      const r = row as TeamRow;
      return `${r.league}/${r.team.trim().toLowerCase()}`;
    }
    case 'feeds': {
      const r = row as FeedRow;
      const name = clean(r.name);
      return `${name ? `${name} ` : ''}${r.url.trim()}`;
    }
    case 'dataLinks': {
      const r = row as DataLinkRow;
      const parts = [clean(r.label, '|'), r.url.trim(), clean(r.path, '|'), clean(r.unit, '|')];
      while (parts.length > 2 && !parts.at(-1)) parts.pop();
      return parts.join(' | ');
    }
    case 'closures': {
      const r = row as ClosureRow;
      const name = clean(r.name);
      return `${r.from}${r.to && r.to !== r.from ? `..${r.to}` : ''}${name ? ` ${name}` : ''}`;
    }
  }
  return null;
}

/** Rows (and the entries that could not be read, kept as typed) back into the field's text. */
export function writeRows<F extends SetupRowFormat>(
  format: F,
  rows: Array<RowsByFormat[F]>,
  unread: string[] = [],
): string {
  return [...rows.map((r) => writeRow(format, r)), ...unread.map((u) => u.trim())]
    .filter(Boolean)
    .join('; ');
}
