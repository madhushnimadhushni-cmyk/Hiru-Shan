import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Peer, { type DataConnection, type MediaConnection } from "peerjs";
import {
  buildHostPeerId,
  formatMediaAccessError,
  PEER_CONFIG,
  resolveHostRoomId,
  selectAlternateVideoDeviceId,
  shouldRecoverMediaTrack,
  toggleCameraFacing,
  type CameraFacing,
  type RemoteCommand,
  type StreamMode,
} from "../utils/shareSession";
import {
  buildCameraConstraintAttempts,
  buildCombinedMediaConstraintAttempts,
  detectBrowserCapabilities,
  formatHostBackgroundStatus,
  getDisplayMediaConstraints,
  requestUserMedia,
} from "../utils/browserCompat";
import { isValidRemoteCommand } from "../utils/relayProtocol";

interface HostViewProps {
  roomId: string;
  customVideoUrl: string;
  onToast: (message: string) => void;
}

export function HostView({ roomId, onToast }: HostViewProps) {
  const captureVideoRef = useRef<HTMLVideoElement>(null);
  const hostPeerRef = useRef<Peer | null>(null);
  const activeConnRef = useRef<DataConnection | null>(null);
  const activeCallRef = useRef<MediaConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const micTrackRef = useRef<MediaStreamTrack | null>(null);
  const wakeLockRef = useRef<WakeLockSentinel | null>(null);
  const keepAliveCtxRef = useRef<AudioContext | null>(null);
  const keepAliveOscRef = useRef<OscillatorNode | null>(null);
  const keepAliveAudioRef = useRef<HTMLAudioElement | null>(null);
  const retryIdTimerRef = useRef<number | null>(null);

  const activeRoomIdRef = useRef("");
  const hostPeerIdRef = useRef("");
  const isRecoveringTracksRef = useRef(false);
  const isSharingRef = useRef(false);

  const currentModeRef = useRef<StreamMode>("camera");
  const currentFacingRef = useRef<CameraFacing>("environment");
  const currentDeviceIdRef = useRef("");
  const isMountedRef = useRef(true);

  const [isSharing, setIsSharing] = useState(false);
  const [needsTap, setNeedsTap] = useState(false);

  const browserCaps = useMemo(() => detectBrowserCapabilities(), []);

  const requestWakeLock = useCallback(async () => {
    try {
      if ("wakeLock" in navigator && navigator.wakeLock) {
        wakeLockRef.current = await navigator.wakeLock.request("screen");
      }
    } catch {}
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
    } catch {}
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
    } catch {}
  }, []);

  const stopTracks = useCallback((tracks: MediaStreamTrack[]) => {
    tracks.forEach((track) => {
      try {
        track.onended = null;
        track.onmute = null;
        track.onunmute = null;
        track.stop();
      } catch {}
    });
  }, []);
  const attachVideoCaptureSource = useCallback(
    (videoTrack: MediaStreamTrack | null) => {
      const el = captureVideoRef.current;
      if (!el) return;
      el.muted = true;
      el.playsInline = true;
      el.srcObject = videoTrack ? new MediaStream([videoTrack]) : null;
      if (videoTrack) {
        el.play().catch(() => {});
      }
    },
    []
  );

  const sendStatusToViewer = useCallback((extra: { error?: string } = {}) => {
    const conn = activeConnRef.current;
    if (conn && conn.open) {
      conn.send({
        type: "STATUS",
        mode: currentModeRef.current,
        facing: currentFacingRef.current,
        ...extra,
      });
    }
  }, []);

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
      if (pc.iceConnectionState === "failed" && typeof pc.restartIce === "function") {
        try {
          pc.restartIce();
        } catch {}
      }
    };
  }, []);

  const callConnectedViewer = useCallback(
    (peer: Peer, peerId: string) => {
      if (!localStreamRef.current) return;
      if (activeCallRef.current) {
        try {
          activeCallRef.current.close();
        } catch {}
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

  const cleanupSession = useCallback(
    (notifyToast: boolean) => {
      if (retryIdTimerRef.current !== null) {
        window.clearTimeout(retryIdTimerRef.current);
        retryIdTimerRef.current = null;
      }
      hostPeerIdRef.current = "";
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
        } catch {}
        activeCallRef.current = null;
      }
      if (activeConnRef.current) {
        try {
          activeConnRef.current.close();
        } catch {}
        activeConnRef.current = null;
      }
      if (hostPeerRef.current) {
        try {
          hostPeerRef.current.destroy();
        } catch {}
        hostPeerRef.current = null;
      }
      if (wakeLockRef.current) {
        try {
          void wakeLockRef.current.release();
        } catch {}
        wakeLockRef.current = null;
      }

      stopSilentAudio();
      isSharingRef.current = false;
      currentDeviceIdRef.current = "";
      if (isMountedRef.current) {
        setIsSharing(false);
        if (notifyToast) {
          onToast("Stopped");
        }
      }
    },
    [attachVideoCaptureSource, onToast, stopSilentAudio, stopTracks]
  );

  const acquireCameraVideoTrack = useCallback(
    async (
      facing: CameraFacing,
      preferredDeviceId = ""
    ): Promise<MediaStreamTrack> => {
      const attempts = buildCameraConstraintAttempts(
        facing,
        preferredDeviceId
      );
      let lastErr: unknown = null;

      for (const constraints of attempts) {
        try {
          const stream = await requestUserMedia(constraints);
          const track = stream.getVideoTracks()[0];
          if (track) {
            currentDeviceIdRef.current =
              track.getSettings?.().deviceId || preferredDeviceId;
            attachCameraTrackLifecycle(track);
            return track;
          }
        } catch (err) {
          lastErr = err;
        }
      }
      throw lastErr ?? new Error("Camera unavailable");
    },
    [attachCameraTrackLifecycle]
  );
  const handleRemoteCommand = useCallback(
    async (cmd: RemoteCommand) => {
      if (!isSharingRef.current) return;

      if (cmd === "REMOTE_STOP") {
        cleanupSession(true);
        return;
      }

      if (cmd === "FLIP_CAMERA") {
        const nextFacing = toggleCameraFacing(currentFacingRef.current);
        let altDeviceId = "";
        try {
          if (navigator.mediaDevices?.enumerateDevices) {
            const devices = await navigator.mediaDevices.enumerateDevices();
            altDeviceId =
              selectAlternateVideoDeviceId(
                devices,
                currentDeviceIdRef.current,
                nextFacing
              ) ?? "";
          }
        } catch {}

        const oldVideoTracks =
          localStreamRef.current?.getVideoTracks() ?? [];
        stopTracks(oldVideoTracks);

        try {
          const newTrack = await acquireCameraVideoTrack(
            nextFacing,
            altDeviceId
          );
          currentModeRef.current = "camera";
          currentFacingRef.current = nextFacing;
          await replaceWebRTCVideoTrack(newTrack);
          sendStatusToViewer();
        } catch (err) {
          sendStatusToViewer({
            error: formatMediaAccessError(err, browserCaps.hasMediaDevices),
          });
        }
        return;
      }

      if (cmd === "SWITCH_TO_CAMERA") {
        const oldVideoTracks =
          localStreamRef.current?.getVideoTracks() ?? [];
        stopTracks(oldVideoTracks);

        try {
          const newTrack = await acquireCameraVideoTrack(
            currentFacingRef.current,
            currentDeviceIdRef.current
          );
          currentModeRef.current = "camera";
          await replaceWebRTCVideoTrack(newTrack);
          sendStatusToViewer();
        } catch (err) {
          sendStatusToViewer({
            error: formatMediaAccessError(err, browserCaps.hasMediaDevices),
          });
        }
        return;
      }

      if (cmd === "SWITCH_TO_SCREEN") {
        if (!browserCaps.supportsScreenShare) return;
        try {
          const displayStream = await navigator.mediaDevices.getDisplayMedia(
            getDisplayMediaConstraints()
          );
          const screenTrack = displayStream.getVideoTracks()[0];
          if (!screenTrack) return;

          const oldVideoTracks =
            localStreamRef.current?.getVideoTracks() ?? [];
          stopTracks(oldVideoTracks);

          screenTrack.onended = () => {
            if (isSharingRef.current) {
              void handleRemoteCommand("SWITCH_TO_CAMERA");
            }
          };

          currentModeRef.current = "screen";
          await replaceWebRTCVideoTrack(screenTrack);
          sendStatusToViewer();
        } catch (err) {
          sendStatusToViewer({
            error: formatMediaAccessError(err, browserCaps.hasMediaDevices),
          });
        }
      }
    },
    [
      acquireCameraVideoTrack,
      browserCaps.hasMediaDevices,
      browserCaps.supportsScreenShare,
      cleanupSession,
      replaceWebRTCVideoTrack,
      sendStatusToViewer,
      stopTracks,
    ]
  );

  const setupPeerHost = useCallback(
    (activeRoomId: string, attempt = 0) => {
      if (hostPeerRef.current) {
        try {
          hostPeerRef.current.destroy();
        } catch {}
      }

      const peerId = buildHostPeerId(activeRoomId, attempt);
      hostPeerIdRef.current = peerId;
      const peer = new Peer(peerId, PEER_CONFIG);
      hostPeerRef.current = peer;

      peer.on("connection", (conn) => {
        activeConnRef.current = conn;
        conn.on("open", () => {
          sendStatusToViewer();
          callConnectedViewer(peer, conn.peer);
        });
        conn.on("data", (data) => {
          if (isValidRemoteCommand(data)) {
            void handleRemoteCommand(data);
          }
        });
        conn.on("close", () => {
          if (activeConnRef.current === conn) {
            activeConnRef.current = null;
          }
        });
      });

      peer.on("call", (incomingCall) => {
        if (localStreamRef.current) {
          incomingCall.answer(localStreamRef.current);
          activeCallRef.current = incomingCall;
          attachCallDiagnostics(incomingCall);
        }
      });

      peer.on("error", (err) => {
        if (err.type === "unavailable-id" && attempt < 5) {
          retryIdTimerRef.current = window.setTimeout(() => {
            if (isSharingRef.current) {
              setupPeerHost(activeRoomId, attempt + 1);
            }
          }, 500);
        }
      });
    },
    [attachCallDiagnostics, callConnectedViewer, handleRemoteCommand, sendStatusToViewer]
  );

  const beginHostSession = useCallback(
    async (mode: StreamMode = "camera") => {
      if (isSharingRef.current) return;
      setNeedsTap(false);

      let videoTrack: MediaStreamTrack | null = null;
      let micTrack: MediaStreamTrack | null = null;

      try {
        const combinedAttempts = buildCombinedMediaConstraintAttempts(
          currentFacingRef.current,
          ""
        );

        for (const constraints of combinedAttempts) {
          try {
            const stream = await requestUserMedia(constraints);
            videoTrack = stream.getVideoTracks()[0] ?? null;
            micTrack = stream.getAudioTracks()[0] ?? null;
            if (videoTrack) break;
          } catch {}
        }

        if (!videoTrack) {
          videoTrack = await acquireCameraVideoTrack(
            currentFacingRef.current,
            ""
          );
        }
      } catch (err) {
        setNeedsTap(true);
        onToast(formatMediaAccessError(err, browserCaps.hasMediaDevices));
        return;
      }

      if (!videoTrack) {
        setNeedsTap(true);
        return;
      }

      currentDeviceIdRef.current = videoTrack.getSettings?.().deviceId || "";
      attachCameraTrackLifecycle(videoTrack);

      if (micTrack) {
        micTrackRef.current = micTrack;
      }

      currentModeRef.current = mode;
      localStreamRef.current = buildCombinedStream(videoTrack);
      attachVideoCaptureSource(videoTrack);

      isSharingRef.current = true;
      await requestWakeLock();
      startSilentAudio();

      const activeRoomId = resolveHostRoomId(roomId);
      activeRoomIdRef.current = activeRoomId;
      setupPeerHost(activeRoomId, 0);
      setIsSharing(true);
    },
    [
      acquireCameraVideoTrack,
      attachCameraTrackLifecycle,
      attachVideoCaptureSource,
      browserCaps.hasMediaDevices,
      buildCombinedStream,
      onToast,
      requestWakeLock,
      roomId,
      setupPeerHost,
      startSilentAudio,
    ]
  );

  useEffect(() => {
    isMountedRef.current = true;
    void beginHostSession("camera");

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible" && isSharingRef.current) {
        void requestWakeLock();
        const currentVideoTrack =
          localStreamRef.current?.getVideoTracks()[0] ?? null;
        if (
          shouldRecoverMediaTrack(
            isSharingRef.current,
            true,
            currentVideoTrack?.readyState ?? null
          ) &&
          !isRecoveringTracksRef.current
        ) {
          isRecoveringTracksRef.current = true;
          void acquireCameraVideoTrack(
            currentFacingRef.current,
            currentDeviceIdRef.current
          )
            .then((newTrack) => replaceWebRTCVideoTrack(newTrack))
            .catch(() => {})
            .finally(() => {
              isRecoveringTracksRef.current = false;
            });
        }
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      isMountedRef.current = false;
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      cleanupSession(false);
    };
  }, [
    acquireCameraVideoTrack,
    beginHostSession,
    cleanupSession,
    replaceWebRTCVideoTrack,
    requestWakeLock,
  ]);

  return (
    <main
      id="mode-host"
      data-testid="host-view"
      data-sharing={isSharing ? "true" : "false"}
      onClick={() => {
        if (!isSharingRef.current) {
          void beginHostSession("camera");
        }
      }}
      className="relative flex h-dvh w-full items-center justify-center overflow-hidden bg-black"
    >
      <video
        ref={captureVideoRef}
        aria-hidden="true"
        autoPlay
        muted
        playsInline
        className="pointer-events-none fixed -top-[9999px] -left-[9999px] h-1 w-1 opacity-0"
      />

      {!isSharing && needsTap && (
        <p className="z-20 px-6 text-center text-sm text-neutral-400">
          Tap anywhere on screen to start camera
        </p>
      )}
    </main>
  );
}
