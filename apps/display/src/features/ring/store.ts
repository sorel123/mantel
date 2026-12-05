/**
 * Ring developer API on the wall: whether Ring is linked and which cameras it has (shared by
 * the live view, the Home cameras card and the timeline), plus the timeline's open state.
 */
import { routeUrl, type RingDevice, type RingStatusResponse } from '@mantel/shared';
import { useSyncExternalStore } from 'react';
import { api, getStoredKey } from '../../lib/api';
import { onServerEvent } from '../../lib/events';

type Listener = () => void;

let status: RingStatusResponse | null = null;
let loading: Promise<void> | null = null;
let subscribed = false;
const statusListeners = new Set<Listener>();

async function load() {
  try {
    status = await api.call('ringStatus', {});
  } catch {
    status = null;
  }
  statusListeners.forEach((l) => l());
}

function ensure() {
  if (!subscribed) {
    subscribed = true;
    onServerEvent((e) => {
      if (e.type === 'plugin.changed' && e.payload.id === 'ring') void load();
      if (e.type === 'display.reload') void load();
    });
  }
  loading ??= load().finally(() => {
    // Look again in ten minutes (a camera went offline, the link was renewed).
    setTimeout(() => (loading = null), 10 * 60_000);
  });
}

/** Ring's status, or null while loading or when Ring is not available. */
export function useRing(): RingStatusResponse | null {
  return useSyncExternalStore(
    (cb) => {
      ensure();
      statusListeners.add(cb);
      return () => statusListeners.delete(cb);
    },
    () => status,
  );
}

export function ringStatusNow(): RingStatusResponse | null {
  ensure();
  return status;
}

/** For tests. */
export function setRingStatus(next: RingStatusResponse | null) {
  status = next;
  statusListeners.forEach((l) => l());
}

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/\b(live view|last recording|camera|cam)\b/g, '')
    .replace(/[^a-z0-9]/g, '');

/**
 * The Ring device behind a Home Assistant camera, by name ("Front Door Live view" and Ring's
 * "Front Door" are the same camera). null when Ring is not linked or nothing matches.
 */
export function ringDeviceFor(
  s: RingStatusResponse | null,
  camera: { id: string; name: string },
): RingDevice | null {
  if (!s?.linked) return null;
  const want = [norm(camera.name), norm((camera.id.split('.')[1] ?? '').replace(/_/g, ' '))];
  return s.devices.find((d) => want.includes(norm(d.name))) ?? null;
}

/** `<img>` cannot send the device key header, so Ring's picture route takes `?key=`. */
export function ringSnapshotUrl(deviceId: string, at?: number): string {
  return routeUrl(
    'ringSnapshot',
    { id: deviceId },
    { key: getStoredKey() ?? undefined, ...(at ? { at: String(Math.round(at)) } : {}) },
  );
}

export function ringClipUrl(deviceId: string, start: number, duration: number): string {
  return routeUrl(
    'ringClip',
    { id: deviceId },
    {
      key: getStoredKey() ?? undefined,
      start: String(Math.round(start)),
      duration: String(Math.round(duration)),
    },
  );
}

/* ---- the timeline overlay ---- */

export interface TimelineView {
  deviceId: string | null;
  /** Epoch ms to start at; null starts a couple of minutes ago. */
  at: number | null;
  seq: number;
}

let timeline: TimelineView | null = null;
let seq = 0;
const timelineListeners = new Set<Listener>();

export function openTimeline(deviceId: string | null, at: number | null = null) {
  timeline = { deviceId, at, seq: ++seq };
  timelineListeners.forEach((l) => l());
}

export function closeTimeline() {
  timeline = null;
  timelineListeners.forEach((l) => l());
}

export function useTimeline(): TimelineView | null {
  return useSyncExternalStore(
    (cb) => {
      timelineListeners.add(cb);
      return () => timelineListeners.delete(cb);
    },
    () => timeline,
  );
}
