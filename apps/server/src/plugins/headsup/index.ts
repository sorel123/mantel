/**
 * Family heads-up: what is coming up on the family calendar, and what family email says that the
 * calendar does not have yet ("Bianca: picture day Thursday", "Zoo trip form due Friday").
 *
 * Mail is read read-only over IMAP (EXAMINE), so nothing is marked read, moved or sent. Two modes:
 * - `label`: only one Gmail label (or folder), filled by a filter the family controls.
 * - `inbox`: the whole inbox. Claude first sees only sender, subject and first lines of each new
 *   message (`triage`), and reads in full only those about the family's plans.
 * Either way, mail whose sender or subject holds a never-show word (order, delivery, gift) is
 * dropped before any Claude call, and Claude is told to leave out orders, gifts and surprises.
 *
 * Each message is read once (remembered by Message-ID). What Claude finds is kept with whether
 * the calendar had it; the card and the digest show only what is still missing, checking the
 * calendar again each time so something added by hand drops off by itself.
 */
import {
  addDays,
  type CalendarEvent,
  type ConfigValue,
  type DigestNoticeInput,
  type IntegrationConfig,
  type PluginActionResponse,
  type PluginBlocksInput,
  type PluginLineInput,
} from '@mantel/shared';
import { kvGet, kvSet } from '../../db/index.js';
import { HttpError } from '../../errors.js';
import { log } from '../../log.js';
import type { ProviderContext } from '../../providers/types.js';
import { dateInZone, minutesInZone } from '../../providers/real/weather-time.js';
import { eventTimes } from '../import/commit.js';
import { shiftDate } from '../import/zone.js';
import { htmlToText } from '../inbox/service.js';
import {
  PRESETS,
  memoryMailbox,
  openImap,
  type MailMessage,
  type MailboxOptions,
  type OpenMailbox,
} from '../mailin/mailbox.js';
import { humanError } from '../registry.js';
import { num, plural, str, type PackDeps } from '../pack/util.js';
import type { Plugin, PluginStatusFields } from '../types.js';
import { manifest } from './manifest.js';
import {
  HeadsUpError,
  readMessage,
  triage,
  type CalendarLine,
  type MessageForClaude,
  type NoticeKind,
  type ReadContext,
  type ReadNotice,
  type ReadResult,
  type TriageItem,
} from './read.js';
import { HEADSUP_NEVER_SHOW } from '@mantel/shared/fixtures';

export { manifest };

const KV = 'plugin.headsup.state';
/** New messages read per check, so a first look at a busy inbox is spread over a few checks. */
const PER_CHECK = 25;
/** Lines of each part on the card. */
const MAX_MISSING = 5;
const MAX_COMING = 5;
const WEEKDAY = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export interface Notice extends ReadNotice {
  id: string;
  messageId: string;
  source: string;
  subject: string;
  /** When the message arrived (ISO). */
  receivedAt: string;
  status: 'open' | 'added' | 'done';
  eventId?: string;
}

interface State {
  /** Message-IDs already looked at, with when. */
  read: Record<string, string>;
  notices: Notice[];
}

export type Mode = 'label' | 'inbox';

/* ---------- pure helpers (tested on their own) ---------- */

/** "your order, gift" → ['your order', 'gift']. */
export function neverShowList(text: string): string[] {
  return text
    .split(/[,;\n]+/)
    .map((w) => w.trim().toLowerCase())
    .filter(Boolean);
}

/** The never-show word a message's sender or subject holds, or null. Words match at a word start. */
export function neverShowHit(m: { from: string; subject: string }, words: string[]): string | null {
  const hay = `${m.from} ${m.subject}`.toLowerCase();
  for (const w of words) {
    const re = new RegExp(`(^|[^a-z0-9])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i');
    if (re.test(hay)) return w;
  }
  return null;
}

const STOP = new Set(
  'the a an and or of for to at in on with by from is are be day due new your our this that will'.split(
    ' ',
  ),
);
const words = (s: string, skip: Set<string>) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 2 && !STOP.has(w) && !skip.has(w));

/**
 * Whether the calendar has this notice now: an event on the same day sharing a meaningful word
 * with it (names and filler words aside). A change (practice moved) only counts as on the
 * calendar when an event that day starts at the new time.
 */
export function onCalendarNow(
  n: Pick<Notice, 'title' | 'kind' | 'date' | 'start'>,
  events: Array<{ date: string; time: string | null; title: string }>,
  names: string[],
): boolean {
  if (!n.date) return false;
  const same = events.filter((e) => e.date === n.date);
  if (n.kind === 'change') return !!n.start && same.some((e) => e.time === n.start);
  const skip = new Set(names.map((x) => x.toLowerCase()));
  const mine = new Set(words(n.title, skip));
  return same.some((e) => words(e.title, skip).some((w) => mine.has(w)));
}

/** "Today", "Tomorrow", "Thursday" (this week), "Sat, Dec 12". */
export function dayLabel(date: string, today: string): string {
  const d = Math.round(
    (Date.parse(`${date}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86_400_000,
  );
  const day = new Date(`${date}T12:00:00Z`);
  if (d === 0) return 'Today';
  if (d === 1) return 'Tomorrow';
  if (d === -1) return 'Yesterday';
  if (d > 1 && d < 7) return WEEKDAY[day.getUTCDay()]!;
  return day.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

/** "18:30" → "6:30 PM", "18:00" → "6 PM". */
export function clockOf(hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number) as [number, number];
  return `${h % 12 || 12}${m ? `:${String(m).padStart(2, '0')}` : ''} ${h < 12 ? 'AM' : 'PM'}`;
}

const ICON: Record<NoticeKind, string> = {
  event: 'calendar',
  deadline: 'check',
  bring: 'box',
  change: 'alert',
  info: 'info',
};

/** Whether a notice still belongs on the wall today. */
export function isLive(n: Notice, today: string): boolean {
  if (n.status !== 'open') return false;
  if (n.date) return (n.endDate ?? n.date) >= today;
  // Undated: for two weeks after it arrived.
  return n.receivedAt.slice(0, 10) >= shiftDate(today, -14);
}

/** Soonest first; deadlines before events on the same day; undated last. */
export function bySoonest(a: Notice, b: Notice): number {
  if (a.date && b.date && a.date !== b.date) return a.date < b.date ? -1 : 1;
  if (!!a.date !== !!b.date) return a.date ? -1 : 1;
  const rank = (k: NoticeKind) => ['deadline', 'change', 'bring', 'event', 'info'].indexOf(k);
  return rank(a.kind) - rank(b.kind) || b.receivedAt.localeCompare(a.receivedAt);
}

export interface Shown {
  notice: Notice;
  text: string;
  sub: string;
  warn: boolean;
}

/** The words a notice is shown with: "Bianca: picture day", "Thursday · 8 AM · from Lincoln". */
export function showNotice(
  n: Notice,
  today: string,
  nameOf: (id: string) => string | undefined,
): Shown {
  const names = n.personIds.map(nameOf).filter((x): x is string => !!x);
  const named = names.length && !names.some((x) => n.title.toLowerCase().includes(x.toLowerCase()));
  const text = named ? `${names.join(' and ')}: ${n.title}` : n.title;
  const day = n.date ? dayLabel(n.date, today) : '';
  const due = /^(Today|Tomorrow)$/.test(day) ? day.toLowerCase() : day;
  const when = n.date
    ? `${n.kind === 'deadline' ? `Due ${due}` : day}${n.start ? ` · ${clockOf(n.start)}` : ''}`
    : '';
  const detail = n.detail && n.detail.length <= 48 ? n.detail : '';
  const sub = [when, detail, n.source ? `from ${n.source}` : ''].filter(Boolean).join(' · ');
  const soon = !!n.date && n.date <= shiftDate(today, 2);
  return { notice: n, text, sub, warn: soon && n.kind !== 'event' && n.kind !== 'info' };
}

/* ---------- mock mail (MOCK=1 with nothing saved) ---------- */

function mockMail(now: Date): MailMessage[] {
  const at = (h: number) => new Date(now.getTime() - h * 3_600_000);
  const msg = (
    uid: number,
    from: string,
    subject: string,
    text: string,
    hours: number,
  ): MailMessage => ({
    uid,
    messageId: `<headsup-${uid}@example.com>`,
    from,
    subject,
    date: at(hours),
    text,
    html: null,
    attachments: [],
  });
  return [
    msg(
      1,
      'office@lincoln-elementary.example',
      'This week at Lincoln: picture day and the food drive',
      'Picture day is Thursday. Bring a canned good for the food drive by Monday.',
      30,
    ),
    msg(
      2,
      'coach.dana@example.com',
      'U10 practice moved',
      'Practice tomorrow moves to 6 PM because of the field schedule.',
      5,
    ),
    msg(
      3,
      'ms.park@lincoln-elementary.example',
      'Zoo trip permission slip',
      'Please return the permission slip and $12 by Wednesday.',
      50,
    ),
    msg(
      4,
      'shipment-tracking@shop.example',
      'Your order has shipped: silver necklace (gift wrapped)',
      'Arriving Tuesday.',
      3,
    ),
    msg(5, 'deals@store.example', '40% off winter boots', 'This weekend only.', 8),
  ];
}

/** What Claude would answer for the mock mail, so mock mode needs no key. */
function mockRead(m: MessageForClaude, today: string, kidId: string | undefined): ReadResult {
  const kid = kidId ? [kidId] : [];
  const base = { endDate: null, end: null, location: null, detail: null, onCalendar: false };
  const next = (weekday: number) => {
    const d = new Date(`${today}T12:00:00Z`);
    const add = (weekday - d.getUTCDay() + 7) % 7 || 7;
    return shiftDate(today, add);
  };
  if (/picture day/i.test(m.subject))
    return {
      skip: false,
      source: 'Lincoln Elementary',
      notices: [
        {
          ...base,
          title: 'Picture day',
          kind: 'event',
          date: next(4),
          start: null,
          personIds: kid,
          detail: 'Order form online',
        },
        {
          ...base,
          title: 'Canned good for the food drive',
          kind: 'bring',
          date: next(1),
          start: null,
          personIds: kid,
        },
      ],
    };
  if (/practice moved/i.test(m.subject))
    return {
      skip: false,
      source: 'Coach Dana',
      notices: [
        {
          ...base,
          title: 'Soccer practice moved to 6 PM',
          kind: 'change',
          date: shiftDate(today, 1),
          start: '18:00',
          personIds: kid,
        },
      ],
    };
  if (/permission slip/i.test(m.subject))
    return {
      skip: false,
      source: 'Ms. Park',
      notices: [
        {
          ...base,
          title: 'Zoo trip permission slip',
          kind: 'deadline',
          date: next(3),
          start: null,
          personIds: kid,
          detail: '$12',
        },
      ],
    };
  return { skip: true, source: '', notices: [] };
}

/* ---------- the plugin ---------- */

export interface HeadsUpOptions {
  open?: OpenMailbox;
  read?: (m: MessageForClaude, c: ReadContext) => Promise<ReadResult>;
  triage?: (items: TriageItem[], c: ReadContext) => Promise<Set<string>>;
}

/** The connection, always read-only, never the inbox unless the mode says so. */
export function headsupConnection(
  config: IntegrationConfig,
  secrets: Record<string, string>,
): MailboxOptions | null {
  const address = str(config.address);
  const pass = secrets.appPassword ?? '';
  if (!address || !pass) return null;
  const provider = str(config.provider) || 'gmail';
  const preset = PRESETS[provider];
  const host = preset?.host ?? str(config.host);
  if (!host) return null;
  const mode: Mode = config.mode === 'inbox' ? 'inbox' : 'label';
  return {
    host,
    port: num(config.port, preset?.port ?? 993),
    user: str(config.username) || address,
    pass,
    folder: mode === 'inbox' ? 'INBOX' : str(config.folder) || 'Mantel',
    readOnly: true,
  };
}

export function headsupPlugin(deps: PackDeps & HeadsUpOptions = {}): Plugin {
  let ctx: ProviderContext | null = null;
  let config: IntegrationConfig = {};
  let secrets: Record<string, string> = {};
  let options: MailboxOptions | null = null;
  let useMock = false;
  let memory: State = { read: {}, notices: [] };
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  let running = false;
  let lastOkAt: string | null = null;
  let lastError: string | null = null;
  let skipped = 0;
  let mockBox: OpenMailbox | null = null;

  const now = () => ctx?.now() ?? new Date();
  const tz = () => ctx?.settings().timezone || Intl.DateTimeFormat().resolvedOptions().timeZone;
  const today = () => dateInZone(now(), tz());
  const people = () => (ctx?.settings().people ?? []).map((p) => ({ id: p.id, name: p.name }));
  const nameOf = (id: string) => people().find((p) => p.id === id)?.name;
  const mode = (): Mode => (config.mode === 'inbox' ? 'inbox' : 'label');
  const neverShow = () =>
    neverShowList(typeof config.neverShow === 'string' ? config.neverShow : HEADSUP_NEVER_SHOW);

  const state = (): State =>
    ctx ? (kvGet<State>(ctx.db, KV) ?? { read: {}, notices: [] }) : memory;
  const save = (s: State) => {
    memory = s;
    if (ctx) kvSet(ctx.db, KV, s);
  };
  const changed = () => ctx?.emit({ type: 'plugin.changed', payload: { id: 'headsup' } });

  /** The calendar from today for `days`, as day, time and title in the household's zone. */
  async function calendar(
    days: number,
  ): Promise<{ lines: CalendarLine[]; events: CalendarEvent[] }> {
    const cal = deps.calendar?.();
    if (!cal) return { lines: [], events: [] };
    const zone = tz();
    const from = new Date(`${today()}T00:00:00Z`);
    const start = new Date(from.getTime() - 14 * 3_600_000);
    const [events, calendars] = await Promise.all([
      cal.events(start, addDays(from, days + 1)).then((r) => r.events),
      cal.calendars().catch(() => []),
    ]);
    const meals = new Set(calendars.filter((c) => c.isMeals).map((c) => c.id));
    const keep = events
      .filter((e) => !meals.has(e.calendarId) && Date.parse(e.end) > now().getTime())
      .sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
    const lines = keep.map((e) => {
      const d = new Date(e.start);
      const date = e.allDay ? e.start.slice(0, 10) : dateInZone(d, zone);
      const mins = minutesInZone(d, zone);
      return {
        date,
        time: e.allDay
          ? null
          : `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`,
        title: e.title,
        people: e.personIds.map(nameOf).filter((x): x is string => !!x),
      };
    });
    return { lines, events: keep };
  }

  const readCtx = async (): Promise<ReadContext> => {
    const t = today();
    return {
      apiKey: ctx?.integration?.('quips').secrets.claudeApiKey ?? '',
      today: t,
      weekday: WEEKDAY[new Date(`${t}T12:00:00Z`).getUTCDay()]!,
      timeZone: tz(),
      people: people(),
      calendar: (await calendar(60).catch(() => ({ lines: [] }))).lines,
      ...(deps.fetch ? { fetch: deps.fetch } : {}),
    };
  };

  const forClaude = (m: MailMessage): MessageForClaude => ({
    from: m.from,
    subject: m.subject,
    date: m.date ? m.date.toISOString() : null,
    text: (m.text || (m.html ? htmlToText(m.html) : '')).trim(),
    pdfs: m.attachments
      .filter(
        (a) =>
          a.contentType.toLowerCase() === 'application/pdf' ||
          (a.filename ?? '').toLowerCase().endsWith('.pdf'),
      )
      .map((a) => ({ name: a.filename, base64: a.content.toString('base64') })),
  });

  /** One look at the mail: new messages only, each read once. */
  async function check(): Promise<number> {
    if (running || (!options && !useMock)) return 0;
    running = true;
    let added = 0;
    try {
      const open = useMock ? mockBox! : (deps.open ?? openImap);
      const box = await open(
        options ?? {
          host: 'mock',
          port: 993,
          user: 'mock',
          pass: 'mock',
          folder: 'Mantel',
          readOnly: true,
        },
      );
      const s = state();
      const t = now();
      const lookBack = Math.min(60, Math.max(1, num(config.lookBack, 21)));
      let mail: MailMessage[];
      try {
        mail = await box.recent(
          new Date(t.getTime() - lookBack * 86_400_000),
          PER_CHECK,
          (id) => id in s.read,
        );
      } finally {
        await box.close().catch(() => {});
      }
      const seen = (id: string) => (s.read[id] = t.toISOString());

      // Never-show words first: those messages never reach Claude.
      const words = neverShow();
      const left = mail.filter((m) => {
        const hit = neverShowHit(m, words);
        if (hit) {
          skipped++;
          seen(m.messageId);
          log.info('headsup: skipped a message with a never-show word', { word: hit });
        }
        return !hit;
      });

      const c = await readCtx();
      // Mock mode: the third person (the sample family's oldest child).
      const mockKid = people()[2]?.id;
      if (left.length && !useMock && !c.apiKey)
        throw new HeadsUpError(
          'Needs a Claude key to read mail. Add one in Settings › Weather quips.',
        );

      let pick = left;
      if (mode() === 'inbox' && left.length) {
        const items = left.map((m) => ({
          id: m.messageId,
          from: m.from,
          subject: m.subject,
          snippet: forClaude(m).text.slice(0, 400),
        }));
        const keep = useMock
          ? new Set(
              items.filter((i) => !/deals|off\b/i.test(`${i.from} ${i.subject}`)).map((i) => i.id),
            )
          : await (deps.triage ?? triage)(items, c);
        pick = left.filter((m) => keep.has(m.messageId));
        for (const m of left) if (!keep.has(m.messageId)) seen(m.messageId);
      }

      for (const m of pick) {
        const msg = forClaude(m);
        const r = useMock
          ? mockRead(msg, c.today, mockKid)
          : await (deps.read ?? readMessage)(msg, c);
        seen(m.messageId);
        if (r.skip) continue;
        r.notices.forEach((n, i) => {
          s.notices.push({
            ...n,
            id: `${m.messageId}#${i}`.replace(/[^A-Za-z0-9#@._-]/g, ''),
            messageId: m.messageId,
            source: r.source,
            subject: m.subject,
            receivedAt: (m.date ?? t).toISOString(),
            status: 'open',
          });
          added++;
        });
      }

      // Forget what has passed: notices over for a week, and messages older than the look-back.
      const cutoff = shiftDate(c.today, -7);
      s.notices = s.notices.filter((n) =>
        n.date
          ? (n.endDate ?? n.date) >= cutoff
          : n.receivedAt.slice(0, 10) >= shiftDate(c.today, -30),
      );
      const oldest = t.getTime() - (lookBack + 7) * 86_400_000;
      s.read = Object.fromEntries(
        Object.entries(s.read).filter(([, iso]) => Date.parse(iso) >= oldest),
      );
      save(s);
      lastOkAt = t.toISOString();
      lastError = null;
      ctx?.markSynced('headsup');
    } catch (err) {
      lastError = err instanceof HeadsUpError ? err.message : humanError(err);
      log.warn('headsup: check failed', { err: String(err) });
    } finally {
      running = false;
    }
    changed();
    return added;
  }

  const loop = async () => {
    clearTimeout(timer);
    if (stopped) return;
    await check();
    const minutes = Math.min(240, Math.max(5, num(config.every, 15)));
    timer = setTimeout(() => void loop(), minutes * 60_000);
    timer.unref?.();
  };

  /** Open notices the calendar still lacks, soonest first. */
  async function missing(): Promise<{ shown: Shown[]; coming: CalendarLine[] }> {
    const t = today();
    const ahead = Math.min(21, Math.max(1, num(config.ahead, 7)));
    const cal = await calendar(Math.max(ahead, 30)).catch(() => ({ lines: [] as CalendarLine[] }));
    const names = people().map((p) => p.name);
    const shown = state()
      .notices.filter((n) => isLive(n, t) && !n.onCalendar && !onCalendarNow(n, cal.lines, names))
      .sort(bySoonest)
      .map((n) => showNotice(n, t, nameOf));
    const last = shiftDate(t, ahead);
    return { shown, coming: cal.lines.filter((l) => l.date < last) };
  }

  const ago = (iso: string | null) => {
    if (!iso) return 'not checked yet';
    const min = Math.round((now().getTime() - Date.parse(iso)) / 60_000);
    if (min < 1) return 'just now';
    if (min < 90) return `${min} minute${min === 1 ? '' : 's'} ago`;
    return `${Math.round(min / 60)} hours ago`;
  };
  const where = () =>
    mode() === 'inbox' ? 'your inbox' : `the ${str(config.folder) || 'Mantel'} label`;

  async function card(): Promise<PluginBlocksInput> {
    const { shown, coming } = await missing();
    const t = today();
    const lines: PluginLineInput[] = shown.slice(0, MAX_MISSING).map((s) => {
      const n = s.notice;
      // A change (practice moved) is fixed on the event itself, so it only has Got it.
      const canAdd = !!n.date && (n.kind === 'event' || n.kind === 'deadline');
      return {
        id: n.id,
        section: 'Not on the calendar',
        icon:
          n.kind === 'event' && /school|elementary|middle|academy|class|teacher|pta/i.test(n.source)
            ? 'school'
            : ICON[n.kind],
        text: s.text,
        sub: s.sub,
        tone: s.warn ? 'warn' : 'normal',
        actions: [
          ...(canAdd
            ? [{ name: 'add', label: 'Add', args: { id: n.id }, tone: 'primary' as const }]
            : []),
          { name: 'done', label: canAdd ? 'Got it' : 'Done', args: { id: n.id }, icon: 'check' },
        ],
      };
    });
    for (const e of coming.slice(0, MAX_COMING))
      lines.push({
        section: 'Coming up',
        icon: 'calendar',
        text: e.people.length ? `${e.people.join(' and ')} · ${e.title}` : e.title,
        sub: `${dayLabel(e.date, t)} · ${e.time ? clockOf(e.time) : 'All day'}`,
      });
    const more = shown.length - MAX_MISSING;
    const footer =
      lastError ??
      (options || useMock
        ? `${more > 0 ? `${more} more from email · ` : ''}Read ${where()} ${ago(lastOkAt)}`
        : 'Set up the email part in Settings › Plugins.');
    return {
      title: 'Family heads-up',
      icon: 'mail',
      lines,
      empty: 'Nothing coming up, and nothing missing from email.',
      footer,
    };
  }

  const find = (id: string) => {
    const s = state();
    const n = s.notices.find((x) => x.id === id);
    if (!n) throw new HttpError('not_found', 'That one is already gone.');
    return { s, n };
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
    apply(next, nextSecrets) {
      config = next;
      secrets = nextSecrets ?? {};
      options = headsupConnection(config, secrets);
      useMock = Boolean(deps.mock) && !options;
      if (useMock && !mockBox) mockBox = memoryMailbox(mockMail(now()));
      lastError = null;
      clearTimeout(timer);
      timer = setTimeout(() => void loop(), useMock ? 300 : 1_000);
      timer.unref?.();
    },
    async test(next, nextSecrets) {
      const conn = headsupConnection(next, nextSecrets ?? {});
      if (!conn) return { ok: false, message: 'Type the address and the app password first.' };
      if (deps.mock && !deps.open) return { ok: true, message: 'Mock mode: nothing was read.' };
      try {
        const box = await (deps.open ?? openImap)(conn);
        try {
          const { count } = await box.summary();
          const what = conn.folder === 'INBOX' ? 'Your inbox' : `The ${conn.folder} label`;
          return {
            ok: true,
            message: `Signed in. ${what} has ${plural(count, 'message')}. Nothing was marked read or changed.`,
          };
        } finally {
          await box.close().catch(() => {});
        }
      } catch (err) {
        const text = String(err);
        if (/nonexistent|doesn.t exist|not exist|unknown mailbox|no such/i.test(text))
          return {
            ok: false,
            message: `There is no label called ${conn.folder}. Make it in Gmail first (and a filter that applies it).`,
          };
        if (/auth|credentials|login|invalid/i.test(text))
          return {
            ok: false,
            message:
              'The mail service refused the sign-in. Use an app password, not the normal one.',
          };
        return { ok: false, message: humanError(err) };
      }
    },
    status(): PluginStatusFields {
      if (!options && !useMock)
        return {
          state: 'not_set_up',
          summary: 'Calendar only; email not set up',
          lastOkAt: null,
          lastError: null,
        };
      const open = state().notices.filter((n) => isLive(n, today())).length;
      return {
        state: lastError ? 'error' : 'connected',
        summary: [
          useMock ? 'Sample school and activity mail' : `Reads ${where()}`,
          open ? `${plural(open, 'thing')} from email` : '',
          skipped ? `${skipped} skipped` : '',
        ]
          .filter(Boolean)
          .join(', '),
        lastOkAt,
        lastError,
      };
    },
    async preview(_c, name) {
      return name === 'card' ? card() : undefined;
    },
    async blocks(name) {
      return name === 'card' ? card() : undefined;
    },
    async digest() {
      const { shown } = await missing();
      return shown.slice(0, 6).map((s): DigestNoticeInput => ({
        id: s.notice.id,
        text: s.text,
        sub: s.sub,
        icon: ICON[s.notice.kind],
        tone: s.warn ? 'warn' : 'normal',
        personIds: s.notice.personIds,
      }));
    },
    async action(name, args: Record<string, ConfigValue>): Promise<PluginActionResponse> {
      if (name === 'refresh') {
        const n = await check();
        return { ok: true, message: n ? `Found ${plural(n, 'new thing')}.` : 'Nothing new.' };
      }
      const id = str(args.id);
      if (name === 'done') {
        const { s, n } = find(id);
        n.status = 'done';
        save(s);
        changed();
        return { ok: true, message: 'Off the list.' };
      }
      if (name === 'add') {
        const { s, n } = find(id);
        const cal = deps.calendar?.();
        if (!cal || !n.date)
          throw new HttpError('bad_request', 'There is no calendar to add it to.');
        const title = showNotice(n, today(), nameOf).text;
        const allDay = !n.start;
        const { event } = await cal.quickAdd({
          title,
          ...eventTimes(
            {
              title,
              date: n.date,
              ...(n.endDate ? { endDate: n.endDate } : {}),
              allDay,
              ...(n.start ? { start: n.start } : {}),
              ...(n.end ? { end: n.end } : {}),
              personIds: n.personIds,
            },
            tz(),
          ),
          ...(n.personIds.length ? { personIds: n.personIds } : {}),
        });
        if (n.location) await cal.updateEvent(event.id, { location: n.location }).catch(() => {});
        n.status = 'added';
        n.eventId = event.id;
        save(s);
        changed();
        return { ok: true, message: `Added to the calendar for ${dayLabel(n.date, today())}.` };
      }
      throw new HttpError('not_found', `No action ${name}.`);
    },
  };
}
