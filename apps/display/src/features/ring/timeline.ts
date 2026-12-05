/** The timeline's arithmetic: where a moment sits on the scrolling day strip, and back. */
import type { RingEvent } from '@mantel/shared';

/** Four pixels a minute: an hour is 240 px, so the strip shows about four hours at once. */
export const PX_PER_MS = 4 / 60_000;
export const DAY_MS = 86_400_000;
/** One clip fetched from Ring at a time; the next follows on when it ends. */
export const CLIP_MS = 60_000;

export function startOfDay(t: number): number {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** The strip is padded by half the window on each side, so the centre line can reach midnight. */
export const scrollFor = (t: number, dayStart: number) => Math.max(0, (t - dayStart) * PX_PER_MS);
export const timeAt = (scrollLeft: number, dayStart: number) => dayStart + scrollLeft / PX_PER_MS;

/** Today first, then each day back, as far as the history goes. */
export function dayList(now: number, days: number): number[] {
  const today = startOfDay(now);
  return Array.from({ length: Math.max(1, days) }, (_, i) => {
    const d = new Date(today);
    d.setDate(d.getDate() - i);
    return d.getTime();
  });
}

export function dayLabel(day: number, now: number): string {
  const today = startOfDay(now);
  if (day === today) return 'Today';
  const y = new Date(today);
  y.setDate(y.getDate() - 1);
  if (day === y.getTime()) return 'Yesterday';
  const d = new Date(day);
  return `${d.toLocaleDateString([], { weekday: 'short' })} ${d.getDate()}`;
}

export const clock = (t: number, seconds = false) =>
  new Date(t).toLocaleTimeString([], {
    hour: 'numeric',
    minute: '2-digit',
    ...(seconds ? { second: '2-digit' } : {}),
  });

/** The event just before `t` (back) or just after it (forward), skipping one within 3 s. */
export function nearestEvent(events: RingEvent[], t: number, dir: -1 | 1): RingEvent | null {
  const margin = 3000;
  if (dir < 0) {
    for (let i = events.length - 1; i >= 0; i--) if (events[i]!.at < t - margin) return events[i]!;
    return null;
  }
  for (const e of events) if (e.at > t + margin) return e;
  return null;
}

/** Where to start when jumping to an event: a few seconds before it. */
export const LEAD_MS = 5000;

export function eventLabel(e: RingEvent): string {
  if (e.kind === 'ring') return 'Doorbell';
  if (e.kind === 'motion')
    return e.subType ? `${e.subType[0]!.toUpperCase()}${e.subType.slice(1)}` : 'Motion';
  return 'Event';
}
