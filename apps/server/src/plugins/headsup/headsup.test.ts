import {
  DigestNotice,
  PluginBlocks,
  type CalendarEvent,
  type IntegrationConfig,
  type Settings,
  type WsEventInput,
} from '@mantel/shared';
import { HEADSUP_NEVER_SHOW, settings as settingsFixture } from '@mantel/shared/fixtures';
import { describe, expect, it, vi } from 'vitest';
import { openDb } from '../../db/index.js';
import type { CalendarProvider, ProviderContext } from '../../providers/types.js';
import { memoryMailbox, type MailMessage, type MailboxOptions } from '../mailin/mailbox.js';
import {
  dayLabel,
  headsupConnection,
  headsupPlugin,
  neverShowHit,
  neverShowList,
  onCalendarNow,
  showNotice,
  type Notice,
} from './index.js';
import { cleanRead, type MessageForClaude, type ReadResult } from './read.js';

const people = [
  { id: 'jay', name: 'Jay', initial: 'J', color: '#336699', calendarIds: [] },
  { id: 'bianca', name: 'Bianca', initial: 'B', color: '#993366', calendarIds: [] },
];
// Saturday 5 December 2026, 9 AM in Detroit.
const NOW = new Date('2026-12-05T14:00:00Z');

const mail = (uid: number, from: string, subject: string, text = 'Hello'): MailMessage => ({
  uid,
  messageId: `<m${uid}@example.com>`,
  from,
  subject,
  date: new Date(NOW.getTime() - uid * 3_600_000),
  text,
  html: null,
  attachments: [],
});

const notice = (over: Partial<Notice> = {}): Notice => ({
  id: 'n1',
  messageId: '<m1@example.com>',
  source: 'Lincoln Elementary',
  subject: 'Picture day',
  receivedAt: NOW.toISOString(),
  status: 'open',
  title: 'Picture day',
  kind: 'event',
  date: '2026-12-10',
  endDate: null,
  start: null,
  end: null,
  location: null,
  personIds: ['bianca'],
  detail: null,
  onCalendar: false,
  ...over,
});

function fakeCalendar(events: Array<Partial<CalendarEvent>>) {
  const list = events.map(
    (e, i): CalendarEvent =>
      ({
        id: `e${i}`,
        calendarId: 'cal-family',
        title: 'Event',
        start: '2026-12-06T17:30:00-05:00',
        end: '2026-12-06T18:30:00-05:00',
        allDay: false,
        personIds: [],
        ...e,
      }) as CalendarEvent,
  );
  const quickAdd = vi.fn(async (req: { title: string; start: string; end: string }) => {
    const event = { ...list[0]!, id: 'new', title: req.title, start: req.start, end: req.end };
    list.push(event);
    return { event };
  });
  const cal = {
    events: async () => ({ events: list }),
    calendars: async () => [],
    quickAdd,
    updateEvent: vi.fn(async () => ({ event: list[0]! })),
  } as unknown as CalendarProvider;
  return { cal, quickAdd };
}

function setup(opts: {
  messages: MailMessage[];
  read: (m: MessageForClaude) => ReadResult;
  config?: IntegrationConfig;
  calendar?: CalendarProvider;
  key?: string;
}) {
  const events: WsEventInput[] = [];
  const settings = { ...settingsFixture(), people, timezone: 'America/Detroit' } as Settings;
  const ctx = {
    db: openDb(':memory:'),
    emit: (e: WsEventInput) => events.push(e),
    now: () => NOW,
    settings: () => settings,
    markSynced: () => {},
    integration: (id: string) => ({
      enabled: true,
      config: {},
      secrets: id === 'quips' && opts.key !== '' ? { claudeApiKey: opts.key ?? 'sk-test' } : {},
    }),
  } as unknown as ProviderContext;
  const opened: MailboxOptions[] = [];
  const box = memoryMailbox(opts.messages);
  const read = vi.fn(async (m: MessageForClaude) => opts.read(m));
  const triage = vi.fn(async (items: Array<{ id: string; subject: string }>) => {
    return new Set(items.filter((i) => /school|practice/i.test(i.subject)).map((i) => i.id));
  });
  const plugin = headsupPlugin({
    open: async (o) => {
      opened.push(o);
      return box(o);
    },
    read,
    triage,
    calendar: () => opts.calendar,
  });
  plugin.start(ctx);
  void plugin.apply(
    { address: 'jay@gmail.com', ...(opts.config ?? {}) },
    { appPassword: 'abcd efgh' },
  );
  const card = async () => PluginBlocks.parse(await plugin.blocks!('card'));
  const refresh = () => plugin.action!('refresh', {});
  return { plugin, events, opened, read, triage, card, refresh };
}

describe('never-show words', () => {
  const words = neverShowList(HEADSUP_NEVER_SHOW);
  it('drops orders, deliveries and gifts by sender or subject', () => {
    expect(neverShowHit({ from: 'ship@shop.com', subject: 'Your order has shipped' }, words)).toBe(
      'your order',
    );
    expect(neverShowHit({ from: 'a@b.com', subject: 'Gifts for Sam’s birthday' }, words)).toBe(
      'gift',
    );
    expect(neverShowHit({ from: 'orders@amazon.com', subject: 'Hello' }, words)).toBe('amazon');
  });
  it('keeps school mail that only looks similar', () => {
    expect(
      neverShowHit({ from: 'office@school.org', subject: 'Order your school pictures' }, words),
    ).toBeNull();
    expect(
      neverShowHit({ from: 'coach@club.org', subject: 'Practice in order of age groups' }, words),
    ).toBeNull();
  });
});

describe('checking the calendar', () => {
  const cal = [{ date: '2026-12-10', time: null, title: 'Bianca school photos picture' }];
  it('finds the same thing under another title on that day', () => {
    expect(onCalendarNow(notice(), cal, ['Bianca'])).toBe(true);
    expect(onCalendarNow(notice({ date: '2026-12-11' }), cal, ['Bianca'])).toBe(false);
  });
  it('does not match on a name alone', () => {
    expect(onCalendarNow(notice({ title: 'Bianca dentist' }), cal, ['Bianca'])).toBe(false);
  });
  it('counts a change only when the calendar has the new time', () => {
    const practice = [{ date: '2026-12-06', time: '17:30', title: 'Soccer practice' }];
    const moved = notice({
      title: 'Soccer practice moved to 6 PM',
      kind: 'change',
      date: '2026-12-06',
      start: '18:00',
    });
    expect(onCalendarNow(moved, practice, [])).toBe(false);
    expect(onCalendarNow(moved, [{ ...practice[0]!, time: '18:00' }], [])).toBe(true);
  });
});

describe('showing a notice', () => {
  const nameOf = (id: string) => people.find((p) => p.id === id)?.name;
  it('names who it is for, when, and who sent it', () => {
    const s = showNotice(notice(), '2026-12-05', nameOf);
    expect(s.text).toBe('Bianca: Picture day');
    expect(s.sub).toBe('Thursday · from Lincoln Elementary');
  });
  it('says when a deadline is due and warns when it is close', () => {
    const s = showNotice(
      notice({
        kind: 'deadline',
        title: 'Zoo trip form',
        date: '2026-12-06',
        detail: '$12',
        source: 'Ms. Park',
      }),
      '2026-12-05',
      nameOf,
    );
    expect(s.sub).toBe('Due tomorrow · $12 · from Ms. Park');
    expect(s.warn).toBe(true);
  });
  it('day words', () => {
    expect(dayLabel('2026-12-05', '2026-12-05')).toBe('Today');
    expect(dayLabel('2026-12-15', '2026-12-05')).toBe('Tue, Dec 15');
  });
});

describe('Claude’s answer', () => {
  it('drops bad dates, unknown people, and everything when it says skip', () => {
    const r = cleanRead(
      {
        skip: false,
        source: 'Coach',
        notices: [
          { title: 'Game', kind: 'event', date: 'Friday', start: '25:00', people: ['bianca', 'x'] },
          { title: '', kind: 'event' },
        ],
      },
      people,
    );
    expect(r.notices).toHaveLength(1);
    expect(r.notices[0]).toMatchObject({ date: null, start: null, personIds: ['bianca'] });
    expect(cleanRead({ skip: true, notices: [{ title: 'Gift' }] }, people).notices).toEqual([]);
  });
});

describe('Family heads-up plugin', () => {
  const picture: ReadResult = {
    skip: false,
    source: 'Lincoln Elementary',
    notices: [
      { ...notice(), title: 'Picture day', date: '2026-12-10' },
      { ...notice(), title: 'Soccer practice', date: '2026-12-06', kind: 'event' },
    ],
  };
  const reader = (m: MessageForClaude): ReadResult =>
    /picture/i.test(m.subject) ? picture : { skip: true, source: '', notices: [] };

  it('opens only the label, read-only, and never the inbox by default', () => {
    expect(headsupConnection({ address: 'a@gmail.com' }, { appPassword: 'x' })).toMatchObject({
      host: 'imap.gmail.com',
      folder: 'Mantel',
      readOnly: true,
    });
    expect(
      headsupConnection({ address: 'a@gmail.com', mode: 'inbox' }, { appPassword: 'x' }),
    ).toMatchObject({ folder: 'INBOX', readOnly: true });
  });

  it('reads each message once, skips never-show mail before Claude, and shows what is missing', async () => {
    const { cal } = fakeCalendar([
      { title: 'Bianca soccer practice', personIds: ['bianca'] },
      { title: 'Piano', start: '2026-12-08T16:00:00-05:00', end: '2026-12-08T17:00:00-05:00' },
    ]);
    const t = setup({
      messages: [
        mail(1, 'office@lincoln.org', 'Picture day next week'),
        mail(2, 'ship@shop.com', 'Your order has shipped: a gift for Sam'),
      ],
      read: reader,
      calendar: cal,
    });
    expect(await t.refresh()).toMatchObject({ message: 'Found 2 new things.' });
    expect(t.opened[0]).toMatchObject({ folder: 'Mantel', readOnly: true });
    expect(t.read).toHaveBeenCalledTimes(1);
    expect(t.read.mock.calls[0]![0].subject).toBe('Picture day next week');

    const card = await t.card();
    const missing = card.lines.filter((l) => l.section === 'Not on the calendar');
    // Soccer practice is on the calendar already under another title.
    expect(missing.map((l) => l.text)).toEqual(['Bianca: Picture day']);
    expect(missing[0]!.actions.map((a) => a.name)).toEqual(['add', 'done']);
    const coming = card.lines.filter((l) => l.section === 'Coming up');
    expect(coming.map((l) => l.text)).toEqual(['Bianca · Bianca soccer practice', 'Piano']);
    expect(coming[1]!.sub).toBe('Tuesday · 4 PM');
    expect(JSON.stringify(card)).not.toMatch(/gift|order/i);

    // The next check reads nothing again.
    expect(await t.refresh()).toMatchObject({ message: 'Nothing new.' });
    expect(t.read).toHaveBeenCalledTimes(1);
  });

  it('whole-inbox mode sorts first and reads only family mail in full', async () => {
    const t = setup({
      messages: [
        mail(1, 'office@lincoln.org', 'School picture day'),
        mail(2, 'news@bank.com', 'Your statement'),
      ],
      read: () => picture,
      config: { mode: 'inbox' },
    });
    await t.refresh();
    expect(t.opened[0]).toMatchObject({ folder: 'INBOX', readOnly: true });
    expect(t.triage).toHaveBeenCalledTimes(1);
    expect(t.read).toHaveBeenCalledTimes(1);
    expect(t.read.mock.calls[0]![0].subject).toBe('School picture day');
  });

  it('waits for a Claude key without marking mail as read', async () => {
    const t = setup({
      messages: [mail(1, 'office@lincoln.org', 'Picture day')],
      read: reader,
      key: '',
    });
    await t.refresh();
    expect(t.read).not.toHaveBeenCalled();
    expect((await t.card()).footer).toMatch(/Claude key/);
    expect(t.plugin.status().state).toBe('error');
  });

  it('Add puts it on the calendar and takes it off the list; Done just takes it off', async () => {
    const { cal, quickAdd } = fakeCalendar([]);
    const t = setup({
      messages: [mail(1, 'office@lincoln.org', 'Picture day')],
      read: reader,
      calendar: cal,
    });
    await t.refresh();
    let card = await t.card();
    const [first, second] = card.lines.filter((l) => l.section === 'Not on the calendar');
    expect(await t.plugin.action!('add', { id: first!.id! })).toMatchObject({ ok: true });
    expect(quickAdd).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Bianca: Soccer practice',
        allDay: true,
        personIds: ['bianca'],
        start: '2026-12-06T00:00:00-05:00',
      }),
    );
    await t.plugin.action!('done', { id: second!.id! });
    card = await t.card();
    expect(card.lines.filter((l) => l.section === 'Not on the calendar')).toEqual([]);
  });

  it('gives the digest its lines, with who they are for', async () => {
    const t = setup({ messages: [mail(1, 'office@lincoln.org', 'Picture day')], read: reader });
    await t.refresh();
    const lines = (await t.plugin.digest!('jay')).map((n) => DigestNotice.parse(n));
    expect(lines.map((l) => l.text)).toEqual(['Bianca: Soccer practice', 'Bianca: Picture day']);
    expect(lines[0]).toMatchObject({
      personIds: ['bianca'],
      sub: 'Tomorrow · from Lincoln Elementary',
    });
  });

  it('runs in mock mode with sample mail and drops the gift order', async () => {
    const plugin = headsupPlugin({ mock: true });
    const ctx = {
      db: openDb(':memory:'),
      emit: () => {},
      now: () => NOW,
      settings: () => ({ ...settingsFixture(), timezone: 'America/Detroit' }) as Settings,
      markSynced: () => {},
    } as unknown as ProviderContext;
    plugin.start(ctx);
    void plugin.apply({}, {});
    await plugin.action!('refresh', {});
    const card = PluginBlocks.parse(await plugin.blocks!('card'));
    const text = card.lines.map((l) => `${l.text} ${l.sub ?? ''}`).join('\n');
    expect(text).toMatch(/Picture day/);
    expect(text).toMatch(/permission slip/i);
    expect(text).not.toMatch(/necklace|gift|boots/i);
  });
});

describe('memoryMailbox.recent', () => {
  it('skips known and old messages, newest first', async () => {
    const box = await memoryMailbox([
      mail(1, 'a@b.com', 'one'),
      mail(2, 'a@b.com', 'two'),
      { ...mail(3, 'a@b.com', 'old'), date: new Date('2026-01-01') },
    ])({ host: '', port: 993, user: '', pass: '', folder: 'x' });
    const got = await box.recent(new Date('2026-12-01'), 10, (id) => id === '<m1@example.com>');
    expect(got.map((m) => m.subject)).toEqual(['two']);
  });
});
