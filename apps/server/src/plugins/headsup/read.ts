/**
 * Family heads-up's reader. Two Claude calls:
 *
 * - `triage` (whole-inbox mode only): the sender, subject and first lines of each new message, in
 *   one call to a small model, which answers which messages are about the family's plans. Only
 *   those are read in full, so most mail never goes further than its first lines.
 * - `readMessage`: one message (text and PDF attachments) with the family's names and the
 *   calendar's next weeks. Claude picks out dates, deadlines and things to bring, says who each is
 *   for, and whether the calendar already has it.
 *
 * Both run with the Claude key saved for weather quips. Claude is told to leave out orders,
 * deliveries, gifts and surprises; the plugin's never-show words drop those before any call.
 */
import Anthropic from '@anthropic-ai/sdk';
import type { Person } from '@mantel/shared';

export const READ_MODEL = 'claude-sonnet-5-5';
export const TRIAGE_MODEL = 'claude-haiku-5-5';

export type NoticeKind = 'event' | 'deadline' | 'bring' | 'change' | 'info';
const KINDS: NoticeKind[] = ['event', 'deadline', 'bring', 'change', 'info'];

/** One thing read from a message, before the plugin stores it. */
export interface ReadNotice {
  title: string;
  kind: NoticeKind;
  /** YYYY-MM-DD, or null when the message gives no date. */
  date: string | null;
  endDate: string | null;
  /** HH:MM, 24-hour. */
  start: string | null;
  end: string | null;
  location: string | null;
  personIds: string[];
  /** A short useful detail: what to wear, what it costs. */
  detail: string | null;
  /** Claude found it on the calendar already. */
  onCalendar: boolean;
}

export interface ReadResult {
  /** Not about the family's plans (an advert, an order, a gift, work mail). */
  skip: boolean;
  /** Who it is from, in a few words: "Lincoln Elementary", "Coach Dana". */
  source: string;
  notices: ReadNotice[];
}

export interface MessageForClaude {
  from: string;
  fromName?: string | undefined;
  subject: string;
  /** When it arrived, so "this Friday" is read from the right week. */
  date: string | null;
  text: string;
  pdfs: Array<{ name: string | null; base64: string }>;
}

export interface CalendarLine {
  date: string;
  time: string | null;
  title: string;
  people: string[];
}

export interface ReadContext {
  apiKey: string;
  today: string;
  weekday: string;
  timeZone: string;
  people: Pick<Person, 'id' | 'name'>[];
  calendar: CalendarLine[];
  client?: Pick<Anthropic, 'beta'>;
  fetch?: typeof fetch;
}

export class HeadsUpError extends Error {}

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['skip', 'source', 'notices'],
  properties: {
    skip: {
      type: 'boolean',
      description:
        'True when the message is not about the family’s plans: adverts, shopping, orders, deliveries, gifts, surprises, bills, banking, work, or personal mail between adults.',
    },
    source: {
      type: 'string',
      description: 'Who it is from in a few words, like "Lincoln Elementary" or "Coach Dana".',
    },
    notices: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: [
          'title',
          'kind',
          'date',
          'endDate',
          'start',
          'end',
          'location',
          'people',
          'detail',
          'onCalendar',
        ],
        properties: {
          title: {
            type: 'string',
            description:
              'Short, the way a parent would say it: "Picture day", "Zoo trip form due".',
          },
          kind: {
            type: 'string',
            enum: KINDS,
            description:
              'event: something on a day. deadline: a form, payment or sign-up due. bring: something to bring or wear. change: a time or place that moved, or a cancellation. info: worth knowing, no date.',
          },
          date: { type: 'string', description: 'YYYY-MM-DD, or empty when there is no date' },
          endDate: {
            type: 'string',
            description: 'YYYY-MM-DD last day when it spans days, or empty',
          },
          start: { type: 'string', description: 'HH:MM 24-hour, or empty' },
          end: { type: 'string', description: 'HH:MM 24-hour, or empty' },
          location: { type: 'string', description: 'Place, or empty' },
          people: {
            type: 'array',
            items: { type: 'string' },
            description: 'Ids of the family members it is for, from the list given; may be empty',
          },
          detail: {
            type: 'string',
            description: 'One short useful detail (wear the blue shirt, $12), or empty',
          },
          onCalendar: {
            type: 'boolean',
            description:
              'True when the calendar given already has this on that day, even under another title. False for a change the calendar does not show yet.',
          },
        },
      },
    },
  },
} as const;

export function readPrompt(c: Omit<ReadContext, 'apiKey' | 'client' | 'fetch'>): string {
  const cal = c.calendar
    .slice(0, 200)
    .map(
      (e) =>
        `${e.date}${e.time ? ` ${e.time}` : ''} ${e.title}${e.people.length ? ` (${e.people.join(', ')})` : ''}`,
    )
    .join('\n');
  return [
    'You help a family not miss things. You read one email the family received and pick out what belongs on the family wall: school and activity events, practices, games, rehearsals, schedule changes and cancellations, closures, forms and payments that are due, sign-ups, things to bring or wear.',
    'Leave out anything private or not about the family’s plans: shopping, orders, shipping and deliveries, gifts and surprises for anyone, bills, banking, work, adverts, and messages between adults about each other. When the whole message is like that, set skip to true and return no notices. A gift or surprise must never appear, even when it names a family member.',
    'Ignore signatures, footers, unsubscribe text and quoted older replies.',
    `Today is ${c.weekday} ${c.today} (time zone ${c.timeZone}). Read dates as the sender meant them from when the message was sent; a date without a year is the next time it occurs. Never invent a date or time. Leave out things that are already over.`,
    `Family members (id: name): ${c.people.map((p) => `${p.id}: ${p.name}`).join('; ') || 'none set up'}. Put an id in people only when the message names them or is clearly about them (their class, their team).`,
    'Compare each thing with the calendar below. onCalendar is true when it is already there on that day, even under another title ("Soccer" for "U10 practice"). A change (practice moved to 6 PM) is onCalendar false unless the calendar already shows the new time.',
    'At most 8 notices; prefer the ones a parent would be upset to miss. A newsletter with nothing to act on gives none.',
    `The family calendar for the next weeks:\n${cal || '(empty)'}`,
  ].join('\n');
}

const blank = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Claude's JSON made safe: each notice checked on its own, bad ones dropped. */
export function cleanRead(raw: unknown, people: Pick<Person, 'id'>[]): ReadResult {
  const r = (raw ?? {}) as Record<string, unknown>;
  const ids = new Set(people.map((p) => p.id));
  const notices = (Array.isArray(r.notices) ? r.notices : []).flatMap((x): ReadNotice[] => {
    const n = (x ?? {}) as Record<string, unknown>;
    const title = blank(n.title)?.slice(0, 120);
    if (!title) return [];
    const kind = KINDS.includes(n.kind as NoticeKind) ? (n.kind as NoticeKind) : 'info';
    const date = blank(n.date);
    const endDate = blank(n.endDate);
    const start = blank(n.start);
    const end = blank(n.end);
    return [
      {
        title,
        kind,
        date: date && DATE.test(date) ? date : null,
        endDate: endDate && DATE.test(endDate) && date && endDate > date ? endDate : null,
        start: start && TIME.test(start) ? start : null,
        end: end && TIME.test(end) ? end : null,
        location: blank(n.location)?.slice(0, 200) ?? null,
        personIds: Array.isArray(n.people)
          ? (n.people as unknown[]).filter((p): p is string => typeof p === 'string' && ids.has(p))
          : [],
        detail: blank(n.detail)?.slice(0, 160) ?? null,
        onCalendar: n.onCalendar === true,
      },
    ];
  });
  const skip = r.skip === true;
  return {
    skip,
    source: blank(r.source)?.slice(0, 60) ?? '',
    notices: skip ? [] : notices.slice(0, 8),
  };
}

const client = (c: Pick<ReadContext, 'apiKey' | 'client' | 'fetch'>) =>
  c.client ?? new Anthropic({ apiKey: c.apiKey, maxRetries: 1, timeout: 90_000, fetch: c.fetch });

function why(err: unknown): HeadsUpError {
  if (err instanceof Anthropic.AuthenticationError)
    return new HeadsUpError('Claude refused the key. Copy it again in Settings › Weather quips.');
  if (err instanceof Anthropic.RateLimitError)
    return new HeadsUpError('Claude is busy right now. Mantel tries again at the next check.');
  if (err instanceof Anthropic.APIError)
    return new HeadsUpError(`Claude answered with an error (${err.status ?? 'no status'}).`);
  return new HeadsUpError('Could not reach Claude. Check the internet connection.');
}

const textOf = (content: Array<{ type: string }>) =>
  content
    .filter((b): b is { type: 'text'; text: string } => b.type === 'text')
    .map((b) => b.text)
    .join('');

export async function readMessage(m: MessageForClaude, c: ReadContext): Promise<ReadResult> {
  const head = [
    `From: ${m.fromName ? `${m.fromName} <${m.from}>` : m.from}`,
    `Subject: ${m.subject || '(none)'}`,
    m.date ? `Sent: ${m.date}` : '',
  ]
    .filter(Boolean)
    .join('\n');
  const content = [
    ...m.pdfs.slice(0, 3).map((p) => ({
      type: 'document' as const,
      source: { type: 'base64' as const, media_type: 'application/pdf' as const, data: p.base64 },
      ...(p.name ? { title: p.name } : {}),
    })),
    { type: 'text' as const, text: `${head}\n\n${m.text.trim().slice(0, 20_000)}` },
  ];
  let response;
  try {
    response = await client(c).beta.messages.create({
      model: READ_MODEL,
      max_tokens: 8000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'medium', format: { type: 'json_schema', schema: SCHEMA } },
      system: readPrompt(c),
      messages: [{ role: 'user', content }],
    });
  } catch (err) {
    throw why(err);
  }
  if (response.stop_reason === 'refusal') return { skip: true, source: '', notices: [] };
  try {
    return cleanRead(JSON.parse(textOf(response.content)), c.people);
  } catch {
    throw new HeadsUpError('Claude answered in a way Mantel could not read.');
  }
}

/* ---------- whole-inbox triage ---------- */

export interface TriageItem {
  id: string;
  from: string;
  subject: string;
  /** The first few hundred characters of the text. */
  snippet: string;
}

const TRIAGE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['keep'],
  properties: {
    keep: {
      type: 'array',
      items: { type: 'string' },
      description: 'The ids of the messages about the family’s plans',
    },
  },
} as const;

export function triagePrompt(people: Pick<Person, 'name'>[]): string {
  return [
    'You sort a parent’s new email. For each message you see the sender, subject and first lines.',
    `Keep the messages that are about the family’s plans: school, teachers, classes, activities, sports teams, coaches, clubs, lessons, camps, sign-ups, carpools, birthday party invitations for the kids, appointments for the family, closures and schedule changes. Family: ${people.map((p) => p.name).join(', ') || 'not named'}.`,
    'Leave out everything else: shopping, orders, shipping and deliveries, gifts and surprises for anyone, bills, banking, receipts, newsletters from shops, adverts, social media, work, and personal mail between adults.',
    'When unsure whether a school or activity message matters, keep it. When unsure whether something is a gift or an order, leave it out.',
  ].join('\n');
}

export async function triage(
  items: TriageItem[],
  c: Pick<ReadContext, 'apiKey' | 'client' | 'fetch' | 'people'>,
): Promise<Set<string>> {
  if (!items.length) return new Set();
  const list = items
    .map(
      (i) =>
        `<message id="${i.id}">\nFrom: ${i.from}\nSubject: ${i.subject}\n${i.snippet.replace(/\s+/g, ' ').slice(0, 400)}\n</message>`,
    )
    .join('\n');
  let response;
  try {
    response = await client(c).beta.messages.create({
      model: TRIAGE_MODEL,
      max_tokens: 2000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { format: { type: 'json_schema', schema: TRIAGE_SCHEMA } },
      system: triagePrompt(c.people),
      messages: [{ role: 'user', content: list }],
    });
  } catch (err) {
    throw why(err);
  }
  if (response.stop_reason === 'refusal') return new Set();
  try {
    const raw = JSON.parse(textOf(response.content)) as { keep?: unknown };
    const ids = new Set(items.map((i) => i.id));
    return new Set(
      (Array.isArray(raw.keep) ? raw.keep : []).filter(
        (k): k is string => typeof k === 'string' && ids.has(k),
      ),
    );
  } catch {
    throw new HeadsUpError('Claude answered in a way Mantel could not read.');
  }
}
