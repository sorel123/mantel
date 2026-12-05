import { describe, expect, it } from 'vitest';
import {
  parseBirthday,
  parseClosures,
  parseHabit,
  parseMenu,
  parsePets,
  readRows,
  rowProblem,
  writeRows,
  entries,
} from './plugin-setup.js';

describe('setup rows', () => {
  it('reads and writes birthdays, keeping what it cannot read', () => {
    const text = 'Mia 2015-03-14; Grandma 03-02; Mom and Dad anniversary 2010-06-12; Leo sometime';
    const { rows, unread } = readRows('birthdays', text);
    expect(rows).toEqual([
      { name: 'Mia', month: 3, day: 14, year: 2015, anniversary: false },
      { name: 'Grandma', month: 3, day: 2, year: null, anniversary: false },
      { name: 'Mom and Dad', month: 6, day: 12, year: 2010, anniversary: true },
    ]);
    expect(unread).toEqual(['Leo sometime']);
    const out = writeRows('birthdays', rows, unread);
    expect(out).toBe(
      'Mia 2015-03-14; Grandma 03-02; Mom and Dad anniversary 2010-06-12; Leo sometime',
    );
    expect(entries(out).slice(0, 3).map(parseBirthday)).toEqual([
      { name: 'Mia', month: 3, day: 14, year: 2015, kind: 'birthday' },
      { name: 'Grandma', month: 3, day: 2, year: null, kind: 'birthday' },
      { name: 'Mom and Dad', month: 6, day: 12, year: 2010, kind: 'anniversary' },
    ]);
  });

  it('leaves out rows that are not finished, and says why', () => {
    const half = { name: 'Ava', month: 2, day: 0, year: null, anniversary: false };
    expect(rowProblem('birthdays', half)).toBe('Pick the month and day.');
    expect(rowProblem('birthdays', { ...half, day: 30 })).toBe('That month has fewer days.');
    expect(writeRows('birthdays', [half])).toBe('');
  });

  it('reads and writes pets with times', () => {
    const text = 'Biscuit: breakfast 7:30, dinner 5:30 pm, walk; Luna: meds 20:00';
    const { rows } = readRows('pets', text);
    expect(rows).toEqual([
      {
        pet: 'Biscuit',
        jobs: [
          { label: 'Breakfast', time: '07:30' },
          { label: 'Dinner', time: '17:30' },
          { label: 'Walk', time: '' },
        ],
      },
      { pet: 'Luna', jobs: [{ label: 'Meds', time: '20:00' }] },
    ]);
    const out = writeRows('pets', rows);
    expect(out).toBe('Biscuit: Breakfast 7:30, Dinner 17:30, Walk; Luna: Meds 20:00');
    expect(parsePets(out)).toEqual(parsePets(text));
  });

  it('strips characters that would split a pet entry', () => {
    const out = writeRows('pets', [
      { pet: 'Mr: Whiskers', jobs: [{ label: 'feed, now', time: '' }] },
    ]);
    expect(parsePets(out)).toEqual([
      { key: 'mr-whiskers/feed-now', pet: 'Mr Whiskers', label: 'Feed now', minutes: null },
    ]);
  });

  it('reads and writes habits in days, weeks and months', () => {
    const text =
      'Water the plants every 5 days; Vitamins daily for Jay; Furnace filter every 3 months; Sheets every 2 weeks';
    const { rows } = readRows('habits', text);
    expect(rows).toEqual([
      { name: 'Water the plants', every: 5, unit: 'days', person: '' },
      { name: 'Vitamins', every: 1, unit: 'days', person: 'Jay' },
      { name: 'Furnace filter', every: 3, unit: 'months', person: '' },
      { name: 'Sheets', every: 2, unit: 'weeks', person: '' },
    ]);
    const out = writeRows('habits', rows);
    expect(entries(out).map(parseHabit)).toEqual(entries(text).map(parseHabit));
    // A lower-case person is capitalised so the parser sees it.
    const mine = writeRows('habits', [{ name: 'Floss', every: 1, unit: 'days', person: 'mia' }]);
    expect(parseHabit(mine)).toMatchObject({ name: 'Floss', every: 1, person: 'Mia' });
  });

  it('reads a weekly menu as Monday to Friday and writes it back', () => {
    const { rows } = readRows('weekMenu', 'Mon: Pizza; Wed: Tacos; Sat: Pancakes');
    expect(rows.map((r) => r.day)).toEqual([1, 2, 3, 4, 5, 6]);
    const out = writeRows('weekMenu', rows);
    expect(out).toBe('Mon: Pizza; Wed: Tacos; Sat: Pancakes');
    expect([...parseMenu(out).entries()]).toEqual([
      [1, 'Pizza'],
      [3, 'Tacos'],
      [6, 'Pancakes'],
    ]);
  });

  it('reads and writes no-school days and ranges', () => {
    const text = '2026-11-26 Thanksgiving; 2026-12-21..2027-01-01 Winter break; 2027-01-18';
    const { rows } = readRows('closures', text);
    expect(rows).toEqual([
      { from: '2026-11-26', to: '', name: 'Thanksgiving' },
      { from: '2026-12-21', to: '2027-01-01', name: 'Winter break' },
      { from: '2027-01-18', to: '', name: '' },
    ]);
    const out = writeRows('closures', rows);
    expect(out).toBe(text);
    expect(parseClosures(out)).toEqual(parseClosures(text));
    expect(rowProblem('closures', { from: '2027-01-02', to: '2027-01-01', name: '' })).toBe(
      'The last day is before the first.',
    );
  });
});
