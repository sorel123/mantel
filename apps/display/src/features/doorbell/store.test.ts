import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  closeLive,
  liveReady,
  openLive,
  rememberCameraNames,
  showsRecording,
  useLiveView,
} from './store';
import { remoteCandidate } from './webrtc';
import { renderHook } from '@testing-library/react';

describe('live view store', () => {
  afterEach(() => {
    closeLive();
    vi.useRealTimers();
  });

  it('holds the countdown until the picture is up', () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    openLive('camera.front_door_live_view', 'doorbell', 30);
    const { result, rerender } = renderHook(() => useLiveView());
    expect(result.current?.connecting).toBe(true);
    vi.setSystemTime(12_000);
    liveReady(result.current!.seq);
    rerender();
    expect(result.current?.connecting).toBe(false);
    expect(result.current?.until).toBe(42_000);
  });

  it("knows Ring's stills are recordings", () => {
    expect(showsRecording('camera.front_door_live_view')).toBe(true);
    expect(showsRecording('camera.driveway')).toBe(false);
    rememberCameraNames([{ id: 'camera.porch', name: 'Porch', attrs: { recording_stills: true } }]);
    expect(showsRecording('camera.porch')).toBe(true);
  });

  it('gives a bare remote candidate an sdpMid, as HA does', () => {
    expect(remoteCandidate({ candidate: 'c' })).toEqual({ candidate: 'c', sdpMid: '0' });
    expect(remoteCandidate({ candidate: 'c', sdpMLineIndex: 1 })).toEqual({
      candidate: 'c',
      sdpMLineIndex: 1,
    });
  });
});
