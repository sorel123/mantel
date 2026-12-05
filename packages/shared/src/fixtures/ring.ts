/** Ring developer API samples: two cameras and a day of motion and rings, for mock mode. */
import type { RingDevice, RingEvent, RingStatusResponse } from '../ring.js';

export const ringDevices: RingDevice[] = [
  { id: 'ring-front-door', name: 'Front door', kind: 'doorbell', battery: false, online: true },
  { id: 'ring-driveway', name: 'Driveway', kind: 'camera', battery: false, online: true },
  { id: 'ring-backyard', name: 'Backyard', kind: 'camera', battery: true, online: true },
];

export function ringStatus(): RingStatusResponse {
  return {
    configured: true,
    linked: true,
    account: 'j***@example.com',
    devices: ringDevices,
    liveVia: 'homeassistant',
    days: 7,
    problem: null,
  };
}

/** A believable day: a few rings at the door, motion through the day, quiet at night. */
export function ringEvents(deviceId: string, from: number, to: number): RingEvent[] {
  const out: RingEvent[] = [];
  const hour = 3_600_000;
  // Fixed offsets within each day so screenshots are stable.
  const pattern: [number, RingEvent['kind'], string | null][] = [
    [7.4, 'motion', 'human'],
    [8.1, 'motion', 'vehicle'],
    [8.15, 'motion', 'human'],
    [11.6, 'ring', null],
    [11.62, 'motion', 'human'],
    [13.2, 'motion', 'package'],
    [15.5, 'motion', 'human'],
    [16.05, 'ring', null],
    [17.9, 'motion', 'vehicle'],
    [18.3, 'motion', 'human'],
    [21.7, 'motion', null],
  ];
  const seed = deviceId.length % 3;
  const day0 = new Date(from);
  day0.setHours(0, 0, 0, 0);
  for (let d = day0.getTime(); d < to; d += 24 * hour) {
    pattern.forEach(([h, kind, subType], i) => {
      if (kind === 'ring' && deviceId !== 'ring-front-door') return;
      if ((i + seed) % 4 === 3) return;
      const at = d + Math.round((h + seed * 0.37) * hour);
      if (at < from || at > to) return;
      out.push({ id: `${deviceId}-${at}`, deviceId, kind, subType, at });
    });
  }
  return out.sort((a, b) => a.at - b.at);
}
