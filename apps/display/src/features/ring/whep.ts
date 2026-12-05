/**
 * Ring's own live video (WHEP), through Mantel's server: Ring only answers servers. Video
 * only, and Ring ends a session after 30 seconds (battery) or 60 (wired); `onEnd` says when.
 */
import { api } from '../../lib/api';

function gathered(pc: RTCPeerConnection, ms: number): Promise<void> {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(t);
      pc.removeEventListener('icegatheringstatechange', check);
      resolve();
    };
    const check = () => pc.iceGatheringState === 'complete' && done();
    const t = setTimeout(done, ms);
    pc.addEventListener('icegatheringstatechange', check);
  });
}

export async function playRingLive(
  deviceId: string,
  video: HTMLVideoElement,
  signal: AbortSignal,
  onEnd: () => void,
): Promise<{ stop: () => void; maxSeconds: number }> {
  if (typeof globalThis.RTCPeerConnection !== 'function')
    throw new Error('WebRTC is not available in this browser');
  const pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
  let session: string | null = null;
  let stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    pc.close();
    video.srcObject = null;
    if (session)
      void api.call('ringLiveClose', { params: { id: deviceId, session } }).catch(() => undefined);
  };
  const aborted = () => stop();
  signal.addEventListener('abort', aborted, { once: true });
  try {
    const stream = new MediaStream();
    pc.ontrack = (ev) => {
      stream.addTrack(ev.track);
      video.srcObject = stream;
    };
    pc.addTransceiver('video', { direction: 'recvonly' });
    await pc.setLocalDescription(await pc.createOffer());
    // WHEP has no trickle here: Ring wants the finished offer.
    await gathered(pc, 2000);
    if (signal.aborted) throw new Error('cancelled');
    const res = await api.call('ringLiveOffer', {
      params: { id: deviceId },
      body: { offer: pc.localDescription?.sdp ?? '' },
    });
    session = res.session;
    if (signal.aborted) throw new Error('cancelled');
    await pc.setRemoteDescription({ type: 'answer', sdp: res.answer });
    await new Promise<void>((resolve, reject) => {
      const finish = (err?: Error) => {
        video.removeEventListener('playing', playing);
        signal.removeEventListener('abort', cancel);
        pc.removeEventListener('connectionstatechange', state);
        if (err) reject(err);
        else resolve();
      };
      const playing = () => finish();
      const cancel = () => finish(new Error('cancelled'));
      const state = () => pc.connectionState === 'failed' && finish(new Error('connection failed'));
      video.addEventListener('playing', playing);
      signal.addEventListener('abort', cancel, { once: true });
      pc.addEventListener('connectionstatechange', state);
      void video.play().catch(() => undefined);
    });
    pc.onconnectionstatechange = () => {
      if (['failed', 'closed', 'disconnected'].includes(pc.connectionState) && !stopped) {
        stop();
        onEnd();
      }
    };
    // Ring ends it by itself; say so a moment after.
    const cap = setTimeout(
      () => {
        if (!stopped) {
          stop();
          onEnd();
        }
      },
      (res.maxSeconds + 2) * 1000,
    );
    signal.removeEventListener('abort', aborted);
    return {
      stop: () => {
        clearTimeout(cap);
        stop();
      },
      maxSeconds: res.maxSeconds,
    };
  } catch (err) {
    signal.removeEventListener('abort', aborted);
    stop();
    throw err;
  }
}
