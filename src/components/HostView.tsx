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

interface VideoFrameLike {
  displayWidth?: number;
  displayHeight?: number;
  codedWidth?: number;
  codedHeight?: number;
  close: () => void;
}

interface MediaStreamTrackProcessorLike {
  readable: ReadableStream<VideoFrameLike>;
}

const SILENT_LOOP_WAV =
  "data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA";

export function HostView({ roomId, customVideoUrl, onToast }: HostViewProps) {
  const captureVideoRef = useRef<HTMLVideoElement>(null);
  const bgVideoRef = useRef<HTMLVideoElement>(null);
  const captureCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const hostPeerRef = useRef<Peer | null>(null);
  const hostPeerIdRef = useRef("");
  const retryIdTimerRef = useRef<number | null>(null);
  const activeConnRef = useRef<DataConnection | null>(null);
  const activeCallRef = useRef<MediaConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const micTrackRef = useRef<MediaStreamTrack | null>(null);
  const imageCaptureRef = useRef<ImageCaptureLike | null>(null);
  const frameReaderAbortRef = useRef<AbortController | null>(null);
  const latestVideoFrameRef = useRef<VideoFrameLike | null>(null);
  const grabInFlightRef = useRef(false);
  const wakeLockRef = useRef<WakeLockSentinel | null>(null);

  const keepAliveCtxRef = useRef<AudioContext | null>(null);
  const keepAliveOscRef = useRef<OscillatorNode | null>(null);
  const keepAliveAudioRef = useRef<HTMLAudioElement | null>(null);

  const relayEventSourceRef = useRef<EventSource | null>(null);
  const relayWorkerRef = useRef<Worker | null>(null);
  const relayIntervalRef = useRef<number | null>(null);
  const relayUploadInFlightRef = useRef(false);
  const relayViewerCountRef = useRef(0);
  const webrtcMediaConnectedRef = useRef(false);
  const activeRoomIdRef = useRef("");

  const relayAudioCtxRef = useRef<AudioContext | null>(null);
  const relayAudioSourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const relayAudioProcRef = useRef<ScriptProcessorNode | null>(null);
  const relayAudioGainRef = useRef<GainNode | null>(null);

  const currentModeRef = useRef<StreamMode>("camera");
  const currentFacingRef = useRef<CameraFacing>("environment");
  const currentDeviceIdRef = useRef("");
  const hadMicRef = useRef(false);
  const isSharingRef = useRef(false);
  const isRecoveringTracksRef = useRef(false);
  const isMountedRef = useRef(true);

  const [isSharing, setIsSharing] = useState(false);
  const [activeMode, setActiveMode] = useState<StreamMode>("camera");
  const [viewerConnected, setViewerConnected] = useState(false);
  const [showFirefoxLink, setShowFirefoxLink] = useState(false);
  const [isPipActive, setIsPipActive] = useState(false);
  const [screenShareNeedsTap, setScreenShareNeedsTap] = useState(false);

  const videoSrc = customVideoUrl.trim() || DEFAULT_BG_VIDEO;
  const browserCaps = useMemo(() => detectBrowserCapabilities(), []);
  const hostNotice = useMemo(
    () => formatHostBrowserNotice(browserCaps),
    [browserCaps]
  );
  const pipSupported = useMemo(() => supportsPictureInPicture(), []);
  const screenSupported = browserCaps.supportsScreenShare;

  const stopTracks = useCallback((tracks: MediaStreamTrack[]) => {
    for (const track of tracks) {
      try {
        track.onended = null;
        track.onmute = null;
        track.onunmute = null;
        track.stop();
      } catch {
        // Ignore track stop errors.
      }
    }
  }, []);

  const stopFrameReader = useCallback(() => {
    if (frameReaderAbortRef.current) {
      try {
        frameReaderAbortRef.current.abort();
      } catch {
        // Ignore abort error.
      }
      frameReaderAbortRef.current = null;
    }
    if (latestVideoFrameRef.current) {
      try {
        latestVideoFrameRef.current.close();
      } catch {
        // Ignore close error.
      }
      latestVideoFrameRef.current = null;
    }
  }, []);

  const attachVideoCaptureSource = useCallback(
    (track: MediaStreamTrack | null) => {
      stopFrameReader();

      if (!track) {
        imageCaptureRef.current = null;
        if (captureVideoRef.current) {
          captureVideoRef.current.srcObject = null;
        }
        return;
      }

      const IC = (
        window as unknown as {
          ImageCapture?: new (t: MediaStreamTrack) => ImageCaptureLike;
        }
      ).ImageCapture;

      if (typeof IC === "function") {
        try {
          imageCaptureRef.current = new IC(track);
        } catch {
          imageCaptureRef.current = null;
        }
      } else {
        imageCaptureRef.current = null;
      }

      const Processor = (
        window as unknown as {
          MediaStreamTrackProcessor?: new (init: {
            track: MediaStreamTrack;
          }) => MediaStreamTrackProcessorLike;
        }
      ).MediaStreamTrackProcessor;

      if (typeof Processor === "function") {
        try {
          const proc = new Processor({ track });
          const reader = proc.readable.getReader();
          const abortCtrl = new AbortController();
          frameReaderAbortRef.current = abortCtrl;

          void (async () => {
            try {
              while (!abortCtrl.signal.aborted) {
                const { value, done } = await reader.read();
                if (done || abortCtrl.signal.aborted) {
                  value?.close();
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
              // Track ended or processor closed.
            } finally {
              try {
                await reader.cancel();
              } catch {
                // Ignore cancel error.
              }
            }
          })();
        } catch {
          // Fallback to ImageCapture / <video>.
        }
      }

      const videoEl = captureVideoRef.current;
      if (videoEl) {
        try {
          videoEl.srcObject = new MediaStream([track]);
          void videoEl.play().catch(() => {});
        } catch {
          // Ignore preview attach failure.
        }
      }
    },
    [stopFrameReader]
  );

  const postRelayStatus = useCallback(
    async (extra?: { error?: string }) => {
      const activeRoom = activeRoomIdRef.current;
      if (!activeRoom) return;
      try {
        await fetch(`/api/relay/${encodeURIComponent(activeRoom)}/status`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            mode: currentModeRef.current,
            facing: currentFacingRef.current,
            hostPeerId: hostPeerIdRef.current || null,
            ...(extra?.error ? { error: extra.error } : {}),
          }),
        });
      } catch {
        // Ignore transient relay status post errors.
      }
    },
    []
  );

  const sendStatusToViewer = useCallback(
    (extra?: { error?: string }) => {
      const conn = activeConnRef.current;
      if (conn && conn.open) {
        conn.send({
          type: "STATUS",
          mode: currentModeRef.current,
          facing: currentFacingRef.current,
          ...(extra?.error ? { error: extra.error } : {}),
        });
      }
      void postRelayStatus(extra);
    },
    [postRelayStatus]
  );

  const requestWakeLock = useCallback(async () => {
    try {
      if (typeof navigator !== "undefined" && "wakeLock" in navigator) {
        wakeLockRef.current = await navigator.wakeLock.request("screen");
      }
    } catch {
      // WakeLock unsupported or denied.
    }
  }, []);

  const startSilentAudio = useCallback(() => {
    try {
      if (!keepAliveAudioRef.current) {
        const audio = new Audio(SILENT_LOOP_WAV);
        audio.loop = true;
        audio.volume = 0.01;
        keepAliveAudioRef.current = audio;
      }
      void keepAliveAudioRef.current.play().catch(() => {});
    } catch {
      // Ignore audio element error.
    }

    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (!AudioCtx) return;

      if (!keepAliveCtxRef.current) {
        const ctx = new AudioCtx();
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        gain.gain.value = 0.0005;
        osc.frequency.value = 20;
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start();
        keepAliveCtxRef.current = ctx;
        keepAliveOscRef.current = osc;
      } else if (keepAliveCtxRef.current.state === "suspended") {
        void keepAliveCtxRef.current.resume().catch(() => {});
      }
    } catch {
      // Ignore AudioContext restriction.
    }
  }, []);

  const stopSilentAudio = useCallback(() => {
    if (keepAliveAudioRef.current) {
      try {
        keepAliveAudioRef.current.pause();
        keepAliveAudioRef.current.src = "";
      } catch {
        // Ignore pause errors.
      }
      keepAliveAudioRef.current = null;
    }
    if (keepAliveOscRef.current) {
      try {
        keepAliveOscRef.current.stop();
        keepAliveOscRef.current.disconnect();
      } catch {
        // Ignore stop errors.
      }
      keepAliveOscRef.current = null;
    }
    if (keepAliveCtxRef.current) {
      try {
        void keepAliveCtxRef.current.close();
      } catch {
        // Ignore close errors.
      }
      keepAliveCtxRef.current = null;
    }
  }, []);

  const stopRelayAudioPump = useCallback(() => {
    if (relayAudioProcRef.current) {
      try {
        relayAudioProcRef.current.onaudioprocess = null;
        relayAudioProcRef.current.disconnect();
      } catch {
        // Ignore disconnect errors.
      }
      relayAudioProcRef.current = null;
    }
    if (relayAudioSourceRef.current) {
      try {
        relayAudioSourceRef.current.disconnect();
      } catch {
        // Ignore disconnect errors.
      }
      relayAudioSourceRef.current = null;
    }
    if (relayAudioGainRef.current) {
      try {
        relayAudioGainRef.current.disconnect();
      } catch {
        // Ignore disconnect errors.
      }
      relayAudioGainRef.current = null;
    }
    if (relayAudioCtxRef.current) {
      try {
        void relayAudioCtxRef.current.close();
      } catch {
        // Ignore close errors.
      }
      relayAudioCtxRef.current = null;
    }
  }, []);

  const startRelayAudioPump = useCallback(
    (audioTrack: MediaStreamTrack | null) => {
      stopRelayAudioPump();
      if (!audioTrack) return;

      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (!AudioCtx) return;

      try {
        const ctx = new AudioCtx();
        if (ctx.state === "suspended") {
          void ctx.resume().catch(() => {});
        }
        const source = ctx.createMediaStreamSource(new MediaStream([audioTrack]));
        const proc = ctx.createScriptProcessor(4096, 1, 1);
        const zeroGain = ctx.createGain();
        zeroGain.gain.value = 0;

        proc.onaudioprocess = (event) => {
          const activeId = activeRoomIdRef.current;
          if (!activeId) return;
          if (relayViewerCountRef.current <= 0) return;
          if (webrtcMediaConnectedRef.current) return;

          const input = event.inputBuffer.getChannelData(0);
          const int16 = float32ToInt16Pcm(input);
          const bytes = new Uint8Array(
            int16.buffer,
            int16.byteOffset,
            int16.byteLength
          );
          const rawCopy = new Uint8Array(bytes.length);
          rawCopy.set(bytes);
          void fetch(`/api/relay/${encodeURIComponent(activeId)}/audio`, {
            method: "POST",
            headers: {
              "Content-Type": "application/octet-stream",
              "x-sample-rate": String(ctx.sampleRate),
            },
            body: rawCopy.buffer,
          }).catch(() => {});
        };

        source.connect(proc);
        proc.connect(zeroGain);
        zeroGain.connect(ctx.destination);

        relayAudioCtxRef.current = ctx;
        relayAudioSourceRef.current = source;
        relayAudioProcRef.current = proc;
        relayAudioGainRef.current = zeroGain;
      } catch {
        stopRelayAudioPump();
      }
    },
    [stopRelayAudioPump]
  );

  const stopRelayTransport = useCallback(
    (notifyStop: boolean) => {
      if (relayWorkerRef.current) {
        try {
          relayWorkerRef.current.terminate();
        } catch {
          // Ignore terminate error.
        }
        relayWorkerRef.current = null;
      }
      if (relayIntervalRef.current !== null) {
        window.clearInterval(relayIntervalRef.current);
        relayIntervalRef.current = null;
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
          // Continue to deviceId-based selection.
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
      throw lastErr;
    },
    []
  );

  const captureCameraAndMic = useCallback(
    async (facing: CameraFacing) => {
      const combinedAttempts = buildCombinedMediaConstraintAttempts(facing);
      for (const constraints of combinedAttempts) {
        try {
          const stream = await requestUserMedia(constraints);
          const videoTrack = stream.getVideoTracks()[0] ?? null;
          const audioTrack = stream.getAudioTracks()[0] ?? null;
          if (videoTrack) {
            return { videoTrack, audioTrack };
          }
        } catch (err) {
          if (
            err instanceof Error &&
            (err.name === "NotAllowedError" ||
              err.name === "PermissionDeniedError")
          ) {
            throw err;
          }
        }
      }

      const camOnly = await captureCamera(facing, currentDeviceIdRef.current);
      const camVideo = camOnly.getVideoTracks()[0];
      if (!camVideo) {
        throw new Error("No camera track");
      }
      const micAudio = await captureMicrophone();
      return { videoTrack: camVideo, audioTrack: micAudio };
    },
    [captureCamera, captureMicrophone]
  );

  const buildCombinedStream = useCallback((videoTrack: MediaStreamTrack) => {
    const tracks: MediaStreamTrack[] = [videoTrack];
    if (micTrackRef.current && micTrackRef.current.readyState === "live") {
      tracks.push(micTrackRef.current);
    }
    return new MediaStream(tracks);
  }, []);

  const callConnectedViewer = useCallback(
    (peer: Peer, targetPeerId: string) => {
      const stream = localStreamRef.current;
      if (!stream || peer.destroyed) return;
      if (activeCallRef.current) {
        try {
          activeCallRef.current.close();
        } catch {
          // Ignore close error.
        }
      }

      const call = peer.call(targetPeerId, stream);
      activeCallRef.current = call;
      call.on("close", () => {
        if (activeCallRef.current === call) {
          activeCallRef.current = null;
          webrtcMediaConnectedRef.current = false;
        }
      });

      const pc = (call as unknown as { peerConnection?: RTCPeerConnection })
        .peerConnection;
      if (pc) {
        const updateConnState = () => {
          webrtcMediaConnectedRef.current =
            pc.iceConnectionState === "connected" ||
            pc.iceConnectionState === "completed" ||
            pc.connectionState === "connected";
        };
        pc.addEventListener("iceconnectionstatechange", updateConnState);
        pc.addEventListener("connectionstatechange", updateConnState);
        updateConnState();
      }
    },
    []
  );

  const replaceWebRTCVideoTrack = useCallback(
    async (newTrack: MediaStreamTrack) => {
      const prevVideoTracks = localStreamRef.current
        ? localStreamRef.current
            .getVideoTracks()
            .filter((t) => t !== newTrack)
        : [];
      localStreamRef.current = buildCombinedStream(newTrack);
      attachVideoCaptureSource(newTrack);

      const call = activeCallRef.current;
      if (call && call.peerConnection) {
        const sender = call.peerConnection
          .getSenders()
          .find((s) => s.track && s.track.kind === "video");
        if (sender) {
          try {
            await sender.replaceTrack(newTrack);
            stopTracks(prevVideoTracks);
            return;
          } catch {
            // Fall through to re-call.
          }
        }
      }

      if (hostPeerRef.current && activeConnRef.current?.open) {
        callConnectedViewer(hostPeerRef.current, activeConnRef.current.peer);
      }
      stopTracks(prevVideoTracks);
    },
    [
      attachVideoCaptureSource,
      buildCombinedStream,
      callConnectedViewer,
      stopTracks,
    ]
  );

  const attachCameraTrackLifecycle = useCallback(
    (track: MediaStreamTrack) => {
      track.onmute = () => {
        if (!isSharingRef.current || currentModeRef.current !== "camera") return;
        const msg = formatHostBackgroundStatus(
          "camera",
          document.visibilityState === "hidden",
          true
        );
        if (msg) {
          sendStatusToViewer({ error: msg });
        }
      };
      track.onunmute = () => {
        if (!isSharingRef.current || currentModeRef.current !== "camera") return;
        sendStatusToViewer();
      };
      track.onended = () => {
        if (
          !isSharingRef.current ||
          currentModeRef.current !== "camera" ||
          document.visibilityState !== "visible"
        ) {
          return;
        }
        void captureCamera(currentFacingRef.current, currentDeviceIdRef.current)
          .then(async (s) => {
            const recovered = s.getVideoTracks()[0];
            if (recovered && isSharingRef.current) {
              currentDeviceIdRef.current =
                recovered.getSettings?.().deviceId ?? "";
              attachCameraTrackLifecycle(recovered);
              await replaceWebRTCVideoTrack(recovered);
              sendStatusToViewer();
            }
          })
          .catch(() => {});
      };
    },
    [captureCamera, replaceWebRTCVideoTrack, sendStatusToViewer]
  );

  const attachScreenEndedHandler = useCallback(
    (track: MediaStreamTrack) => {
      track.onended = () => {
        if (!isSharingRef.current) return;
        if (browserCaps.supportsCamera) {
          onToast("Screen Share අවසන් විය — කැමරාවට මාරු වෙමින්...");
          void captureCamera(
            currentFacingRef.current,
            currentDeviceIdRef.current
          )
            .then(async (camStream) => {
              const newTrack = camStream.getVideoTracks()[0];
              if (!newTrack) throw new Error("No camera track");
              currentModeRef.current = "camera";
              currentDeviceIdRef.current =
                newTrack.getSettings?.().deviceId ?? "";
              attachCameraTrackLifecycle(newTrack);
              setActiveMode("camera");
              await replaceWebRTCVideoTrack(newTrack);
              sendStatusToViewer();
            })
            .catch(() => cleanupSession(false));
        } else {
          cleanupSession(false);
        }
      };
    },
    [
      attachCameraTrackLifecycle,
      browserCaps.supportsCamera,
      captureCamera,
      cleanupSession,
      onToast,
      replaceWebRTCVideoTrack,
      sendStatusToViewer,
    ]
  );

  const handleRemoteCommand = useCallback(
    async (data: unknown) => {
      if (!isValidRemoteCommand(data)) return;

      if (data === "SWITCH_TO_CAMERA" || data === "FLIP_CAMERA") {
        const prevDeviceId = currentDeviceIdRef.current;
        const nextFacing =
          data === "FLIP_CAMERA"
            ? toggleCameraFacing(currentFacingRef.current)
            : currentFacingRef.current;

        if (localStreamRef.current) {
          stopTracks(localStreamRef.current.getVideoTracks());
        }

        try {
          const camStream = await captureCamera(
            nextFacing,
            prevDeviceId,
            data === "FLIP_CAMERA"
          );
          const newTrack = camStream.getVideoTracks()[0];
          if (!newTrack) throw new Error("No camera video track");
          currentFacingRef.current = nextFacing;
          currentDeviceIdRef.current =
            newTrack.getSettings?.().deviceId ?? "";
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
      } else if (data === "SWITCH_TO_SCREEN") {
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
          if (!newTrack) throw new Error("No screen track");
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
      } else if (data === "REMOTE_STOP") {
        cleanupSession(true);
      }
    },
    [
      attachCameraTrackLifecycle,
      attachScreenEndedHandler,
      browserCaps.isAndroid,
      browserCaps.isIOS,
      browserCaps.supportsCamera,
      browserCaps.supportsScreenShare,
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

    if (latestVideoFrameRef.current) {
      const vFrame = latestVideoFrameRef.current;
      latestVideoFrameRef.current = null;
      const w = vFrame.displayWidth ?? vFrame.codedWidth ?? 0;
      const h = vFrame.displayHeight ?? vFrame.codedHeight ?? 0;
      if (w > 0 && h > 0) {
        frameSource = vFrame as unknown as CanvasImageSource;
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

    const maxW = currentModeRef.current === "screen" ? 960 : 720;
    const scale = srcW > maxW ? maxW / srcW : 1;
    const targetW = Math.max(160, Math.round(srcW * scale));
    const targetH = Math.max(120, Math.round(srcH * scale));
    if (canvas.width !== targetW) canvas.width = targetW;
    if (canvas.height !== targetH) canvas.height = targetH;

    try {
      ctx.drawImage(frameSource, 0, 0, targetW, targetH);
    } finally {
      closeAfterDraw?.();
    }

    const quality = currentModeRef.current === "screen" ? 0.65 : 0.58;
    const blob = await new Promise<Blob | null>((resolve) => {
      if (typeof canvas.toBlob === "function") {
        canvas.toBlob((result) => resolve(result), "image/jpeg", quality);
      } else {
        resolve(dataUrlToJpegBlob(canvas.toDataURL("image/jpeg", quality)));
      }
    });
    if (!blob || !activeRoomIdRef.current) return;

    relayUploadInFlightRef.current = true;
    try {
      await fetch(
        `/api/relay/${encodeURIComponent(activeRoomIdRef.current)}/frame`,
        {
          method: "POST",
          headers: { "Content-Type": "image/jpeg" },
          body: blob,
        }
      );
    } catch {
      // Ignore transient upload error.
    } finally {
      relayUploadInFlightRef.current = false;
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

      const es = new EventSource(
        `/api/relay/${encodeURIComponent(activeRoomId)}/host-events`
      );
      relayEventSourceRef.current = es;

      es.addEventListener("presence", (event) => {
        try {
          const parsed = JSON.parse((event as MessageEvent).data) as {
            viewerCount?: number;
          };
          const count = Number(parsed.viewerCount ?? 0);
          relayViewerCountRef.current = count;
          if (isMountedRef.current) {
            setViewerConnected(count > 0 || Boolean(activeConnRef.current?.open));
          }
          if (count > 0) {
            void postRelayStatus();
            void captureAndUploadRelayFrame();
          }
        } catch {
          // Ignore malformed presence event.
        }
      });

      es.addEventListener("command", (event) => {
        try {
          const parsed = JSON.parse((event as MessageEvent).data) as {
            command?: unknown;
          };
          void handleRemoteCommand(parsed.command);
        } catch {
          // Ignore malformed command event.
        }
      });
    },
    [captureAndUploadRelayFrame, handleRemoteCommand, postRelayStatus]
  );

  const setupRelayTransport = useCallback(
    (activeRoomId: string) => {
      activeRoomIdRef.current = activeRoomId;
      if (!captureCanvasRef.current && typeof document !== "undefined") {
        captureCanvasRef.current = document.createElement("canvas");
      }

      connectHostEventSource(activeRoomId);
      void postRelayStatus();

      const startIntervalFallback = () => {
        if (relayIntervalRef.current !== null) return;
        relayIntervalRef.current = window.setInterval(() => {
          void captureAndUploadRelayFrame();
        }, 280);
      };

      try {
        const blob = new Blob(
          ['setInterval(() => postMessage("tick"), 260);'],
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

      if (!browserCaps.supportsWebRTC) return;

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
            if (isMountedRef.current) {
              setViewerConnected(relayViewerCountRef.current > 0);
            }
          }
        });
      });

      peer.on("disconnected", () => {
        if (hostPeerRef.current === peer && !peer.destroyed) {
          peer.reconnect();
        }
      });
    },
    [
      browserCaps.supportsWebRTC,
      callConnectedViewer,
      handleRemoteCommand,
      postRelayStatus,
      sendStatusToViewer,
    ]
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

    if (!videoTrack) return;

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

    if (currentModeRef.current === "camera" && pipSupported) {
      const videoEl = captureVideoRef.current;
      if (videoEl && typeof videoEl.requestPictureInPicture === "function") {
        window.setTimeout(() => {
          void videoEl
            .play()
            .then(() => videoEl.requestPictureInPicture())
            .catch(() => {});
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
    if (!videoEl || typeof videoEl.requestPictureInPicture !== "function") {
      onToast("මෙම Browser එක PiP සඳහා සහය නොදක්වයි (Split Screen භාවිතා කරන්න)");
      return;
    }
    try {
      if (document.pictureInPictureElement === videoEl) {
        await document.exitPictureInPicture();
        setIsPipActive(false);
        return;
      }
      await videoEl.play().catch(() => {});
      await videoEl.requestPictureInPicture();
      setIsPipActive(true);
      onToast("PiP කවුළුව සක්‍රීයයි — දැන් Home Button ඔබා වෙනත් App එකකට යන්න");
    } catch {
      onToast(
        "PiP ක්‍රියාත්මක නොවීය — Android Recent Apps මගින් Split Screen භාවිතා කරන්න"
      );
    }
  };

  return (
    <main
      id="mode-host"
      className="relative flex min-h-dvh w-full items-center justify-center overflow-hidden bg-black px-4 py-6"
    >
      <video
        ref={bgVideoRef}
        src={videoSrc}
        autoPlay
        loop
        muted
        playsInline
        preload="auto"
        className="pointer-events-none fixed inset-0 z-0 h-dvh w-screen object-cover"
      />

      <video
        ref={captureVideoRef}
        autoPlay
        muted
        playsInline
        className="pointer-events-none fixed right-2 bottom-2 z-0 h-24 w-24 rounded-lg opacity-[0.02]"
      />

      <div className="pointer-events-none fixed inset-0 z-[1] bg-gradient-to-t from-black/70 via-black/35 to-black/65" />

      <div className="relative z-10 flex w-full max-w-sm flex-col items-center justify-center">
        {!isSharing ? (
          <div className="flex w-full flex-col items-center gap-3 rounded-2xl border border-white/15 bg-black/70 p-6 text-center backdrop-blur-md">
            <h1 className="text-lg font-bold text-white">
              CamGuard Pro • Host Device
            </h1>
            {roomId && (
              <p className="font-mono text-sm tracking-widest text-blue-300">
                Room: {roomId}
              </p>
            )}
            {hostNotice && (
              <p className="rounded-xl border border-amber-400/35 bg-amber-950/60 px-3 py-2 text-xs text-amber-200">
                {hostNotice}
              </p>
            )}
            {screenSupported && (
              <button
                id="startShareBtn"
                type="button"
                onClick={() => void beginHostSession("screen")}
                className="flex min-h-[52px] w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-blue-600 px-5 py-3 text-base font-bold text-white shadow-lg shadow-blue-950/50 transition-transform duration-150 hover:bg-blue-700 active:scale-[0.98]"
              >
                <Monitor className="h-5 w-5 shrink-0" aria-hidden="true" />
                <span>තිරය පෙන්වන්න (Screen)</span>
              </button>
            )}
            <button
              id="startCameraShareBtn"
              type="button"
              onClick={() => void beginHostSession("camera")}
              className="flex min-h-[52px] w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-white/25 bg-slate-900/90 px-5 py-3 text-base font-bold text-white transition-transform duration-150 hover:bg-slate-800 active:scale-[0.98]"
            >
              <Camera className="h-5 w-5 shrink-0" aria-hidden="true" />
              <span>කැමරාවෙන් ආරම්භ කරන්න</span>
            </button>
            {showFirefoxLink && (
              <a
                href={FIREFOX_ANDROID_LINK}
                className="text-xs font-medium text-blue-300 underline"
              >
                Firefox Android Install කරන්න (Screen Share සඳහා)
              </a>
            )}
          </div>
        ) : (
          <div className="flex w-full flex-col items-center gap-3 rounded-2xl border border-white/15 bg-black/70 p-6 text-center backdrop-blur-md">
            <div className="inline-flex items-center gap-2 rounded-full border border-emerald-400/35 bg-emerald-950/60 px-3.5 py-1 text-xs font-semibold text-emerald-300">
              <span className="h-2 w-2 rounded-full bg-emerald-400" />
              <span>
                {viewerConnected
                  ? "සම්බන්ධයි • Live"
                  : "Viewer සම්බන්ධ වන තෙක් රැඳී සිටී..."}
              </span>
            </div>

            <p className="text-sm font-semibold text-white">
              {activeMode === "screen"
                ? "තිරය (Screen) විකාශනය වේ"
                : "කැමරාව (Camera) විකාශනය වේ"}
            </p>

            {screenShareNeedsTap && screenSupported && (
              <button
                id="tapSwitchScreenBtn"
                type="button"
                onClick={() => void handleRemoteCommand("SWITCH_TO_SCREEN")}
                className="flex min-h-[44px] w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2 text-xs font-bold text-white hover:bg-blue-700"
              >
                <Monitor className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>තිරය පෙන්වන්න (Tap to Allow Screen)</span>
              </button>
            )}

            <div className="grid w-full grid-cols-2 gap-2.5 pt-1">
              {activeMode === "camera" && (
                <button
                  id="hostFlipCamBtn"
                  type="button"
                  onClick={() => void handleRemoteCommand("FLIP_CAMERA")}
                  className="flex min-h-[44px] cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-white/20 bg-slate-900/90 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800"
                >
                  <RefreshCw className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>Camera Flip</span>
                </button>
              )}

              {activeMode === "camera" && pipSupported && (
                <button
                  id="hostPipBtn"
                  type="button"
                  onClick={() => void handleTogglePip()}
                  className={`flex min-h-[44px] cursor-pointer items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold ${
                    isPipActive
                      ? "border-amber-300 bg-amber-500 text-slate-950"
                      : "border-amber-400/40 bg-amber-950/70 text-amber-200 hover:bg-amber-900/70"
                  }`}
                >
                  <PictureInPicture2
                    className="h-4 w-4 shrink-0"
                    aria-hidden="true"
                  />
                  <span>PiP Window</span>
                </button>
              )}

              <button
                id="stopShareBtn"
                type="button"
                onClick={() => cleanupSession(true)}
                className="col-span-2 flex min-h-[46px] cursor-pointer items-center justify-center rounded-xl bg-red-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-red-700"
              >
                නවත්වන්න (Stop)
              </button>
            </div>
          </div>
        )}
      </div>
    </main>
  );
}
