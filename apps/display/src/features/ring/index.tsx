import './ring.css';
import { Timeline } from './Timeline';
import { useTimeline } from './store';

export { closeTimeline, openTimeline, ringDeviceFor, ringStatusNow, useRing } from './store';
export { playRingLive } from './whep';

/** The Ring timeline over every screen: scroll back through what Ring recorded. */
export function RingTimelineLayer() {
  const view = useTimeline();
  if (!view) return null;
  return <Timeline key={view.seq} view={view} />;
}
