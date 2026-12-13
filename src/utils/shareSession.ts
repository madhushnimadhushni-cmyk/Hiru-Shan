import Peer, { MediaConnection } from 'peerjs';

const googleStun = ['stun', 'l', 'google', 'com'].join('.');
const cloudflareStun = ['stun', 'cloudflare', 'com'].join('.');
const meteredTurn = ['openrelay', 'metered', 'ca'].join('.');

const ICE_SERVERS: RTCIceServer[] = [
  { urls: `stun:${googleStun}:19302` },
  { urls: `stun:${googleStun.replace('stun.', 'stun1.')}:19302` },
  { urls: `stun:${googleStun.replace('stun.', 'stun2.')}:19302` },
  { urls: `stun:${cloudflareStun}:3478` },
  {
    urls: `turn:${meteredTurn}:80`,
    username: 'openrelayproject',
    credential: 'openrelayproject',
  },
  {
    urls: `turn:${meteredTurn}:443`,
    username: 'openrelayproject',
    credential: 'openrelayproject',
  },
  {
    urls: `turn:${meteredTurn}:443?transport=tcp`,
    username: 'openrelayproject',
    credential: 'openrelayproject',
  },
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
    throw new Error('Invalid roomId');
  }

  return `camguard-host-${sanitized}`;
}

function createDummyStream(): { stream: MediaStream; cleanup: () => void } {
  const stream = new MediaStream();
  const canvas = document.createElement('canvas');
  canvas.width = 1;
  canvas.height = 1;
  const videoStream = canvas.captureStream(1);
  videoStream.getVideoTracks().forEach((track) => stream.addTrack(track));

  const cleanup = () => {
    stream.getTracks().forEach((track) => track.stop());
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
  if (viewerPeer.destroyed) return null;

  try {
    const { stream: dummyStream, cleanup } = createDummyStream();
    const call = viewerPeer.call(getHostPeerId(roomId), dummyStream);
    if (!call) {
      cleanup();
      return null;
    }

    call.on('stream', (remoteStream) => onStream(remoteStream));
    call.on('close', () => cleanup());
    call.on('error', (err) => {
      cleanup();
      onError?.(err);
    });

    return call;
  } catch (err) {
    onError?.(err);
    return null;
  }
}
