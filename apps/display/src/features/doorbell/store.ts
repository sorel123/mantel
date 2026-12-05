/**
 * The live-view pop-over's state, shared so any screen can open it: the doorbell event opens
 * it for 30 seconds, and a tap on a camera tile opens it too.
 */
import { useSyncExternalStore } from 'react';

export interface LiveView {
  cameraId: string;
  name: string;
  reason: 'doorbell' | 'tap';
  /** Epoch ms when it closes by itself. Not counted down while `connecting`. */
  until: number;
  /** How long it shows once the picture is up. */
  seconds: number;
  /** True until the picture arrives (or the view gives up), so slow cameras keep their time. */
  connecting: boolean;
  /** Bumps on every open so the view restarts its timer. */
  seq: number;
}

let current: LiveView | null = null;
let seq = 0;
const listeners = new Set<() => void>();
const names = new Map<string, string>();
/** Cameras whose stills and MJPEG replay a recording (Ring), learned from the Home screen. */
const recording = new Map<string, boolean>();
const set = (next: LiveView | null) => {
  current = next;
  listeners.forEach((l) => l());
};

/** "camera.front_door_live_view" reads as "Front door". */
export function cameraName(id: string): string {
  const known = names.get(id);
  if (known) return known;
  const base = (id.split('.')[1] ?? id).replace(/_(live_view|last_recording|snapshot)$/, '');
  const words = base.replace(/_/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** The Home screen tells us the real names once it has loaded them. */
export function rememberCameraNames(
  cameras: { id: string; name: string; attrs?: Record<string, unknown> }[],
) {
  for (const c of cameras) {
    names.set(c.id, c.name);
    if (c.attrs) recording.set(c.id, c.attrs.recording_stills === true);
  }
}

/**
 * Does this camera's still or MJPEG stream show an old recording rather than now? True for
 * Ring, whose Home Assistant cameras only go live over WebRTC. Before the Home screen has
 * loaded, Ring's entity names (`..._live_view`, `..._last_recording`) give it away.
 */
export function showsRecording(id: string): boolean {
  return recording.get(id) ?? /_(live_view|last_recording)$/.test(id);
}

export function openLive(cameraId: string, reason: LiveView['reason'], seconds = 30) {
  const until = Date.now() + seconds * 1000;
  // A ring while someone is already watching that camera keeps the view up, not restarted.
  if (current?.cameraId === cameraId) {
    set({
      ...current,
      reason: reason === 'doorbell' ? reason : current.reason,
      until: Math.max(current.until, until),
      seconds: Math.max(current.seconds, seconds),
    });
    return;
  }
  set({
    cameraId,
    name: cameraName(cameraId),
    reason,
    until,
    seconds,
    connecting: true,
    seq: ++seq,
  });
}

/** The picture is up (or the view gave up waiting): start the countdown from the full time. */
export function liveReady(forSeq: number) {
  if (!current || current.seq !== forSeq || !current.connecting) return;
  set({ ...current, connecting: false, until: Date.now() + current.seconds * 1000 });
}

/** Trying again: hold the countdown while it connects. */
export function liveConnecting(forSeq: number) {
  if (!current || current.seq !== forSeq || current.connecting) return;
  set({ ...current, connecting: true });
}

export function extendLive(seconds = 30) {
  if (current) set({ ...current, until: Math.max(current.until, Date.now()) + seconds * 1000 });
}

export function closeLive() {
  set(null);
}

export function useLiveView(): LiveView | null {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => current,
  );
}
