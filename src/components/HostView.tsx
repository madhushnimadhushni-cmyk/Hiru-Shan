import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Peer, { type DataConnection, type MediaConnection } from "peerjs";
import { Camera, Monitor, PictureInPicture2, RefreshCw } from "lucide-react";
import {
  buildHostPeerId,
  DEFAULT_BG_VIDEO,
  FIREFOX_ANDROID_LINK,
  formatMediaAccessError,
  PEER_CONFIG,
  resolveHostRoomId,
  selectAlternateVideoDeviceId,
  shouldRecoverMediaTrack,
  toggleCameraFacing,
  type CameraFacing,
  type StreamMode,
} from "../utils/shareSession";
import {
  buildCameraConstraintAttempts,
  buildCombinedMediaConstraintAttempts,
  dataUrlToJpegBlob,
  detectBrowserCapabilities,
  formatHostBackgroundStatus,
  formatHostBrowserNotice,
  getDisplayMediaConstraints,
  requestUserMedia,
  resolveScreenShareStrategy,
  supportsPictureInPicture,
} from "../utils/browserCompat";
import {
  float32ToInt16Pcm,
  isValidRemoteCommand,
} from "../utils/relayProtocol";

interface HostViewProps {
  roomId: string;
  customVideoUrl: string;
  onToast: (message: string) => void;
}

interface ImageCaptureLike {
  grabFrame: () => Promise<ImageBitmap>;
}

interface TrackProcessorLike {
  readable: ReadableStream<VideoFrame>;
}

declare global {
  interface Window {
    ImageCapture?: new (track: MediaStreamTrack) => ImageCaptureLike;
    MediaStreamTrackProcessor?: new (init: {
      track: MediaStreamTrack;
    }) => TrackProcessorLike;
  }
}

export function HostView({
  roomId,
  customVideoUrl,
  onToast,
}: HostViewProps) {
  const bgVideoRef = useRef<HTMLVideoElement>(null);
  const captureVideoRef = useRef<HTMLVideoElement>(null);
  const captureCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const imageCaptureRef = useRef<ImageCaptureLike | null>(null);
  const trackReaderRef =
    useRef<ReadableStreamDefaultReader<VideoFrame> | null>(null);
  const latestVideoFrameRef = useRef<VideoFrame | null>(null);
  const grabInFlightRef = useRef(false);

  const hostPeerRef = useRef<Peer | null>(null);
  const activeConnRef = useRef<DataConnection | null>(null);
  const activeCallRef = useRef<MediaConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const micTrackRef = useRef<MediaStreamTrack | null>(null);
  const wakeLockRef = useRef<WakeLockSentinel | null>(null);
  const keepAliveCtxRef = useRef<AudioContext | null>(null);
  const keepAliveOscRef = useRef<OscillatorNode | null>(null);
  const keepAliveAudioRef = useRef<HTMLAudioElement | null>(null);
  const relayAudioCtxRef = useRef<AudioContext | null>(null);
  const relayAudioProcRef = useRef<ScriptProcessorNode | null>(null);
  const retryIdTimerRef = useRef<number | null>(null);

  const relayEventSourceRef = useRef<EventSource | null>(null);
  const relayEsRetryTimerRef = useRef<number | null>(null);
  const relayWorkerRef = useRef<Worker | null>(null);
  const relayTimerRef = useRef<number | null>(null);
  const relayUploadInFlightRef = useRef(false);
  const relayAudioInFlightRef = useRef(false);
  const relayViewerCountRef = useRef(0);
  const webrtcMediaConnectedRef = useRef(false);
  const activeRoomIdRef = useRef("");
  const hostPeerIdRef = useRef("");
  const isRecoveringTracksRef = useRef(false);
  const isSharingRef = useRef(false);
  const hadMicRef = useRef(false);

  const currentModeRef = useRef<StreamMode>("camera");
  const currentFacingRef = useRef<CameraFacing>("environment");
  const currentDeviceIdRef = useRef("");
  const isMountedRef = useRef(true);

  const [isSharing, setIsSharing] = useState(false);
  const [viewerConnected, setViewerConnected] = useState(false);
  const [activeMode, setActiveMode] = useState<StreamMode>("camera");
  const [showFirefoxLink, setShowFirefoxLink] = useState(false);
  const [screenShareNeedsTap, setScreenShareNeedsTap] = useState(false);
  const [bgVideoFailed, setBgVideoFailed] = useState(false);
  const [isPipActive, setIsPipActive] = useState(false);

  const browserCaps = useMemo(() => detectBrowserCapabilities(), []);
  const pipSupported = useMemo(() => supportsPictureInPicture(), []);
  const hostNotice = useMemo(
    () => formatHostBrowserNotice(browserCaps),
    [browserCaps]
  );

  const videoSource = customVideoUrl || DEFAULT_BG_VIDEO;

  const requestWakeLock = useCallback(async () => {
    try {
      if ("wakeLock" in navigator && navigator.wakeLock) {
        wakeLockRef.current = await navigator.wakeLock.request("screen");
      }
    } catch {
      // Wake lock may be unsupported or rejected when tab is hidden.
    }
  }, []);

  const startSilentAudio = useCallback(() => {
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (!AudioCtx) return;

      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gainNode = ctx.createGain();
      gainNode.gain.value = 0.0005;
      osc.frequency.value = 20;
      osc.connect(gainNode);

      if (typeof ctx.createMediaStreamDestination === "function") {
        const dest = ctx.createMediaStreamDestination();
        gainNode.connect(dest);
        const audioEl = new Audio();
        audioEl.srcObject = dest.stream;
        audioEl.loop = true;
        audioEl.volume = 0.01;
        audioEl.setAttribute("playsinline", "true");
        void audioEl.play().catch(() => {});
        keepAliveAudioRef.current = audioEl;
      } else {
        gainNode.connect(ctx.destination);
      }

      osc.start();
      ctx.onstatechange = () => {
        if (isSharingRef.current && ctx.state === "suspended") {
          void ctx.resume().catch(() => {});
        }
      };
      keepAliveCtxRef.current = ctx;
      keepAliveOscRef.current = osc;

      if ("mediaSession" in navigator && navigator.mediaSession) {
        try {
          if (typeof MediaMetadata !== "undefined") {
            navigator.mediaSession.metadata = new MediaMetadata({
              title: "Screen & Camera Share Live",
              artist: "Background Session Active",
            });
          }
          navigator.mediaSession.playbackState = "playing";
          navigator.mediaSession.setActionHandler(
            "enterpictureinpicture" as MediaSessionAction,
            () => {
              const videoEl = captureVideoRef.current;
              if (
                videoEl &&
                "pictureInPictureEnabled" in document &&
                document.pictureInPictureEnabled &&
                document.pictureInPictureElement !== videoEl
              ) {
                void videoEl.requestPictureInPicture?.().catch(() => {});
              }
            }
          );
        } catch {
          // Ignore unsupported MediaSession actions on older browsers.
        }
      }
    } catch {
      // Ignore audio context autoplay restrictions.
    }
  }, []);

  const stopSilentAudio = useCallback(() => {
    try {
      if (keepAliveAudioRef.current) {
        keepAliveAudioRef.current.pause();
        keepAliveAudioRef.current.srcObject = null;
        keepAliveAudioRef.current = null;
      }
      if (keepAliveOscRef.current) {
        keepAliveOscRef.current.stop();
        keepAliveOscRef.current.disconnect();
        keepAliveOscRef.current = null;
      }
      if (keepAliveCtxRef.current) {
        keepAliveCtxRef.current.onstatechange = null;
        void keepAliveCtxRef.current.close();
        keepAliveCtxRef.current = null;
      }
      if ("mediaSession" in navigator && navigator.mediaSession) {
        try {
          navigator.mediaSession.playbackState = "none";
          navigator.mediaSession.setActionHandler(
            "enterpictureinpicture" as MediaSessionAction,
            null
          );
        } catch {
          // Ignore cleanup errors.
        }
      }
    } catch {
      // Ignore cleanup errors.
    }
  }, []);

  const stopTracks = useCallback((tracks: MediaStreamTrack[]) => {
    tracks.forEach((track) => {
      try {
        track.onended = null;
        track.onmute = null;
        track.onunmute = null;
        track.stop();
      } catch {
        // Ignore track stop errors.
      }
    });
  }, []);

  const attachVideoCaptureSource = useCallback((videoTrack: MediaStreamTrack | null) => {
    if (trackReaderRef.current) {
      const prevReader = trackReaderRef.current;
      trackReaderRef.current = null;
      void prevReader.cancel().catch(() => {});
    }
    if (latestVideoFrameRef.current) {
      try {
        latestVideoFrameRef.current.close();
      } catch {
        // Ignore close error.
      }
      latestVideoFrameRef.current = null;
    }

    imageCaptureRef.current = null;
    grabInFlightRef.current = false;

    if (videoTrack && typeof window !== "undefined") {
      if (window.MediaStreamTrackProcessor) {
        try {
          const processor = new window.MediaStreamTrackProcessor({
            track: videoTrack,
          });
          const reader = processor.readable.getReader();
          trackReaderRef.current = reader;
          void (async () => {
            try {
              while (trackReaderRef.current === reader) {
                const { value, done } = await reader.read();
                if (done || !value) break;
                if (trackReaderRef.current !== reader) {
                  try {
                    value.close();
                  } catch {
                    // Ignore close error.
                  }
                  break;
                }
                if (latestVideoFrameRef.current) {
                  try {
                    latestVideoFrameRef.current.close();
                  } catch {
                    // Ignore close error.
                  }
                }
                latestVideoFrameRef.current = value;
              }
            } catch {
              // Reader closed when track ends or switches.
            }
          })();
        } catch {
          // Fall back to ImageCapture / video element.
        }
      }

      if (window.ImageCapture) {
        try {
          imageCaptureRef.current = new window.ImageCapture(videoTrack);
        } catch {
          imageCaptureRef.current = null;
        }
      }
    }

    const el = captureVideoRef.current;
    if (!el) return;
    el.muted = true;
    el.setAttribute("muted", "");
    el.playsInline = true;
    el.setAttribute("playsinline", "true");
    el.setAttribute("webkit-playsinline", "true");
    el.onenterpictureinpicture = () => {
      if (isMountedRef.current) setIsPipActive(true);
    };
    el.onleavepictureinpicture = () => {
      if (isMountedRef.current) setIsPipActive(false);
    };
    el.onloadedmetadata = () => {
      el.play().catch(() => {});
    };
    el.srcObject = videoTrack ? new MediaStream([videoTrack]) : null;
    if (videoTrack) {
      el.play().catch(() => {});
    }
  }, []);

  const postRelayStatus = useCallback(
    async (extra: { error?: string } = {}) => {
      const activeId = activeRoomIdRef.current;
      if (!activeId) return;
      try {
        await fetch(`/api/relay/${encodeURIComponent(activeId)}/status`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            mode: currentModeRef.current,
            facing: currentFacingRef.current,
            hostPeerId: hostPeerIdRef.current || null,
            ...(extra.error ? { error: extra.error } : {}),
          }),
        });
      } catch {
        // Ignore transient network errors on status broadcast.
      }
    },
    []
  );

  const sendStatusToViewer = useCallback(
    (extra: { error?: string } = {}) => {
      const conn = activeConnRef.current;
      if (conn && conn.open) {
        conn.send({
          type: "STATUS",
          mode: currentModeRef.current,
          facing: currentFacingRef.current,
          ...extra,
        });
      }
      void postRelayStatus(extra);
    },
    [postRelayStatus]
  );

  const attachCameraTrackLifecycle = useCallback(
    (track: MediaStreamTrack) => {
      track.onmute = () => {
        const msg = formatHostBackgroundStatus(
          currentModeRef.current,
          typeof document !== "undefined" &&
            document.visibilityState === "hidden",
          true
        );
        if (msg && isSharingRef.current) {
          sendStatusToViewer({ error: msg });
        }
      };
      track.onunmute = () => {
        if (isSharingRef.current) {
          sendStatusToViewer();
        }
      };
    },
    [sendStatusToViewer]
  );

  const attachCallDiagnostics = useCallback((call: MediaConnection) => {
    const pc = call.peerConnection;
    if (!pc) return;
    pc.oniceconnectionstatechange = () => {
      const state = pc.iceConnectionState;
      if (state === "connected" || state === "completed") {
        webrtcMediaConnectedRef.current = true;
      } else if (
        state === "failed" ||
        state === "disconnected" ||
        state === "closed"
      ) {
        webrtcMediaConnectedRef.current = false;
        if (state === "failed") {
          try {
            if (typeof pc.restartIce === "function") {
              pc.restartIce();
            }
          } catch {
            // Ignore ICE restart errors.
          }
        }
      }
    };
  }, []);

  const callConnectedViewer = useCallback(
    (peer: Peer, peerId: string) => {
      if (!localStreamRef.current) return;
      if (activeCallRef.current) {
        try {
          activeCallRef.current.close();
        } catch {
          // Ignore close error.
        }
      }
      const call = peer.call(peerId, localStreamRef.current);
      activeCallRef.current = call;
      attachCallDiagnostics(call);
    },
    [attachCallDiagnostics]
  );

  const buildCombinedStream = useCallback((videoTrack: MediaStreamTrack) => {
    const tracks: MediaStreamTrack[] = [videoTrack];
    if (micTrackRef.current && micTrackRef.current.readyState === "live") {
      tracks.push(micTrackRef.current);
    }
    return new MediaStream(tracks);
  }, []);

  const replaceWebRTCVideoTrack = useCallback(
    async (newTrack: MediaStreamTrack) => {
      const nextStream = buildCombinedStream(newTrack);
      localStreamRef.current = nextStream;
      attachVideoCaptureSource(newTrack);

      const call = activeCallRef.current;
      let replaced = false;

      if (call && call.peerConnection) {
        const senders = call.peerConnection.getSenders();
        const videoSender =
          senders.find((s) => s.track && s.track.kind === "video") ||
          senders.find((s) => !s.track);

        if (videoSender) {
          try {
            await videoSender.replaceTrack(newTrack);
            replaced = true;
          } catch {
            replaced = false;
          }
        }
      }

      if (
        !replaced &&
        hostPeerRef.current &&
        !hostPeerRef.current.destroyed &&
        activeConnRef.current &&
        activeConnRef.current.open
      ) {
        callConnectedViewer(hostPeerRef.current, activeConnRef.current.peer);
      }
    },
    [attachVideoCaptureSource, buildCombinedStream, callConnectedViewer]
  );

  const stopRelayAudioPump = useCallback(() => {
    if (relayAudioProcRef.current) {
      try {
        relayAudioProcRef.current.disconnect();
      } catch {
        // Ignore disconnect error.
      }
      relayAudioProcRef.current = null;
    }
    if (relayAudioCtxRef.current) {
      try {
        void relayAudioCtxRef.current.close();
      } catch {
        // Ignore close error.
      }
      relayAudioCtxRef.current = null;
    }
    relayAudioInFlightRef.current = false;
  }, []);

  const startRelayAudioPump = useCallback((audioTrack: MediaStreamTrack) => {
    stopRelayAudioPump();
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (!AudioCtx) return;

      let ctx: AudioContext;
      try {
        ctx = new AudioCtx({ sampleRate: 16000 });
      } catch {
        ctx = new AudioCtx();
      }
      relayAudioCtxRef.current = ctx;
      ctx.onstatechange = () => {
        if (activeRoomIdRef.current && ctx.state === "suspended") {
          void ctx.resume().catch(() => {});
        }
      };

      const source = ctx.createMediaStreamSource(new MediaStream([audioTrack]));
      const processor = ctx.createScriptProcessor(4096, 1, 1);
      const silentSink = ctx.createGain();
      silentSink.gain.value = 0;

      processor.onaudioprocess = (event) => {
        if (!activeRoomIdRef.current) return;
        if (relayViewerCountRef.current <= 0) return;
        if (webrtcMediaConnectedRef.current) return;
        if (relayAudioInFlightRef.current) return;

        const inputData = event.inputBuffer.getChannelData(0);
        const pcm = float32ToInt16Pcm(inputData);
        const pcmBytes = new Uint8Array(pcm.byteLength);
        pcmBytes.set(new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength));
        relayAudioInFlightRef.current = true;

        const controller = new AbortController();
        const abortTimer = window.setTimeout(() => controller.abort(), 4000);

        void fetch(
          `/api/relay/${encodeURIComponent(activeRoomIdRef.current)}/audio`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/octet-stream",
              "x-sample-rate": String(ctx.sampleRate),
            },
            body: pcmBytes,
            signal: controller.signal,
          }
        )
          .catch(() => {})
          .finally(() => {
            window.clearTimeout(abortTimer);
            relayAudioInFlightRef.current = false;
          });
      };

      source.connect(processor);
      processor.connect(silentSink);
      silentSink.connect(ctx.destination);
      relayAudioProcRef.current = processor;
      void ctx.resume().catch(() => {});
    } catch {
      // Ignore Web Audio capture failures on restricted environments.
    }
  }, [stopRelayAudioPump]);

  const stopRelayTransport = useCallback(
    (notifyStop: boolean) => {
      if (relayEsRetryTimerRef.current !== null) {
        window.clearTimeout(relayEsRetryTimerRef.current);
        relayEsRetryTimerRef.current = null;
      }
      if (relayWorkerRef.current) {
        try {
          relayWorkerRef.current.terminate();
        } catch {
          // Ignore terminate error.
        }
        relayWorkerRef.current = null;
      }
      if (relayTimerRef.current !== null) {
        window.clearInterval(relayTimerRef.current);
        relayTimerRef.current = null;
      }
      if (relayEventSourceRef.current) {
        try {
          relayEventSourceRef.current.close();
        } catch {
          // Ignore close error.
        }
        relayEventSourceRef.current = null;
      }
      stopRelayAudioPump();

      const activeId = activeRoomIdRef.current;
      if (notifyStop && activeId) {
        void fetch(`/api/relay/${encodeURIComponent(activeId)}/stop`, {
          method: "POST",
        }).catch(() => {});
      }
      relayViewerCountRef.current = 0;
      relayUploadInFlightRef.current = false;
      webrtcMediaConnectedRef.current = false;
      activeRoomIdRef.current = "";
    },
    [stopRelayAudioPump]
  );

  const cleanupSession = useCallback(
    (notifyToast: boolean) => {
      if (retryIdTimerRef.current !== null) {
        window.clearTimeout(retryIdTimerRef.current);
        retryIdTimerRef.current = null;
      }
      hostPeerIdRef.current = "";
      stopRelayTransport(notifyToast);
      attachVideoCaptureSource(null);
      if (localStreamRef.current) {
        stopTracks(localStreamRef.current.getTracks());
        localStreamRef.current = null;
      }
      if (micTrackRef.current) {
        stopTracks([micTrackRef.current]);
        micTrackRef.current = null;
      }
      if (activeCallRef.current) {
        try {
          activeCallRef.current.close();
        } catch {
          // Ignore close error.
        }
        activeCallRef.current = null;
      }
      if (activeConnRef.current) {
        try {
          activeConnRef.current.close();
        } catch {
          // Ignore close error.
        }
        activeConnRef.current = null;
      }
      if (hostPeerRef.current) {
        try {
          hostPeerRef.current.destroy();
        } catch {
          // Ignore destroy error.
        }
        hostPeerRef.current = null;
      }
      if (wakeLockRef.current) {
        try {
          void wakeLockRef.current.release();
        } catch {
          // Ignore release error.
        }
        wakeLockRef.current = null;
      }

      if (
        typeof document !== "undefined" &&
        document.pictureInPictureElement === captureVideoRef.current
      ) {
        void document.exitPictureInPicture?.().catch(() => {});
      }

      stopSilentAudio();
      isSharingRef.current = false;
      hadMicRef.current = false;
      currentDeviceIdRef.current = "";
      if (isMountedRef.current) {
        setIsSharing(false);
        setViewerConnected(false);
        setShowFirefoxLink(false);
        setIsPipActive(false);
        if (notifyToast) {
          onToast("නවත්වන ලදී (Stopped)");
        }
      }
    },
    [
      attachVideoCaptureSource,
      onToast,
      stopRelayTransport,
      stopSilentAudio,
      stopTracks,
    ]
  );

  const captureMicrophone = useCallback(async () => {
    if (
      micTrackRef.current &&
      micTrackRef.current.readyState === "live"
    ) {
      return micTrackRef.current;
    }
    try {
      const audioStream = await requestUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: false,
      });
      return audioStream.getAudioTracks()[0] ?? null;
    } catch {
      try {
        const basicStream = await requestUserMedia({
          audio: true,
          video: false,
        });
        return basicStream.getAudioTracks()[0] ?? null;
      } catch {
        return null;
      }
    }
  }, []);

  const captureScreen = useCallback(async () => {
    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getDisplayMedia !== "function"
    ) {
      const err = new Error("getDisplayMedia unsupported");
      err.name = "NotSupportedError";
      throw err;
    }

    const primaryConstraints = getDisplayMediaConstraints(browserCaps);
    try {
      return await navigator.mediaDevices.getDisplayMedia(primaryConstraints);
    } catch (err) {
      if (
        err instanceof Error &&
        (err.name === "NotAllowedError" ||
          err.name === "AbortError" ||
          err.name === "NotSupportedError")
      ) {
        throw err;
      }
      return navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: false,
      });
    }
  }, [browserCaps]);

  const captureCamera = useCallback(
    async (
      facing: CameraFacing,
      previousDeviceId = "",
      preferExact = false
    ) => {
      const attempts = buildCameraConstraintAttempts(facing, preferExact);

      if (preferExact) {
        try {
          return await requestUserMedia(attempts[0]);
        } catch {
          // Continue to deviceId-based selection on mobile browsers.
        }

        try {
          if (
            typeof navigator !== "undefined" &&
            navigator.mediaDevices &&
            typeof navigator.mediaDevices.enumerateDevices === "function"
          ) {
            const devices = await navigator.mediaDevices.enumerateDevices();
            const altId = selectAlternateVideoDeviceId(
              devices,
              previousDeviceId,
              facing
            );
            if (altId) {
              return await requestUserMedia({
                video: { deviceId: { exact: altId } },
                audio: false,
              });
            }
          }
        } catch {
          // Continue to ideal/generic fallbacks.
        }
      }

      let lastErr: unknown;
      for (const constraints of attempts) {
        try {
          return await requestUserMedia(constraints);
        } catch (err) {
          lastErr = err;
          if (
            err instanceof Error &&
            (err.name === "NotAllowedError" ||
              err.name === "PermissionDeniedError")
          ) {
            throw err;
          }
        }
      }

      throw lastErr ?? new Error("Camera unavailable");
    },
    []
  );

  const captureCameraAndMic = useCallback(
    async (facing: CameraFacing) => {
      for (const constraints of buildCombinedMediaConstraintAttempts(facing)) {
        try {
          const combined = await requestUserMedia(constraints);
          const videoTrack = combined.getVideoTracks()[0] ?? null;
          const audioTrack = combined.getAudioTracks()[0] ?? null;
          if (videoTrack) {
            return { videoTrack, audioTrack };
          }
          stopTracks(combined.getTracks());
        } catch (err) {
          if (
            err instanceof Error &&
            (err.name === "NotAllowedError" ||
              err.name === "PermissionDeniedError")
          ) {
            break;
          }
        }
      }

      // Fall back to video-only camera if microphone is denied or unavailable.
      const camStream = await captureCamera(facing, "", false);
      const videoTrack = camStream.getVideoTracks()[0] ?? null;
      if (!videoTrack) {
        throw new Error("No camera video track");
      }
      return { videoTrack, audioTrack: null };
    },
    [captureCamera, stopTracks]
  );

  const attachScreenEndedHandler = useCallback(
    (track: MediaStreamTrack) => {
      track.onended = () => {
        if (isMountedRef.current && currentModeRef.current === "screen") {
          cleanupSession(true);
        }
      };
    },
    [cleanupSession]
  );

  const handleRemoteCommand = useCallback(
    async (cmd: unknown) => {
      if (typeof cmd !== "string") return;

      if (cmd === "SWITCH_TO_CAMERA" || cmd === "FLIP_CAMERA") {
        const prevFacing = currentFacingRef.current;
        const prevDeviceId = currentDeviceIdRef.current;
        const nextFacing =
          cmd === "FLIP_CAMERA"
            ? toggleCameraFacing(prevFacing)
            : prevFacing;

        // Release active camera/screen hardware BEFORE opening the opposite lens on mobile.
        const oldVideoTracks = localStreamRef.current
          ? localStreamRef.current.getVideoTracks()
          : [];
        stopTracks(oldVideoTracks);
        if (oldVideoTracks.length > 0) {
          await new Promise((resolve) => window.setTimeout(resolve, 160));
        }

        try {
          const camStream = await captureCamera(
            nextFacing,
            prevDeviceId,
            cmd === "FLIP_CAMERA"
          );
          const newTrack = camStream.getVideoTracks()[0];
          if (!newTrack) {
            throw new Error("No camera video track");
          }
          currentFacingRef.current = nextFacing;
          currentDeviceIdRef.current = newTrack.getSettings?.().deviceId ?? "";
          currentModeRef.current = "camera";
          attachCameraTrackLifecycle(newTrack);
          setActiveMode("camera");
          setScreenShareNeedsTap(false);
          await replaceWebRTCVideoTrack(newTrack);
          sendStatusToViewer();
        } catch (err) {
          const msg = formatMediaAccessError(err, browserCaps.supportsCamera);
          onToast(msg);
          sendStatusToViewer({ error: msg });
        }
      } else if (cmd === "SWITCH_TO_SCREEN") {
        if (!browserCaps.supportsScreenShare) {
          const unsupportedMsg =
            "Host දුරකථනයේ මෙම Browser එක Screen Share සඳහා සහය නොදක්වයි (Camera Mode සක්‍රීයයි)";
          onToast(unsupportedMsg);
          sendStatusToViewer({ error: unsupportedMsg });
          return;
        }
        try {
          const screenStream = await captureScreen();
          const newTrack = screenStream.getVideoTracks()[0];
          if (!newTrack) {
            throw new Error("No screen track");
          }
          const oldVideoTracks = localStreamRef.current
            ? localStreamRef.current.getVideoTracks()
            : [];
          stopTracks(oldVideoTracks);
          currentDeviceIdRef.current = "";
          currentModeRef.current = "screen";
          setActiveMode("screen");
          setShowFirefoxLink(false);
          setScreenShareNeedsTap(false);
          attachScreenEndedHandler(newTrack);
          await replaceWebRTCVideoTrack(newTrack);
          sendStatusToViewer();
        } catch {
          if (browserCaps.isAndroid && !browserCaps.isIOS) {
            setShowFirefoxLink(true);
          }
          setScreenShareNeedsTap(true);
          const screenBlockedMsg =
            "Host දුරකථනයේ 'තිරය පෙන්වන්න' Tap කර Entire Screen අවසරය ලබා දෙන්න";
          onToast(screenBlockedMsg);
          sendStatusToViewer({ error: screenBlockedMsg });
        }
      } else if (cmd === "REMOTE_STOP") {
        cleanupSession(true);
      }
    },
    [
      attachCameraTrackLifecycle,
      attachScreenEndedHandler,
      captureCamera,
      captureScreen,
      cleanupSession,
      onToast,
      replaceWebRTCVideoTrack,
      sendStatusToViewer,
      stopTracks,
    ]
  );

  const captureAndUploadRelayFrame = useCallback(async () => {
    if (!localStreamRef.current || !activeRoomIdRef.current) return;
    if (relayViewerCountRef.current <= 0) return;
    if (webrtcMediaConnectedRef.current) return;
    if (relayUploadInFlightRef.current) return;

    const canvas = captureCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let frameSource: CanvasImageSource | null = null;
    let srcW = 0;
    let srcH = 0;
    let closeAfterDraw: (() => void) | null = null;

    // 1. Prefer MediaStreamTrackProcessor VideoFrame so Android Home Screen capture works in background.
    if (latestVideoFrameRef.current) {
      const vFrame = latestVideoFrameRef.current;
      latestVideoFrameRef.current = null;
      const w = vFrame.displayWidth ?? vFrame.codedWidth ?? 0;
      const h = vFrame.displayHeight ?? vFrame.codedHeight ?? 0;
      if (w > 0 && h > 0) {
        frameSource = vFrame;
        srcW = w;
        srcH = h;
        closeAfterDraw = () => {
          try {
            vFrame.close();
          } catch {
            // Ignore close error.
          }
        };
      } else {
        try {
          vFrame.close();
        } catch {
          // Ignore close error.
        }
      }
    }

    // 2. Fallback to ImageCapture.grabFrame() guarded by timeout so backgrounded screen tracks can't hang.
    if (!frameSource && imageCaptureRef.current && !grabInFlightRef.current) {
      grabInFlightRef.current = true;
      try {
        const bitmap = await Promise.race([
          imageCaptureRef.current.grabFrame(),
          new Promise<null>((resolve) =>
            window.setTimeout(() => resolve(null), 900)
          ),
        ]);
        if (bitmap) {
          frameSource = bitmap;
          srcW = bitmap.width;
          srcH = bitmap.height;
          closeAfterDraw = () => {
            try {
              bitmap.close();
            } catch {
              // Ignore close error.
            }
          };
        }
      } catch {
        frameSource = null;
      } finally {
        grabInFlightRef.current = false;
      }
    }

    // 3. Fallback to DOM <video> element (Firefox/Safari).
    if (!frameSource) {
      const videoEl = captureVideoRef.current;
      if (videoEl && videoEl.readyState >= 2 && videoEl.videoWidth > 0) {
        frameSource = videoEl;
        srcW = videoEl.videoWidth;
        srcH = videoEl.videoHeight;
      }
    }

    if (!frameSource || srcW <= 0 || srcH <= 0) {
      closeAfterDraw?.();
      return;
    }

    const maxW = 540;
    const scale = srcW > maxW ? maxW / srcW : 1;
    const targetW = Math.max(160, Math.round(srcW * scale));
    const targetH = Math.max(120, Math.round(srcH * scale));
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    ctx.drawImage(frameSource, 0, 0, targetW, targetH);
    closeAfterDraw?.();

    const uploadBlob = (blob: Blob | null) => {
      if (!blob || !activeRoomIdRef.current) {
        relayUploadInFlightRef.current = false;
        return;
      }
      const controller = new AbortController();
      const abortTimer = window.setTimeout(() => controller.abort(), 4000);
      void fetch(
        `/api/relay/${encodeURIComponent(activeRoomIdRef.current)}/frame`,
        {
          method: "POST",
          headers: { "Content-Type": "image/jpeg" },
          body: blob,
          signal: controller.signal,
        }
      )
        .catch(() => {})
        .finally(() => {
          window.clearTimeout(abortTimer);
          relayUploadInFlightRef.current = false;
        });
    };

    relayUploadInFlightRef.current = true;
    if (typeof canvas.toBlob === "function") {
      canvas.toBlob(
        (blob) => {
          if (blob) {
            uploadBlob(blob);
          } else {
            uploadBlob(dataUrlToJpegBlob(canvas.toDataURL("image/jpeg", 0.62)));
          }
        },
        "image/jpeg",
        0.62
      );
    } else {
      uploadBlob(dataUrlToJpegBlob(canvas.toDataURL("image/jpeg", 0.62)));
    }
  }, []);

  const connectHostEventSource = useCallback(
    (activeRoomId: string) => {
      if (relayEventSourceRef.current) {
        try {
          relayEventSourceRef.current.close();
        } catch {
          // Ignore close error.
        }
        relayEventSourceRef.current = null;
      }
      if (relayEsRetryTimerRef.current !== null) {
        window.clearTimeout(relayEsRetryTimerRef.current);
        relayEsRetryTimerRef.current = null;
      }
      if (activeRoomIdRef.current !== activeRoomId) return;

      const es = new EventSource(
        `/api/relay/${encodeURIComponent(activeRoomId)}/host-events`
      );
      relayEventSourceRef.current = es;

      es.addEventListener("presence", (event) => {
        try {
          const parsed = JSON.parse((event as MessageEvent).data) as {
            viewerCount?: number;
          };
          const count = Number(parsed.viewerCount || 0);
          relayViewerCountRef.current = count;
          if (isMountedRef.current) {
            setViewerConnected(
              count > 0 || Boolean(activeConnRef.current?.open)
            );
          }
        } catch {
          // Ignore malformed presence payload.
        }
      });

      es.addEventListener("command", (event) => {
        try {
          const parsed = JSON.parse((event as MessageEvent).data) as {
            command?: unknown;
          };
          if (isValidRemoteCommand(parsed.command)) {
            void handleRemoteCommand(parsed.command);
          }
        } catch {
          // Ignore malformed command payload.
        }
      });

      es.onerror = () => {
        if (
          es.readyState === EventSource.CLOSED &&
          activeRoomIdRef.current === activeRoomId &&
          relayEsRetryTimerRef.current === null
        ) {
          relayEsRetryTimerRef.current = window.setTimeout(() => {
            relayEsRetryTimerRef.current = null;
            if (activeRoomIdRef.current === activeRoomId) {
              connectHostEventSource(activeRoomId);
            }
          }, 2000);
        }
      };
    },
    [handleRemoteCommand]
  );

  const setupRelayTransport = useCallback(
    (activeRoomId: string) => {
      activeRoomIdRef.current = activeRoomId;
      void postRelayStatus();
      connectHostEventSource(activeRoomId);

      if (!captureCanvasRef.current) {
        captureCanvasRef.current = document.createElement("canvas");
      }

      const startIntervalFallback = () => {
        if (relayTimerRef.current === null && activeRoomIdRef.current) {
          relayTimerRef.current = window.setInterval(() => {
            void captureAndUploadRelayFrame();
          }, 125);
        }
      };

      // Use a Web Worker ticker so Android backgrounding during Home Screen share doesn't throttle capture.
      try {
        const blob = new Blob(
          ["setInterval(() => postMessage(1), 125);"],
          { type: "application/javascript" }
        );
        const workerUrl = URL.createObjectURL(blob);
        const worker = new Worker(workerUrl);
        URL.revokeObjectURL(workerUrl);
        worker.onmessage = () => {
          void captureAndUploadRelayFrame();
        };
        worker.onerror = () => {
          try {
            worker.terminate();
          } catch {
            // Ignore terminate error.
          }
          if (relayWorkerRef.current === worker) {
            relayWorkerRef.current = null;
          }
          startIntervalFallback();
        };
        relayWorkerRef.current = worker;
      } catch {
        startIntervalFallback();
      }
    },
    [captureAndUploadRelayFrame, connectHostEventSource, postRelayStatus]
  );

  const setupPeerHost = useCallback(
    (activeRoomId: string, attempt = 0) => {
      if (hostPeerRef.current) {
        try {
          hostPeerRef.current.destroy();
        } catch {
          // Ignore destroy error.
        }
        hostPeerRef.current = null;
      }
      hostPeerIdRef.current = "";

      if (!browserCaps.supportsWebRTC) {
        return;
      }

      let peer: Peer;
      try {
        const targetPeerId = buildHostPeerId(activeRoomId, attempt);
        peer = new Peer(targetPeerId, PEER_CONFIG);
      } catch {
        return;
      }
      hostPeerRef.current = peer;

      peer.on("open", (assignedId) => {
        if (!isMountedRef.current || hostPeerRef.current !== peer) return;
        hostPeerIdRef.current = assignedId;
        void postRelayStatus();
      });

      peer.on("connection", (conn) => {
        if (activeConnRef.current && activeConnRef.current !== conn) {
          try {
            activeConnRef.current.close();
          } catch {
            // Ignore close error.
          }
        }
        activeConnRef.current = conn;

        const handleOpen = () => {
          if (isMountedRef.current) {
            setViewerConnected(true);
          }
          sendStatusToViewer();
          callConnectedViewer(peer, conn.peer);
        };

        if (conn.open) {
          handleOpen();
        } else {
          conn.on("open", handleOpen);
        }

        conn.on("data", (data) => {
          void handleRemoteCommand(data);
        });

        conn.on("close", () => {
          if (activeConnRef.current === conn) {
            activeConnRef.current = null;
            webrtcMediaConnectedRef.current = false;
            if (isMountedRef.current) {
              setViewerConnected(relayViewerCountRef.current > 0);
            }
          }
        });
      });

      peer.on("error", (err) => {
        if (!isMountedRef.current || hostPeerRef.current !== peer) return;

        if (err.type === "unavailable-id" && attempt < 4) {
          hostPeerIdRef.current = "";
          retryIdTimerRef.current = window.setTimeout(() => {
            if (isMountedRef.current && localStreamRef.current) {
              setupPeerHost(activeRoomId, attempt + 1);
            }
          }, 400);
        }
      });

      peer.on("disconnected", () => {
        if (hostPeerRef.current === peer && !peer.destroyed) {
          peer.reconnect();
        }
      });
    },
    [callConnectedViewer, handleRemoteCommand, postRelayStatus, sendStatusToViewer]
  );

  const recoverInterruptedTracks = useCallback(async () => {
    if (!isSharingRef.current || isRecoveringTracksRef.current) return;
    isRecoveringTracksRef.current = true;

    try {
      const currentVideoTrack = localStreamRef.current?.getVideoTracks()[0];
      if (
        currentModeRef.current === "camera" &&
        shouldRecoverMediaTrack(
          isSharingRef.current,
          document.visibilityState === "visible",
          currentVideoTrack?.readyState
        )
      ) {
        try {
          const camStream = await captureCamera(
            currentFacingRef.current,
            currentDeviceIdRef.current
          );
          const newTrack = camStream.getVideoTracks()[0];
          if (newTrack && isSharingRef.current) {
            currentDeviceIdRef.current =
              newTrack.getSettings?.().deviceId ?? "";
            attachCameraTrackLifecycle(newTrack);
            await replaceWebRTCVideoTrack(newTrack);
            sendStatusToViewer();
          }
        } catch {
          // Keep session alive even if OS temporarily withholds camera access.
        }
      }

      if (
        hadMicRef.current &&
        shouldRecoverMediaTrack(
          isSharingRef.current,
          document.visibilityState === "visible",
          micTrackRef.current?.readyState
        )
      ) {
        try {
          const newMic = await captureMicrophone();
          if (newMic && isSharingRef.current) {
            micTrackRef.current = newMic;
            const call = activeCallRef.current;
            if (call && call.peerConnection) {
              const audioSender = call.peerConnection
                .getSenders()
                .find((s) => s.track && s.track.kind === "audio");
              if (audioSender) {
                await audioSender.replaceTrack(newMic).catch(() => {});
              }
            }
            if (localStreamRef.current) {
              const vid = localStreamRef.current.getVideoTracks()[0];
              if (vid) {
                localStreamRef.current = buildCombinedStream(vid);
              }
            }
            startRelayAudioPump(newMic);
          }
        } catch {
          // Ignore mic recovery failure.
        }
      }
    } finally {
      isRecoveringTracksRef.current = false;
    }
  }, [
    attachCameraTrackLifecycle,
    buildCombinedStream,
    captureCamera,
    captureMicrophone,
    replaceWebRTCVideoTrack,
    sendStatusToViewer,
    startRelayAudioPump,
  ]);

  useEffect(() => {
    isMountedRef.current = true;
    bgVideoRef.current?.play().catch(() => {});

    const handleVisibility = () => {
      if (!isSharingRef.current) return;

      if (relayAudioCtxRef.current?.state === "suspended") {
        void relayAudioCtxRef.current.resume().catch(() => {});
      }
      if (keepAliveCtxRef.current?.state === "suspended") {
        void keepAliveCtxRef.current.resume().catch(() => {});
      }
      if (keepAliveAudioRef.current?.paused) {
        void keepAliveAudioRef.current.play().catch(() => {});
      }

      if (document.visibilityState === "visible") {
        void requestWakeLock();
        bgVideoRef.current?.play().catch(() => {});
        captureVideoRef.current?.play().catch(() => {});

        if (
          activeRoomIdRef.current &&
          (!relayEventSourceRef.current ||
            relayEventSourceRef.current.readyState === EventSource.CLOSED)
        ) {
          connectHostEventSource(activeRoomIdRef.current);
          void postRelayStatus();
        }
        if (
          hostPeerRef.current &&
          hostPeerRef.current.disconnected &&
          !hostPeerRef.current.destroyed
        ) {
          hostPeerRef.current.reconnect();
        }
        void recoverInterruptedTracks();
      }
    };

    document.addEventListener("visibilitychange", handleVisibility);
    window.addEventListener("focus", handleVisibility);
    window.addEventListener("pageshow", handleVisibility);
    return () => {
      isMountedRef.current = false;
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("focus", handleVisibility);
      window.removeEventListener("pageshow", handleVisibility);
      cleanupSession(false);
    };
  }, [
    cleanupSession,
    connectHostEventSource,
    postRelayStatus,
    recoverInterruptedTracks,
    requestWakeLock,
  ]);

  const beginHostSession = async (preferredMode: StreamMode) => {
    bgVideoRef.current?.play().catch(() => {});

    let videoTrack: MediaStreamTrack | null = null;
    let micTrack: MediaStreamTrack | null = null;
    let fellBackToCamera = false;

    if (preferredMode === "screen") {
      const strategy = resolveScreenShareStrategy(browserCaps);
      if (strategy === "unsupported") {
        onToast(
          hostNotice ??
            formatMediaAccessError(null, browserCaps.supportsCamera)
        );
        return;
      }

      if (strategy === "screen") {
        // CRITICAL: Request getDisplayMedia() FIRST before any async mic prompt so browser user activation does not expire!
        try {
          const screenStream = await captureScreen();
          videoTrack = screenStream.getVideoTracks()[0] ?? null;
          if (!videoTrack) throw new Error("No screen track");
          currentDeviceIdRef.current = "";
          currentModeRef.current = "screen";
          setActiveMode("screen");
          setShowFirefoxLink(false);
          setScreenShareNeedsTap(false);
          attachScreenEndedHandler(videoTrack);

          micTrack = await captureMicrophone();
          micTrackRef.current = micTrack;
          hadMicRef.current = Boolean(micTrack);
        } catch (screenErr) {
          const isCancelled =
            screenErr instanceof Error &&
            (screenErr.name === "NotAllowedError" ||
              screenErr.name === "AbortError");
          const isUnsupported =
            screenErr instanceof Error &&
            (screenErr.name === "NotSupportedError" ||
              screenErr.name === "TypeError");

          if (isCancelled) {
            if (browserCaps.isAndroid && !browserCaps.isIOS) {
              setShowFirefoxLink(true);
            }
            onToast("Screen Share අවලංගු විය — 'Entire screen' තෝරා Allow කරන්න");
            return;
          }

          if (isUnsupported && browserCaps.supportsCamera) {
            fellBackToCamera = true;
          } else {
            if (browserCaps.isAndroid && !browserCaps.isIOS) {
              setShowFirefoxLink(true);
            }
            onToast(
              "මෙම Browser එකෙන් Home Screen Share අවසර නොමැත (කැමරාව භාවිතා කරන්න)"
            );
            return;
          }
        }
      } else {
        fellBackToCamera = true;
      }
    }

    if (preferredMode === "camera" || fellBackToCamera) {
      try {
        currentFacingRef.current = "environment";
        const { videoTrack: camVideo, audioTrack: camAudio } =
          await captureCameraAndMic("environment");
        videoTrack = camVideo;
        micTrack = camAudio;
        micTrackRef.current = camAudio;
        hadMicRef.current = Boolean(camAudio);
        currentDeviceIdRef.current = videoTrack.getSettings?.().deviceId ?? "";
        currentModeRef.current = "camera";
        attachCameraTrackLifecycle(videoTrack);
        setActiveMode("camera");
        setShowFirefoxLink(false);
        setScreenShareNeedsTap(false);
      } catch (camErr) {
        if (micTrackRef.current) {
          stopTracks([micTrackRef.current]);
          micTrackRef.current = null;
        }
        hadMicRef.current = false;
        onToast(formatMediaAccessError(camErr, browserCaps.supportsCamera));
        return;
      }
    }

    if (!videoTrack) {
      return;
    }

    localStreamRef.current = buildCombinedStream(videoTrack);
    attachVideoCaptureSource(videoTrack);

    isSharingRef.current = true;
    await requestWakeLock();
    startSilentAudio();

    const activeRoomId = resolveHostRoomId(roomId);
    setupRelayTransport(activeRoomId);
    if (micTrack) {
      startRelayAudioPump(micTrack);
    }
    setupPeerHost(activeRoomId);
    setIsSharing(true);

    // Attempt PiP automatically if browser kept user activation across permission grant.
    if (currentModeRef.current === "camera" && pipSupported) {
      const videoEl = captureVideoRef.current;
      if (videoEl && typeof videoEl.requestPictureInPicture === "function") {
        window.setTimeout(() => {
          void videoEl.play().then(() => videoEl.requestPictureInPicture()).catch(() => {});
        }, 120);
      }
    }

    if (fellBackToCamera) {
      onToast(
        "මෙම Browser එක Screen Share සඳහා සහය නොදක්වයි — කැමරාවෙන් ආරම්භ විය"
      );
    } else if (!micTrack) {
      onToast("Microphone අවසරය නොමැත — Audio රහිතව විකාශනය වේ");
    } else {
      onToast(
        currentModeRef.current === "camera"
          ? "කැමරාව සූදානම් — වෙනත් App එකකට යාමට PiP ඔබා Home Button ඔබන්න"
          : "තිරය සහ Audio සූදානම් — දැන් Home Button ඔබන්න"
      );
    }
  };

  const handleTogglePip = async () => {
    const videoEl = captureVideoRef.current;
    if (!videoEl || !pipSupported) {
      onToast("මෙම Browser එකේ PiP කවුළුවට ඉඩ නොමැත — Split Screen භාවිතා කරන්න");
      return;
    }
    try {
      if (document.pictureInPictureElement === videoEl) {
        await document.exitPictureInPicture();
        return;
      }
      await videoEl.play().catch(() => {});
      await videoEl.requestPictureInPicture();
      onToast("PiP කවුළුව සක්‍රීයයි — දැන් Phone එකේ Home Button ඔබන්න");
    } catch {
      onToast("PiP ආරම්භ කළ නොහැක — Phone එකේ Split Screen භාවිතා කරන්න");
    }
  };

  return (
    <main
      id="mode-host"
      data-testid="host-view"
      data-sharing={isSharing ? "true" : "false"}
      className="relative h-dvh w-full overflow-hidden bg-black"
    >
      <video
        ref={captureVideoRef}
        aria-hidden="true"
        autoPlay
        muted
        playsInline
        className="pointer-events-none fixed right-2 bottom-2 h-24 w-24 opacity-[0.02]"
      />

      {!bgVideoFailed ? (
        <video
          ref={bgVideoRef}
          id="hostBgVideo"
          src={videoSource}
          autoPlay
          loop
          muted
          playsInline
          onError={() => setBgVideoFailed(true)}
          className="absolute inset-0 h-full w-full bg-black object-cover"
        />
      ) : (
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-b from-slate-900 via-[#0b0f19] to-black"
        />
      )}

      <div className="pointer-events-none fixed top-0 right-0 left-0 z-20 flex flex-col gap-3">
        <div className="host-top-strip pointer-events-auto flex flex-wrap items-center justify-between gap-2 bg-black/35 px-3 py-2 backdrop-blur-md">
          <div className="flex flex-wrap items-center gap-2">
            {!isSharing ? (
              <>
                <button
                  id="hostStartCameraBtn"
                  type="button"
                  onClick={() => void beginHostSession("camera")}
                  className="flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-full bg-blue-600 px-4 py-2 text-xs font-semibold whitespace-nowrap text-white transition-transform duration-150 hover:bg-blue-700 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 sm:text-sm"
                >
                  <Camera className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>කැමරාව (Camera)</span>
                </button>

                <button
                  id="hostStartBtn"
                  type="button"
                  onClick={() => void beginHostSession("screen")}
                  className="flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-full border border-white/30 bg-slate-900/70 px-4 py-2 text-xs font-semibold whitespace-nowrap text-white transition-transform duration-150 hover:bg-slate-900/90 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 sm:text-sm"
                >
                  <Monitor className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>තිරය පෙන්වන්න (Start)</span>
                </button>
              </>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-lg border border-white/15 bg-slate-900/75 px-3 py-1.5 text-xs font-medium whitespace-nowrap text-slate-100">
                  {viewerConnected
                    ? activeMode === "camera"
                      ? "සම්බන්ධයි • කැමරාව"
                      : "සම්බන්ධයි • තිරය"
                    : "Viewer සම්බන්ධ වන තෙක් රැඳී සිටී..."}
                </span>

                {activeMode === "camera" && (
                  <>
                    <button
                      id="hostFlipCamBtn"
                      type="button"
                      onClick={() => void handleRemoteCommand("FLIP_CAMERA")}
                      className="flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-full border border-white/25 bg-slate-900/80 px-3 py-1.5 text-xs font-semibold whitespace-nowrap text-white hover:bg-slate-800 active:scale-[0.97]"
                    >
                      <RefreshCw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>Selfie / Back</span>
                    </button>

                    {pipSupported && (
                      <button
                        id="hostPipBtn"
                        type="button"
                        onClick={() => void handleTogglePip()}
                        className={`flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold whitespace-nowrap text-white active:scale-[0.97] ${
                          isPipActive
                            ? "border border-emerald-400/50 bg-emerald-600/90 hover:bg-emerald-700"
                            : "border border-amber-400/50 bg-amber-600/90 hover:bg-amber-700"
                        }`}
                      >
                        <PictureInPicture2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>{isPipActive ? "PiP සක්‍රීයයි" : "වෙනත් App (PiP)"}</span>
                      </button>
                    )}

                    {browserCaps.supportsScreenShare && (
                      <button
                        id="hostSwitchScreenBtn"
                        type="button"
                        onClick={() => void handleRemoteCommand("SWITCH_TO_SCREEN")}
                        className="flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-full border border-blue-400/40 bg-blue-600/85 px-3 py-1.5 text-xs font-semibold whitespace-nowrap text-white hover:bg-blue-700 active:scale-[0.97]"
                      >
                        <Monitor className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>තිරය (Screen)</span>
                      </button>
                    )}
                  </>
                )}
              </div>
            )}

            {showFirefoxLink && browserCaps.isAndroid && !browserCaps.isIOS && (
              <a
                id="firefoxLink"
                href={FIREFOX_ANDROID_LINK}
                className="rounded-lg bg-black/55 px-2.5 py-1.5 text-xs font-medium whitespace-nowrap text-amber-400 underline"
              >
                Full Screen Share සඳහා Firefox ගන්න
              </a>
            )}
          </div>
        </div>

        {isSharing && activeMode === "screen" && (
          <div className="pointer-events-none mx-auto w-[calc(100%-2rem)] max-w-md rounded-2xl border border-emerald-400/35 bg-slate-950/85 px-4 py-3 text-center text-xs leading-relaxed font-medium text-emerald-200 backdrop-blur-md">
            තිරය සජීවීව විකාශනය වේ — දැන් Phone එකේ{" "}
            <strong className="font-bold text-white">Home Button</strong> ඔබා
            Home Screen හෝ වෙනත් App වෙත යන්න.
          </div>
        )}

        {isSharing && activeMode === "camera" && !screenShareNeedsTap && (
          <div className="pointer-events-auto mx-auto w-[calc(100%-2rem)] max-w-md rounded-2xl border border-blue-400/30 bg-slate-950/85 px-4 py-3 text-center text-xs leading-relaxed font-medium text-slate-200 backdrop-blur-md">
            {isPipActive ? (
              <>
                <strong className="text-emerald-300">PiP කවුළුව සක්‍රීයයි!</strong>{" "}
                දැන් Phone එකේ <strong className="text-white">Home Button</strong> ඔබා
                Home Screen හෝ වෙනත් App එකකට යන්න.
              </>
            ) : pipSupported ? (
              <>
                වෙනත් App එකකට යාමට ඉහත{" "}
                <strong className="text-amber-300">වෙනත් App (PiP)</strong> ඔබා{" "}
                <strong className="text-white">Home Button</strong> ඔබන්න (Browser එක සම්පූර්ණයෙන් වැසුවහොත් OS මගින් කැමරාව විරාම ගන්වයි — 100% පසුබිම් කැමරාව සඳහා Split Screen හෝ Native APK අවශ්‍ය වේ).
              </>
            ) : (
              <>
                වෙනත් App භාවිතා කරන විට කැමරාව දිගටම තබාගැනීමට Phone එකේ{" "}
                <strong className="text-white">Split Screen (දෙකට බෙදා)</strong> භාවිතා කරන්න.
              </>
            )}
          </div>
        )}

        {isSharing && screenShareNeedsTap && activeMode === "camera" && browserCaps.supportsScreenShare && (
          <div className="pointer-events-auto mx-auto w-[calc(100%-2rem)] max-w-sm rounded-2xl border border-blue-400/45 bg-slate-950/95 p-4 text-center shadow-2xl backdrop-blur-md">
            <p className="mb-3 text-xs leading-relaxed text-slate-200">
              Viewer විසින් Phone එකේ Home Screen එක ඉල්ලා ඇත. තිරය පෙන්වීමට පහත බොත්තම ඔබා{" "}
              <strong className="text-white">Entire screen</strong> තෝරන්න.
            </p>
            <button
              id="hostShareScreenPromptBtn"
              type="button"
              onClick={() => void handleRemoteCommand("SWITCH_TO_SCREEN")}
              className="flex min-h-[44px] w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-blue-700 active:scale-[0.98]"
            >
              <Monitor className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Home Screen පෙන්වන්න (Tap Here)</span>
            </button>
          </div>
        )}
      </div>

      {hostNotice && (
        <div className="fixed right-3 bottom-4 left-3 z-20 rounded-xl border border-amber-400/35 bg-slate-950/90 px-4 py-3 text-xs leading-relaxed text-amber-200 backdrop-blur-md">
          {hostNotice}
        </div>
      )}
    </main>
  );
}
