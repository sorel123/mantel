/**
 * The last live frame this display saw from each camera. Ring's own stills are its last
 * recording, often hours old, so after a live view the Home tiles show this instead, with the
 * time it was taken. Kept in memory only: a reload goes back to Home Assistant's still.
 */
import { useSyncExternalStore } from 'react';

export interface LiveFrame {
  url: string;
  /** Epoch ms when it was taken. */
  at: number;
}

const frames = new Map<string, LiveFrame>();
const listeners = new Set<() => void>();
let version = 0;

export function rememberFrame(cameraId: string, frame: LiveFrame) {
  frames.set(cameraId, frame);
  version++;
  listeners.forEach((l) => l());
}

export function liveFrame(cameraId: string): LiveFrame | undefined {
  return frames.get(cameraId);
}

/** Re-render when any camera gets a new frame. */
export function useLiveFrames(): number {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => version,
  );
}

/** Grab the video's current picture as a JPEG data URL (small enough for a tile). */
export function captureFrame(video: HTMLVideoElement, maxWidth = 960): string | null {
  const w = video.videoWidth;
  const h = video.videoHeight;
  if (!w || !h) return null;
  const scale = Math.min(1, maxWidth / w);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  try {
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.8);
  } catch {
    return null;
  }
}
