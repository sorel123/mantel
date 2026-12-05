import { describe, expect, it } from 'vitest';
import { ringDeviceFor } from './store';
import {
  PX_PER_MS,
  dayList,
  eventLabel,
  nearestEvent,
  scrollFor,
  startOfDay,
  timeAt,
} from './timeline';
import type { RingEvent, RingStatusResponse } from '@mantel/shared';

const status: RingStatusResponse = {
  configured: true,
  linked: true,
  account: null,
  devices: [
    { id: 'd1', name: 'Front Door', kind: 'doorbell', battery: false, online: true },
    { id: 'd2', name: 'Back Yard', kind: 'camera', battery: true, online: true },
  ],
  liveVia: 'homeassistant',
  days: 7,
  problem: null,
};

describe('Ring timeline', () => {
  it('finds the Ring camera behind a Home Assistant camera by name', () => {
    expect(
      ringDeviceFor(status, { id: 'camera.front_door_live_view', name: 'Front door' })?.id,
    ).toBe('d1');
    expect(
      ringDeviceFor(status, { id: 'camera.backyard_live_view', name: 'Backyard Live view' })?.id,
    ).toBe('d2');
    expect(ringDeviceFor(status, { id: 'camera.garage', name: 'Garage' })).toBeNull();
    expect(ringDeviceFor({ ...status, linked: false }, { id: 'x', name: 'Front door' })).toBeNull();
  });

  it('maps a moment to the strip and back', () => {
    const day = startOfDay(Date.now());
    const t = day + 13 * 3_600_000 + 25 * 60_000;
    expect(Math.round(timeAt(scrollFor(t, day), day))).toBe(t);
    expect(scrollFor(day + 3_600_000, day)).toBe(3_600_000 * PX_PER_MS);
    expect(dayList(Date.now(), 3)).toHaveLength(3);
    expect(dayList(Date.now(), 3)[0]).toBe(day);
  });

  it('steps to the event before or after the cursor', () => {
    const ev = (at: number, kind: RingEvent['kind'] = 'motion'): RingEvent => ({
      id: String(at),
      deviceId: 'd1',
      kind,
      subType: null,
      at,
    });
    const list = [ev(1000), ev(60_000, 'ring'), ev(120_000)];
    expect(nearestEvent(list, 60_000, -1)?.at).toBe(1000);
    expect(nearestEvent(list, 60_000, 1)?.at).toBe(120_000);
    expect(nearestEvent(list, 0, -1)).toBeNull();
    expect(eventLabel(list[1]!)).toBe('Doorbell');
    expect(eventLabel({ ...list[0]!, subType: 'human' })).toBe('Human');
  });
});
