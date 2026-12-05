import { useCallback, useEffect, useRef, useState } from 'react';
import { useBootstrap } from '../../lib/bootstrap';
import { useServerEvent } from '../../lib/events';
import './doorbell.css';
import { captureFrame, liveFrame, rememberFrame, useLiveFrames } from './frames';
import {
  closeLive,
  extendLive,
  liveConnecting,
  liveReady,
  openLive,
  showsRecording,
  useLiveView,
  type LiveView,
} from './store';
import { cameraUrl } from './urls';
import { playWebRtc, webRtcAvailable, webRtcDeadline } from './webrtc';
import { openTimeline, playRingLive, ringDeviceFor, useRing } from '../ring';

export { openLive, closeLive, rememberCameraNames, showsRecording } from './store';
export { liveFrame, useLiveFrames } from './frames';
export { cameraUrl, withDeviceKey } from './urls';

/** Milliseconds of a motion token (`--std`), so exits wait for their transition. */
function tokenMs(name: string, fallback: number): number {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const n = parseFloat(v);
  if (!Number.isFinite(n)) return fallback;
  return v.endsWith('ms') ? n : n * 1000;
}

/**
 * The live-view pop-over, over every screen. Mount once inside the scaled panel. It opens on
 * `home.doorbell` (when the doorbell flag is on) and when a camera tile is tapped, shows the
 * live view for its time (30 s by default) with a draining bar, and closes itself.
 */
export function DoorbellLayer() {
  const { flags, settings } = useBootstrap();
  const live = useLiveView();
  const [shown, setShown] = useState<LiveView | null>(live);
  const [leaving, setLeaving] = useState(false);

  useServerEvent(
    'home.doorbell',
    useCallback(
      (p) => {
        if (flags.doorbellPopover) openLive(p.cameraEntityId, 'doorbell', p.durationSeconds);
      },
      [flags.doorbellPopover],
    ),
  );

  // Keep the last view on screen while it animates out.
  useEffect(() => {
    if (live) {
      setShown(live);
      setLeaving(false);
      return;
    }
    if (!shown) return;
    setLeaving(true);
    const t = setTimeout(
      () => {
        setShown(null);
        setLeaving(false);
      },
      tokenMs('--std', 320),
    );
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live]);

  // Close when the time runs out (not while it is still connecting).
  useEffect(() => {
    if (!live || live.connecting) return;
    const t = setTimeout(closeLive, Math.max(0, live.until - Date.now()));
    return () => clearTimeout(t);
  }, [live]);

  // Home Assistant turned off in Settings: no live view, whatever arrives.
  if (!shown || settings.integrations?.homeassistant?.enabled === false) return null;
  return <LivePopover view={shown} leaving={leaving} />;
}

/**
 * How the picture arrives: WebRTC first (full motion, through the server). Most cameras fall
 * back to their MJPEG stream and then refreshing stills. Ring has no live MJPEG or still (both
 * replay its last recording), so for Ring the view keeps trying WebRTC longer, then says it
 * could not connect instead of passing a recording off as live.
 */
type Mode = 'connecting' | 'video' | 'mjpeg' | 'still' | 'failed';

/** Wait this long before the one retry, so HA can finish closing the session before. */
const RETRY_DELAY_MS = 1000;

function clock(at: number): string {
  return new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

function LivePopover({ view, leaving }: { view: LiveView; leaving: boolean }) {
  const recording = showsRecording(view.cameraId);
  // With Ring's developer API linked: scroll back, and optionally Ring's own live video.
  const ring = useRing();
  const ringDevice = ringDeviceFor(ring, { id: view.cameraId, name: view.name });
  const viaRing = ring?.liveVia === 'ring' && ringDevice !== null;
  const [now, setNow] = useState(() => Date.now());
  const [mode, setMode] = useState<Mode>(() =>
    webRtcAvailable() ? 'connecting' : recording ? 'failed' : 'mjpeg',
  );
  const [attempt, setAttempt] = useState(0);
  const [muted, setMuted] = useState(true);
  const [tick, setTick] = useState(0);
  const [why, setWhy] = useState<string | null>(null);
  const total = useRef(view.seconds * 1000);
  const video = useRef<HTMLVideoElement>(null);
  useLiveFrames();
  const frame = liveFrame(view.cameraId);

  useEffect(() => {
    total.current = Math.max(1000, view.until - Date.now());
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, [view.until]);

  // Start the countdown once there is something to watch (or nothing more to wait for).
  useEffect(() => {
    if (mode === 'connecting') liveConnecting(view.seq);
    else liveReady(view.seq);
  }, [mode, view.seq]);

  // WebRTC for this camera; one session, ended when the view closes or changes camera.
  useEffect(() => {
    const el = video.current;
    if (!el || !webRtcAvailable() || leaving) return;
    setMode('connecting');
    setWhy(null);
    setMuted(true);
    const ctl = new AbortController();
    let stop: (() => void) | null = null;
    let retried = false;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let grab: ReturnType<typeof setTimeout> | undefined;
    const giveUp = (err?: unknown) => {
      if (ctl.signal.aborted && err !== 'deadline') return;
      // Home Assistant's own reason helps ("camera offline"); a browser's SDP error does not.
      const msg = err instanceof Error ? err.message : err ? String(err) : '';
      if (/Home Assistant/.test(msg)) setWhy(msg.replace(/^.*?Home Assistant:\s*/, ''));
      setMode((m) => (m === 'still' || m === 'failed' ? m : recording ? 'failed' : 'mjpeg'));
    };
    const deadline = setTimeout(() => {
      ctl.abort();
      setMode((m) => (m === 'connecting' ? (recording ? 'failed' : 'mjpeg') : m));
    }, webRtcDeadline(recording));
    const play = (): Promise<() => void> =>
      viaRing && ringDevice
        ? playRingLive(ringDevice.id, el, ctl.signal, () => giveUp()).then((r) => r.stop)
        : playWebRtc(view.cameraId, el, ctl.signal, () => giveUp());
    const start = () =>
      play()
        .then((s) => {
          clearTimeout(deadline);
          if (ctl.signal.aborted) return s();
          stop = s;
          setMode('video');
          // Keep a fresh picture for the Home tiles (Ring's own still is a recording).
          grab = setTimeout(() => {
            const url = captureFrame(el);
            if (url) rememberFrame(view.cameraId, { url, at: Date.now() });
          }, 1500);
        })
        .catch((err: unknown) => {
          if (ctl.signal.aborted) return;
          // Often temporary (HA still closing the last session): try once more, as HA does.
          if (!retried) {
            retried = true;
            retryTimer = setTimeout(() => void start(), RETRY_DELAY_MS);
            return;
          }
          clearTimeout(deadline);
          giveUp(err);
        });
    void start();
    return () => {
      clearTimeout(deadline);
      clearTimeout(retryTimer);
      clearTimeout(grab);
      ctl.abort();
      stop?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view.cameraId, view.seq, leaving, attempt, viaRing]);

  // Some cameras have no MJPEG stream; refresh stills instead. Ring's stills never change.
  useEffect(() => {
    if (recording || (mode !== 'still' && mode !== 'connecting')) return;
    const t = setInterval(() => setTick((n) => n + 1), 2000);
    return () => clearInterval(t);
  }, [mode, recording]);

  const left = Math.max(0, Math.ceil((view.until - now) / 1000));
  const frac = view.connecting ? 1 : Math.max(0, Math.min(1, (view.until - now) / total.current));
  // Dropping `src` while leaving ends the MJPEG request; browsers can keep it open otherwise.
  const src =
    leaving || mode === 'video'
      ? undefined
      : mode === 'mjpeg'
        ? cameraUrl(view.cameraId, 'stream', view.seq)
        : recording && frame
          ? frame.url
          : cameraUrl(view.cameraId, 'snapshot', recording ? view.seq : tick);
  const doorbell = view.reason === 'doorbell';
  const badge =
    mode === 'connecting'
      ? 'Connecting'
      : mode === 'failed'
        ? frame && recording
          ? `Seen at ${clock(frame.at)}`
          : 'Last recording'
        : 'Live';
  const lastRecordingCam = /_last_recording$/.test(view.cameraId);

  return (
    <div className={`doorbell${leaving ? ' leaving' : ''}`}>
      <div className="doorbell-scrim" onClick={closeLive} />
      <div
        className="doorbell-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="doorbell-title"
      >
        <div className="doorbell-head">
          <div>
            <div className="eyebrow">{doorbell ? 'Doorbell' : 'Live view'}</div>
            <h2 className="h2" id="doorbell-title">
              {doorbell ? `Someone's at the ${view.name.toLowerCase()}` : view.name}
            </h2>
          </div>
          {!view.connecting && (
            <span className="doorbell-left tnum" aria-label={`${left} seconds left`}>
              {left}s
            </span>
          )}
        </div>
        <div className={`doorbell-video ${mode}${recording ? ' recording' : ''}`}>
          {mode !== 'video' && (
            <img
              key={`${view.cameraId}-${mode === 'mjpeg' ? 'live' : 'still'}`}
              src={src}
              alt={`${view.name} camera`}
              onError={(ev) =>
                mode === 'mjpeg' && ev.currentTarget.getAttribute('src') && setMode('still')
              }
            />
          )}
          <video
            ref={video}
            autoPlay
            playsInline
            muted={muted}
            aria-label={mode === 'video' ? `${view.name} camera` : undefined}
            aria-hidden={mode === 'video' ? undefined : true}
          />
          <span className={`doorbell-live${mode === 'failed' ? ' old' : ''}`}>
            {mode !== 'failed' && <i />}
            {badge}
          </span>
          {mode === 'connecting' && recording && (
            <div className="doorbell-note" role="status">
              Waking the camera. Ring can take a few seconds.
            </div>
          )}
          {mode === 'failed' && (
            <div className="doorbell-note failed" role="status">
              <strong>Live video didn't connect.</strong>
              <span>
                {lastRecordingCam
                  ? 'This is the "Last recording" camera. Choose the "Live view" one in Settings, Home Assistant.'
                  : recording
                    ? 'The picture is the last thing the camera recorded, not now.'
                    : 'Showing the latest still instead.'}
              </span>
              {why && <span className="doorbell-why">{why}</span>}
            </div>
          )}
        </div>
        <div className="doorbell-bar" aria-hidden="true">
          <i style={{ transform: `scaleX(${frac})` }} />
        </div>
        <div className="doorbell-btns">
          <button onClick={closeLive}>Dismiss</button>
          {mode === 'video' && (
            <button
              className="sound"
              aria-pressed={!muted}
              onClick={() => {
                const v = video.current;
                setMuted((m) => !m);
                if (v) {
                  v.muted = !muted;
                  void v.play().catch(() => undefined);
                }
              }}
            >
              {muted ? 'Sound on' : 'Mute'}
            </button>
          )}
          {ringDevice && (
            <button
              onClick={() => {
                closeLive();
                openTimeline(ringDevice.id, Date.now() - (doorbell ? 30_000 : 2 * 60_000));
              }}
            >
              Scroll back
            </button>
          )}
          {mode === 'failed' && webRtcAvailable() ? (
            <button
              className="go"
              onClick={() => {
                extendLive(30);
                setAttempt((n) => n + 1);
              }}
            >
              Try again
            </button>
          ) : (
            <button className="go" onClick={() => extendLive(30)}>
              Keep watching
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
