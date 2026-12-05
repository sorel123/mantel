import type { RingDevice, RingEvent } from '@mantel/shared';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../lib/api';
import { useServerEvent } from '../../lib/events';
import { closeTimeline, ringClipUrl, ringSnapshotUrl, useRing, type TimelineView } from './store';
import {
  CLIP_MS,
  DAY_MS,
  LEAD_MS,
  PX_PER_MS,
  clock,
  dayLabel,
  dayList,
  eventLabel,
  nearestEvent,
  scrollFor,
  startOfDay,
  timeAt,
} from './timeline';
import { playRingLive } from './whep';

/**
 * What the picture area shows: a still while scrubbing, a clip while playing, Ring's live
 * video, or a note that Ring kept nothing then.
 */
type Mode =
  'still' | 'loading' | 'playing' | 'paused' | 'none' | 'error' | 'connecting' | 'live' | 'ended';

interface Clip {
  url: string;
  /** Epoch ms of the clip's first frame (Ring's `X-Media-Timestamp`). */
  start: number;
}

/** Fetch `CLIP_MS` of footage from `from`. null when Ring has nothing then. */
async function fetchClip(
  deviceId: string,
  from: number,
  signal: AbortSignal,
): Promise<Clip | null> {
  const duration = Math.max(1000, Math.min(CLIP_MS, Date.now() - from));
  const res = await fetch(ringClipUrl(deviceId, from, duration), { signal });
  if (res.status === 404) return null;
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
    throw new Error(body?.error?.message ?? `Ring answered ${res.status}`);
  }
  const blob = await res.blob();
  if (!blob.size) return null;
  const start = Number(res.headers.get('x-media-timestamp')) || from;
  return { url: URL.createObjectURL(blob), start };
}

export function Timeline({ view }: { view: TimelineView }) {
  const ring = useRing();
  const devices = useMemo(
    () => (ring?.devices ?? []).filter((d) => d.kind !== 'other'),
    [ring?.devices],
  );
  const [deviceId, setDeviceId] = useState<string | null>(view.deviceId);
  const device: RingDevice | undefined = devices.find((d) => d.id === deviceId) ?? devices[0];
  const now = Date.now();
  const start = view.at ?? now - 2 * 60_000;
  const [day, setDay] = useState(() => startOfDay(start));
  const [cursor, setCursor] = useState(start);
  const [mode, setMode] = useState<Mode>('loading');
  const [message, setMessage] = useState<string | null>(null);
  const [events, setEvents] = useState<RingEvent[]>([]);
  const [still, setStill] = useState<number>(start);
  const scroller = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const clip = useRef<Clip | null>(null);
  const loadCtl = useRef<AbortController | null>(null);
  const liveStop = useRef<(() => void) | null>(null);
  const programmatic = useRef(false);
  const settle = useRef<ReturnType<typeof setTimeout>>();
  const preview = useRef<ReturnType<typeof setTimeout>>();
  const days = useMemo(() => dayList(now, ring?.days ?? 7), [ring?.days, now]);

  // The selected camera follows the view (opened from a camera) until changed by hand.
  useEffect(() => setDeviceId(view.deviceId), [view.deviceId, view.seq]);

  // The day's events, refetched when Ring pushes a new one for this camera.
  const loadEvents = useCallback(async () => {
    if (!device) return;
    try {
      const to = Math.min(day + DAY_MS, Date.now());
      const res = await api.call('ringEvents', {
        params: { id: device.id },
        query: { from: day, to },
      });
      setEvents(res.events);
    } catch {
      setEvents([]);
    }
  }, [device, day]);
  useEffect(() => void loadEvents(), [loadEvents]);
  useServerEvent(
    'ring.event',
    useCallback(
      (p) => {
        if (p.event.deviceId === device?.id) void loadEvents();
      },
      [device?.id, loadEvents],
    ),
  );

  const scrollTo = useCallback(
    (t: number) => {
      const el = scroller.current;
      if (!el) return;
      programmatic.current = true;
      el.scrollLeft = scrollFor(t, day);
      requestAnimationFrame(() => (programmatic.current = false));
    },
    [day],
  );

  const stopAll = useCallback(() => {
    loadCtl.current?.abort();
    liveStop.current?.();
    liveStop.current = null;
    const v = video.current;
    if (v) {
      v.pause();
      v.removeAttribute('src');
      v.srcObject = null;
    }
    if (clip.current) URL.revokeObjectURL(clip.current.url);
    clip.current = null;
  }, []);

  /** Load footage from `t` and play it; the next minute follows when it ends. */
  const playFrom = useCallback(
    async (t: number) => {
      if (!device) return;
      stopAll();
      const ctl = new AbortController();
      loadCtl.current = ctl;
      setMode('loading');
      setMessage(null);
      setStill(t);
      try {
        const got = await fetchClip(device.id, t, ctl.signal);
        if (ctl.signal.aborted) {
          if (got) URL.revokeObjectURL(got.url);
          return;
        }
        if (!got) {
          setMode('none');
          return;
        }
        clip.current = got;
        const v = video.current;
        if (!v) return;
        v.src = got.url;
        // Ring may start a little later than asked (nothing recorded yet): seek to the asked time.
        v.currentTime = Math.max(0, (t - got.start) / 1000);
        await v.play().catch(() => undefined);
        setMode('playing');
      } catch (err) {
        if (ctl.signal.aborted) return;
        setMode('error');
        setMessage(err instanceof Error ? err.message : String(err));
      }
    },
    [device, stopAll],
  );

  // Open (and every change of camera or day): put the cursor in place and start playing.
  useEffect(() => {
    if (!device) return;
    const t = Math.min(Math.max(cursor, day), Math.min(day + DAY_MS - 1, Date.now() - 5000));
    setCursor(t);
    requestAnimationFrame(() => scrollTo(t));
    void playFrom(t);
    return stopAll;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [device?.id, day]);

  // Follow the clip as it plays.
  const onTime = () => {
    const v = video.current;
    const c = clip.current;
    if (!v || !c || mode !== 'playing') return;
    const t = c.start + v.currentTime * 1000;
    setCursor(t);
    scrollTo(t);
  };
  const onEnded = () => {
    const c = clip.current;
    const v = video.current;
    if (!c || !v) return;
    const next = c.start + v.duration * 1000;
    if (next < Date.now() - 5000) void playFrom(next);
    else setMode('paused');
  };

  // Scrubbing by hand: stills while moving, footage once it settles.
  const onScroll = () => {
    const el = scroller.current;
    if (!el || programmatic.current) return;
    const t = Math.min(timeAt(el.scrollLeft, day), Date.now() - 5000);
    setCursor(t);
    if (mode === 'playing' || mode === 'live' || mode === 'connecting') {
      stopAll();
      setMode('still');
    } else if (mode !== 'still') setMode('still');
    clearTimeout(preview.current);
    preview.current = setTimeout(() => setStill(t), 250);
    clearTimeout(settle.current);
    settle.current = setTimeout(() => void playFrom(t), 700);
  };
  useEffect(
    () => () => {
      clearTimeout(settle.current);
      clearTimeout(preview.current);
      stopAll();
    },
    [stopAll],
  );

  const jump = (t: number) => {
    clearTimeout(settle.current);
    const target = Math.max(t, 0);
    if (startOfDay(target) !== day) {
      setCursor(target);
      setDay(startOfDay(target));
      return;
    }
    setCursor(target);
    scrollTo(target);
    void playFrom(target);
  };
  const step = (dir: -1 | 1) => {
    const e = nearestEvent(events, cursor + (dir > 0 ? LEAD_MS : 0), dir);
    if (e) jump(e.at - LEAD_MS);
  };

  const goLive = async () => {
    if (!device) return;
    stopAll();
    setMode('connecting');
    setMessage(null);
    const v = video.current;
    if (!v) return;
    const ctl = new AbortController();
    loadCtl.current = ctl;
    try {
      const s = await playRingLive(device.id, v, ctl.signal, () => setMode('ended'));
      liveStop.current = s.stop;
      setMode('live');
      const t = Date.now();
      if (startOfDay(t) !== day) setDay(startOfDay(t));
      setCursor(t);
      scrollTo(t);
    } catch (err) {
      if (ctl.signal.aborted) return;
      setMode('error');
      setMessage(`Live video didn’t connect. ${err instanceof Error ? err.message : ''}`.trim());
    }
  };

  if (!ring?.linked || !device) {
    return (
      <Shell onClose={closeTimeline} title="Recordings">
        <p className="rt-empty">
          {ring?.problem ?? 'Ring is not linked yet. Set it up in Settings, Ring (developer API).'}
        </p>
      </Shell>
    );
  }

  const showVideo = mode === 'playing' || mode === 'paused' || mode === 'live';
  const pad = 'calc(50% - 1px)';
  const today = startOfDay(Date.now());
  const dayEnd = day === today ? Date.now() : day + DAY_MS;
  const hours = Array.from({ length: 25 }, (_, h) => day + h * 3_600_000);
  const badge =
    mode === 'live'
      ? 'Live'
      : mode === 'connecting'
        ? 'Connecting'
        : `${day === today ? '' : `${dayLabel(day, Date.now())} · `}${clock(cursor, true)}`;

  return (
    <Shell
      onClose={closeTimeline}
      title="Recordings"
      picker={
        <div className="rt-cams" role="tablist" aria-label="Camera">
          {devices.map((d) => (
            <button
              key={d.id}
              role="tab"
              aria-selected={d.id === device.id}
              className={d.id === device.id ? 'on' : ''}
              onClick={() => setDeviceId(d.id)}
            >
              {d.name}
            </button>
          ))}
        </div>
      }
    >
      <div className={`rt-video ${mode}`}>
        {!showVideo && mode !== 'connecting' && (
          <img src={ringSnapshotUrl(device.id, still)} alt={`${device.name} at ${clock(still)}`} />
        )}
        <video
          ref={video}
          playsInline
          muted={mode === 'live'}
          onTimeUpdate={onTime}
          onEnded={onEnded}
          aria-label={`${device.name} recording`}
          style={{ opacity: showVideo ? 1 : 0 }}
        />
        <span className={`rt-badge${mode === 'live' ? ' live' : ''}`}>
          {mode === 'live' && <i />}
          {badge}
        </span>
        {(mode === 'loading' || mode === 'connecting') && (
          <span className="rt-note" role="status">
            {mode === 'loading' ? 'Getting the footage from Ring' : 'Waking the camera'}
          </span>
        )}
        {mode === 'none' && (
          <span className="rt-note" role="status">
            Ring kept nothing at {clock(cursor)}. Try a marker on the timeline.
          </span>
        )}
        {mode === 'ended' && (
          <span className="rt-note" role="status">
            Ring ends live video after {device.battery ? '30' : '60'} seconds.
          </span>
        )}
        {mode === 'error' && message && (
          <span className="rt-note error" role="status">
            {message}
          </span>
        )}
      </div>

      <div className="rt-controls">
        <div className="rt-days" role="tablist" aria-label="Day">
          {days.map((d) => (
            <button
              key={d}
              role="tab"
              aria-selected={d === day}
              className={d === day ? 'on' : ''}
              onClick={() => {
                if (d === day) return;
                const evs = d === today ? Date.now() - 2 * 60_000 : d + 12 * 3_600_000;
                setCursor(evs);
                setDay(d);
              }}
            >
              {dayLabel(d, Date.now())}
            </button>
          ))}
        </div>
        <div className="rt-actions">
          <button onClick={() => step(-1)} aria-label="Earlier event">
            ‹ Earlier
          </button>
          <button onClick={() => step(1)} aria-label="Later event">
            Later ›
          </button>
          {mode === 'playing' ? (
            <button onClick={() => (video.current?.pause(), setMode('paused'))}>Pause</button>
          ) : mode === 'paused' ? (
            <button onClick={() => (void video.current?.play(), setMode('playing'))}>Play</button>
          ) : null}
          <button className="go" onClick={() => void goLive()}>
            Live
          </button>
        </div>
      </div>

      <div className="rt-strip">
        <div
          className="rt-scroll"
          ref={scroller}
          onScroll={onScroll}
          aria-label="Timeline, scroll to move through the day"
        >
          <div
            className="rt-track"
            style={{ width: `calc(${DAY_MS * PX_PER_MS}px + 100%)`, paddingInline: pad }}
          >
            <div className="rt-day" style={{ width: DAY_MS * PX_PER_MS }}>
              <div
                className="rt-future"
                style={{
                  left: (dayEnd - day) * PX_PER_MS,
                  width: (day + DAY_MS - dayEnd) * PX_PER_MS,
                }}
              />
              {hours.map((h) => (
                <span key={h} className="rt-hour" style={{ left: (h - day) * PX_PER_MS }}>
                  {h < day + DAY_MS ? (
                    <em>{new Date(h).toLocaleTimeString([], { hour: 'numeric' })}</em>
                  ) : null}
                </span>
              ))}
              {events.map((e) => (
                <button
                  key={e.id}
                  className={`rt-mark ${e.kind}`}
                  style={{ left: (e.at - day) * PX_PER_MS }}
                  onClick={() => jump(e.at - LEAD_MS)}
                  aria-label={`${eventLabel(e)} at ${clock(e.at)}`}
                  title={`${eventLabel(e)} · ${clock(e.at)}`}
                />
              ))}
            </div>
          </div>
        </div>
        <div className="rt-playhead" aria-hidden="true" />
      </div>
    </Shell>
  );
}

function Shell({
  title,
  onClose,
  picker,
  children,
}: {
  title: string;
  onClose: () => void;
  picker?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="rt">
      <div className="rt-scrim" onClick={onClose} />
      <div className="rt-card" role="dialog" aria-modal="true" aria-label={title}>
        <div className="rt-head">
          <h2 className="h2">{title}</h2>
          {picker}
          <button className="rt-close" onClick={onClose}>
            Done
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
