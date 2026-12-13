import Peer, { MediaConnection } from 'peerjs';

const ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
];

export const PEER_CONFIG = {
  config: {
    iceServers: ICE_SERVERS,
    iceTransportPolicy: 'all' as RTCIceTransportPolicy,
  },
  debug: 1,
};

function getHostPeerId(roomId: string): string {
  const sanitized = roomId
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .replace(/^[-_]+|[-_]+$/g, '');

  if (!sanitized) {
    throw new Error('Invalid roomId: must contain at least one alphanumeric character.');
  }

  return `camguard-host-${sanitized}`;
}

function createDummyStream(): { stream: MediaStream; cleanup: () => void } {
  const stream = new MediaStream();
  let audioCtx: AudioContext | null = null;
  let oscillator: OscillatorNode | null = null;

  const canvas = document.createElement('canvas') as HTMLCanvasElement & {
    captureStream?: (frameRate?: number) => MediaStream;
    mozCaptureStream?: (frameRate?: number) => MediaStream;
  };
  canvas.width = 1;
  canvas.height = 1;

  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, 1, 1);
  }

  const capture = canvas.captureStream || canvas.mozCaptureStream;
  if (typeof capture === 'function') {
    const videoStream = capture.call(canvas, 1);
    videoStream.getVideoTracks().forEach((track) => stream.addTrack(track));
  }

  try {
    const AudioContextClass =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;

    if (AudioContextClass) {
      audioCtx = new AudioContextClass();
      oscillator = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      const destination = audioCtx.createMediaStreamDestination();

      gain.gain.value = 0;
      oscillator.connect(gain);
      gain.connect(destination);
      oscillator.start();

      destination.stream.getAudioTracks().forEach((track) => stream.addTrack(track));
    }
  } catch {
    // AudioContext blocked or unavailable; continue with video-only dummy stream.
  }

  const cleanup = () => {
    stream.getTracks().forEach((track) => track.stop());

    if (oscillator) {
      try {
        oscillator.stop();
        oscillator.disconnect();
      } catch {
        // Ignore if already stopped
      }
      oscillator = null;
    }

    if (audioCtx && audioCtx.state !== 'closed') {
      audioCtx.close().catch(() => {});
      audioCtx = null;
    }
  };

  return { stream, cleanup };
}

export function createHostPeer(roomId: string): Peer {
  return new Peer(getHostPeerId(roomId), PEER_CONFIG);
}

export function createViewerPeer(): Peer {
  return new Peer(PEER_CONFIG);
}

export function callHost(
  viewerPeer: Peer,
  roomId: string,
  onStream: (remoteStream: MediaStream) => void,
  onError?: (err: unknown) => void
): MediaConnection | null {
  if (viewerPeer.destroyed) {
    onError?.(new Error('Viewer peer has already been destroyed.'));
    return null;
  }

  let cleanupDummyStream: (() => void) | null = null;

  try {
    const { stream: dummyStream, cleanup } = createDummyStream();
    cleanupDummyStream = cleanup;

    const call = viewerPeer.call(getHostPeerId(roomId), dummyStream);
    if (!call) {
      cleanup();
      return null;
    }

    call.on('stream', (remoteStream) => {
      onStream(remoteStream);
    });

    call.on('close', () => {
      cleanup();
    });

    call.on('error', (err) => {
      cleanup();
      onError?.(err);
    });

    return call;
  } catch (err) {
    cleanupDummyStream?.();
    onError?.(err);
    return null;
  }
}
