import { useCallback, useEffect, useRef, useState } from "react";
import Peer, { type DataConnection, type MediaConnection } from "peerjs";
import { MonitorPlay, Play, Volume2, VolumeX } from "lucide-react";
import {
  formatViewerLiveStatus,
  getNextToggleCommand,
  isHostStatusPayload,
  isValidPeerId,
  PEER_CONFIG,
  probeRelayAvailability,
  type CameraFacing,
  type RemoteCommand,
  type StreamMode,
} from "../utils/shareSession";
import {
  base64ToUint8Array,
  formatRelayLiveStatus,
  int16PcmToFloat32,
  isValidRelayStatus,
} from "../utils/relayProtocol";

interface ViewerViewProps {
  roomId: string;
  directPeer?: boolean;
  onToast: (message: string) => void;
}

export function ViewerView({
  roomId,
  directPeer = false,
  onToast,
}: ViewerViewProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const viewerPeerRef = useRef<Peer | null>(null);
  const connRef = useRef<DataConnection | null>(null);
  const callRef = useRef<MediaConnection | null>(null);
  const relayEventSourceRef = useRef<EventSource | null>(null);

  const audioCtxRef = useRef<AudioContext | null>(null);
  const nextAudioTimeRef = useRef(0);

  const retryTimerRef = useRef<number | null>(null);
  const connectWatchdogRef = useRef<number | null>(null);
  const callRequestTimerRef = useRef<number | null>(null);
  const stopTimerRef = useRef<number | null>(null);
  const fallbackMediaStreamRef = useRef<MediaStream | null>(null);
  const relayAvailableRef = useRef<boolean | null>(null);

  const hostModeRef = useRef<StreamMode>("camera");
  const hostFacingRef = useRef<CameraFacing>("environment");
  const hostPeerIdRef = useRef<string | null>(null);
  const hasWebRtcStreamRef = useRef(false);
  const hasRelayActiveRef = useRef(false);
  const isAudioMutedRef = useRef(false);
  const isStoppedRef = useRef(false);

  const [statusText, setStatusText] = useState(
    "සම්බන්ධ වෙමින්... (Connecting)"
  );
  const [isQuarter, setIsQuarter] = useState(false);
  const [isStopped, setIsStopped] = useState(false);
  const [hasWebRtcStream, setHasWebRtcStream] = useState(false);
  const [relayFrameSrc, setRelayFrameSrc] = useState<string | null>(null);
  const [isAudioMuted, setIsAudioMuted] = useState(false);
  const [needsTapToPlay, setNeedsTapToPlay] = useState(false);
  const [needsAudioUnlock, setNeedsAudioUnlock] = useState(false);

  const clearTimers = useCallback(() => {
    if (retryTimerRef.current !== null) {
      window.clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
    if (connectWatchdogRef.current !== null) {
      window.clearTimeout(connectWatchdogRef.current);
      connectWatchdogRef.current = null;
    }
    if (callRequestTimerRef.current !== null) {
      window.clearTimeout(callRequestTimerRef.current);
      callRequestTimerRef.current = null;
    }
    if (stopTimerRef.current !== null) {
      window.clearTimeout(stopTimerRef.current);
      stopTimerRef.current = null;
    }
  }, []);

  const ensureAudioContext = useCallback(() => {
    if (audioCtxRef.current) {
      return audioCtxRef.current;
    }
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return null;
    const ctx = new AudioCtx();
    audioCtxRef.current = ctx;
    nextAudioTimeRef.current = ctx.currentTime;
    return ctx;
  }, []);

  const unlockAudioAndVideo = useCallback(async () => {
    const ctx = ensureAudioContext();
    if (ctx && ctx.state === "suspended") {
      try {
        await ctx.resume();
        setNeedsAudioUnlock(false);
      } catch {
        setNeedsAudioUnlock(true);
      }
    } else if (ctx && ctx.state === "running") {
      setNeedsAudioUnlock(false);
    }

    const el = videoRef.current;
    if (el && el.srcObject) {
      el.muted = isAudioMutedRef.current;
      el.playsInline = true;
      try {
        await el.play();
        setNeedsTapToPlay(false);
      } catch {
        // If browser blocked unmuted autoplay, play muted and show Tap to Unmute prompt.
        el.muted = true;
        try {
          await el.play();
          setNeedsTapToPlay(false);
          if (!isAudioMutedRef.current) {
            setNeedsAudioUnlock(true);
          }
        } catch {
          setNeedsTapToPlay(true);
        }
      }
    }
  }, [ensureAudioContext]);

  const scheduleRelayAudioChunk = useCallback(
    (sampleRate: number, pcmBase64: string) => {
      if (isAudioMutedRef.current || hasWebRtcStreamRef.current) return;
      const ctx = ensureAudioContext();
      if (!ctx) return;

      if (ctx.state === "suspended") {
        setNeedsAudioUnlock(true);
        return;
      }

      try {
        const bytes = base64ToUint8Array(pcmBase64);
        const int16 = new Int16Array(
          bytes.buffer,
          bytes.byteOffset,
          Math.floor(bytes.byteLength / 2)
        );
        if (int16.length === 0) return;

        const float32 = int16PcmToFloat32(int16);
        const buffer = ctx.createBuffer(1, float32.length, sampleRate);
        buffer.getChannelData(0).set(float32);

        const source = ctx.createBufferSource();
        source.buffer = buffer;
        source.connect(ctx.destination);

        const now = ctx.currentTime;
        if (
          nextAudioTimeRef.current < now ||
          nextAudioTimeRef.current > now + 0.55
        ) {
          nextAudioTimeRef.current = now + 0.04;
        }
        source.start(nextAudioTimeRef.current);
        nextAudioTimeRef.current += buffer.duration;
      } catch {
        // Ignore malformed PCM audio packets.
      }
    },
    [ensureAudioContext]
  );

  const attachRemoteStream = useCallback(
    (remoteStream: MediaStream) => {
      const el = videoRef.current;
      if (el) {
        if (el.srcObject !== remoteStream) {
          el.srcObject = remoteStream;
        }
        void unlockAudioAndVideo();
      }
      hasWebRtcStreamRef.current = true;
      setHasWebRtcStream(true);
      setStatusText(
        formatViewerLiveStatus(hostModeRef.current, hostFacingRef.current)
      );
    },
    [unlockAudioAndVideo]
  );

  const closeAllResources = useCallback(() => {
    if (relayEventSourceRef.current) {
      try {
        relayEventSourceRef.current.close();
      } catch {
        // Ignore close error.
      }
      relayEventSourceRef.current = null;
    }
    if (callRef.current) {
      try {
        callRef.current.close();
      } catch {
        // Ignore close error.
      }
      callRef.current = null;
    }
    if (connRef.current) {
      try {
        connRef.current.close();
      } catch {
        // Ignore close error.
      }
      connRef.current = null;
    }
    if (viewerPeerRef.current) {
      try {
        viewerPeerRef.current.destroy();
      } catch {
        // Ignore destroy error.
      }
      viewerPeerRef.current = null;
    }
    if (audioCtxRef.current) {
      try {
        void audioCtxRef.current.close();
      } catch {
        // Ignore close error.
      }
      audioCtxRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    hostPeerIdRef.current = null;
    fallbackMediaStreamRef.current = null;
    hasWebRtcStreamRef.current = false;
    hasRelayActiveRef.current = false;
    setHasWebRtcStream(false);
    setRelayFrameSrc(null);
    setNeedsTapToPlay(false);
    setNeedsAudioUnlock(false);
  }, []);

  useEffect(() => {
    isStoppedRef.current = false;
    let effectCancelled = false;

    if (isValidPeerId(roomId)) {
      hostPeerIdRef.current = roomId;
    }

    const startRelayEventSource = () => {
      if (effectCancelled || isStoppedRef.current) return;
      const es = new EventSource(
        `/api/relay/${encodeURIComponent(roomId)}/viewer-events`
      );
      relayEventSourceRef.current = es;

      es.onopen = () => {
        if (
          !isStoppedRef.current &&
          !hasRelayActiveRef.current &&
          !hasWebRtcStreamRef.current &&
          !hostPeerIdRef.current
        ) {
          setStatusText("Host සම්බන්ධ වන තෙක් රැඳී සිටී...");
        }
      };

      es.addEventListener("status", (event) => {
        if (isStoppedRef.current) return;
        try {
          const parsed: unknown = JSON.parse((event as MessageEvent).data);
          if (isValidRelayStatus(parsed)) {
            hostModeRef.current = parsed.mode;
            hostFacingRef.current = parsed.facing;
            hasRelayActiveRef.current = true;
            if (parsed.error) {
              onToast(parsed.error);
            }
            if (hasWebRtcStreamRef.current) {
              setStatusText(
                formatViewerLiveStatus(parsed.mode, parsed.facing)
              );
            } else {
              setStatusText(
                formatRelayLiveStatus(parsed.mode, parsed.facing)
              );
            }
            if (isValidPeerId(parsed.hostPeerId)) {
              if (hostPeerIdRef.current !== parsed.hostPeerId) {
                hostPeerIdRef.current = parsed.hostPeerId;
                attemptDataConnection();
              }
            }
          }
        } catch {
          // Ignore malformed relay status event.
        }
      });

      es.addEventListener("frame", (event) => {
        if (isStoppedRef.current) return;
        const dataUrl = (event as MessageEvent).data;
        if (typeof dataUrl === "string" && dataUrl.startsWith("data:image/")) {
          hasRelayActiveRef.current = true;
          setRelayFrameSrc(dataUrl);
          if (!hasWebRtcStreamRef.current) {
            setStatusText(
              formatRelayLiveStatus(
                hostModeRef.current,
                hostFacingRef.current
              )
            );
          }
        }
      });

      es.addEventListener("audio", (event) => {
        if (isStoppedRef.current) return;
        try {
          const parsed = JSON.parse((event as MessageEvent).data) as {
            sampleRate?: number;
            pcmBase64?: string;
          };
          if (
            typeof parsed.pcmBase64 === "string" &&
            typeof parsed.sampleRate === "number"
          ) {
            scheduleRelayAudioChunk(parsed.sampleRate, parsed.pcmBase64);
          }
        } catch {
          // Ignore malformed audio event.
        }
      });

      es.addEventListener("host-offline", () => {
        if (isStoppedRef.current) return;
        if (isValidPeerId(roomId)) {
          hostPeerIdRef.current = roomId;
        }
        hasRelayActiveRef.current = false;
        if (retryTimerRef.current !== null) {
          window.clearTimeout(retryTimerRef.current);
          retryTimerRef.current = null;
        }
        if (connectWatchdogRef.current !== null) {
          window.clearTimeout(connectWatchdogRef.current);
          connectWatchdogRef.current = null;
        }
        if (!hasWebRtcStreamRef.current) {
          setRelayFrameSrc(null);
          setStatusText("Host සම්බන්ධ වන තෙක් රැඳී සිටී...");
        }
      });

      es.addEventListener("stopped", () => {
        if (isStoppedRef.current) return;
        isStoppedRef.current = true;
        setIsStopped(true);
        clearTimers();
        setStatusText("නවත්වන ලදී (Session Ended)");
        closeAllResources();
      });
    };

    if (!directPeer) {
      void probeRelayAvailability().then((available) => {
        relayAvailableRef.current = available;
        if (available && !effectCancelled && !isStoppedRef.current) {
          startRelayEventSource();
        }
      });
    } else {
      relayAvailableRef.current = false;
    }

    const scheduleRetry = (delayMs = 2500) => {
      if (isStoppedRef.current || !hostPeerIdRef.current) return;
      if (retryTimerRef.current !== null) {
        window.clearTimeout(retryTimerRef.current);
      }
      retryTimerRef.current = window.setTimeout(() => {
        attemptDataConnection();
      }, delayMs);
    };

    function attemptDataConnection() {
      const peer = viewerPeerRef.current;
      const targetPeerId = hostPeerIdRef.current;
      if (isStoppedRef.current || !peer || peer.destroyed || !targetPeerId) {
        return;
      }
      if (!peer.open) {
        return;
      }
      if (peer.disconnected) {
        peer.reconnect();
        scheduleRetry(2000);
        return;
      }
      if (
        connRef.current &&
        connRef.current.open &&
        connRef.current.peer === targetPeerId
      ) {
        return;
      }

      if (connRef.current) {
        try {
          connRef.current.close();
        } catch {
          // Ignore close error.
        }
        connRef.current = null;
      }

      const conn = peer.connect(targetPeerId, { reliable: true });
      connRef.current = conn;

      if (connectWatchdogRef.current !== null) {
        window.clearTimeout(connectWatchdogRef.current);
      }
      connectWatchdogRef.current = window.setTimeout(() => {
        if (
          !isStoppedRef.current &&
          connRef.current === conn &&
          !conn.open &&
          hostPeerIdRef.current === targetPeerId &&
          !hasRelayActiveRef.current
        ) {
          scheduleRetry(2500);
        }
      }, 6000);

      conn.on("open", () => {
        if (connectWatchdogRef.current !== null) {
          window.clearTimeout(connectWatchdogRef.current);
          connectWatchdogRef.current = null;
        }
        if (!hasRelayActiveRef.current && !hasWebRtcStreamRef.current) {
          setStatusText("සම්බන්ධ විය • වීඩියෝව ලැබෙමින්...");
        }
        try {
          conn.send("REQUEST_CALL");
        } catch {
          // Ignore send failure.
        }
        if (callRequestTimerRef.current !== null) {
          window.clearTimeout(callRequestTimerRef.current);
        }
        callRequestTimerRef.current = window.setTimeout(() => {
          if (
            !isStoppedRef.current &&
            !hasWebRtcStreamRef.current &&
            !hasRelayActiveRef.current &&
            connRef.current === conn &&
            conn.open
          ) {
            try {
              conn.send("REQUEST_CALL");
            } catch {
              // Ignore retry send error.
            }
          }
        }, 4000);
      });

      conn.on("data", (data) => {
        if (isHostStatusPayload(data)) {
          hostModeRef.current = data.mode;
          hostFacingRef.current = data.facing;
          if (data.error) {
            onToast(data.error);
          }
          setStatusText(
            hasWebRtcStreamRef.current
              ? formatViewerLiveStatus(data.mode, data.facing)
              : formatRelayLiveStatus(data.mode, data.facing)
          );
        }
      });

      conn.on("error", () => {
        if (
          !isStoppedRef.current &&
          hostPeerIdRef.current &&
          !hasRelayActiveRef.current
        ) {
          scheduleRetry(2500);
        }
      });

      conn.on("close", () => {
        if (connRef.current === conn) {
          connRef.current = null;
        }
        if (
          !isStoppedRef.current &&
          hostPeerIdRef.current &&
          !hasRelayActiveRef.current
        ) {
          setStatusText("සම්බන්ධතාවය බිඳ වැටුණි — නැවත සම්බන්ධ වෙමින්...");
          scheduleRetry(2500);
        }
      });
    }

    let peer: Peer | null = null;
    try {
      peer = new Peer(PEER_CONFIG);
      viewerPeerRef.current = peer;
    } catch {
      viewerPeerRef.current = null;
    }

    if (peer) {
      peer.on("open", () => {
        if (hostPeerIdRef.current) {
          attemptDataConnection();
        } else if (!hasRelayActiveRef.current && !hasWebRtcStreamRef.current) {
          setStatusText("Host සම්බන්ධ වන තෙක් රැඳී සිටී...");
        }
      });

      peer.on("call", (call) => {
        callRef.current = call;
        fallbackMediaStreamRef.current = null;
        call.answer();

        call.on("stream", (remoteStream) => {
          attachRemoteStream(remoteStream);
        });

        if (call.peerConnection) {
          call.peerConnection.addEventListener("track", (event) => {
            if (event.streams && event.streams[0]) {
              attachRemoteStream(event.streams[0]);
            } else if (event.track) {
              if (!fallbackMediaStreamRef.current) {
                fallbackMediaStreamRef.current = new MediaStream();
              }
              fallbackMediaStreamRef.current.addTrack(event.track);
              attachRemoteStream(fallbackMediaStreamRef.current);
            }
          });
          call.peerConnection.addEventListener("iceconnectionstatechange", () => {
            const state = call.peerConnection?.iceConnectionState;
            if (state === "failed" && !isStoppedRef.current) {
              hasWebRtcStreamRef.current = false;
              setHasWebRtcStream(false);
              if (!hasRelayActiveRef.current && hostPeerIdRef.current) {
                setStatusText("ජාල සම්බන්ධතාවය අසාර්ථකයි — නැවත උත්සාහ කරමින්...");
                scheduleRetry(2500);
              }
            }
          });
        }

        call.on("close", () => {
          hasWebRtcStreamRef.current = false;
          setHasWebRtcStream(false);
          if (
            !isStoppedRef.current &&
            !hasRelayActiveRef.current &&
            hostPeerIdRef.current
          ) {
            setStatusText("සම්බන්ධතාවය බිඳ වැටුණි");
            scheduleRetry(2500);
          }
        });
      });

      peer.on("disconnected", () => {
        if (!isStoppedRef.current && peer && !peer.destroyed) {
          peer.reconnect();
        }
      });

      peer.on("error", (err) => {
        if (isStoppedRef.current || hasRelayActiveRef.current) return;
        if (err.type === "peer-unavailable") {
          setStatusText("Host සම්බන්ධ වන තෙක් රැඳී සිටී...");
          if (hostPeerIdRef.current) {
            scheduleRetry(2500);
          }
        } else if (err.type === "network" || err.type === "server-error") {
          setStatusText("ජාල දෝෂයකි — නැවත උත්සාහ කරමින්...");
          if (hostPeerIdRef.current) {
            scheduleRetry(3000);
          }
        } else {
          setStatusText(`දෝෂයකි: ${err.type}`);
        }
      });
    }

    return () => {
      effectCancelled = true;
      isStoppedRef.current = true;
      clearTimers();
      closeAllResources();
    };
  }, [
    attachRemoteStream,
    clearTimers,
    closeAllResources,
    directPeer,
    onToast,
    roomId,
    scheduleRelayAudioChunk,
  ]);

  const postRelayCommand = async (cmd: RemoteCommand) => {
    if (relayAvailableRef.current === false) return;
    try {
      await fetch(`/api/relay/${encodeURIComponent(roomId)}/command`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ command: cmd }),
      });
    } catch {
      onToast("Command යැවීම අසාර්ථකයි");
    }
  };

  const sendCommand = (cmd: RemoteCommand) => {
    void unlockAudioAndVideo();
    const conn = connRef.current;
    if (conn && conn.open) {
      conn.send(cmd);
      return;
    }
    if (hasRelayActiveRef.current && relayAvailableRef.current !== false) {
      void postRelayCommand(cmd);
      return;
    }
    onToast("තවම Host සමඟ සම්බන්ධ වී නැත");
  };

  const handleToggleMode = () => {
    sendCommand(getNextToggleCommand(hostModeRef.current));
  };

  const handleFlipCam = () => {
    sendCommand("FLIP_CAMERA");
  };

  const handleToggleAudio = () => {
    const nextMuted = !isAudioMutedRef.current;
    isAudioMutedRef.current = nextMuted;
    setIsAudioMuted(nextMuted);
    if (videoRef.current) {
      videoRef.current.muted = nextMuted;
    }
    if (!nextMuted) {
      void unlockAudioAndVideo();
    } else {
      setNeedsAudioUnlock(false);
    }
  };

  const handleToggleSize = () => {
    void unlockAudioAndVideo();
    setIsQuarter((prev) => !prev);
  };

  const handleRemoteStop = () => {
    isStoppedRef.current = true;
    setIsStopped(true);
    clearTimers();
    if (connRef.current && connRef.current.open) {
      connRef.current.send("REMOTE_STOP");
    }
    void postRelayCommand("REMOTE_STOP");
    setStatusText("නවත්වන ලදී (Session Ended)");
    stopTimerRef.current = window.setTimeout(() => {
      closeAllResources();
    }, 300);
  };

  const hasAnyVideo = hasWebRtcStream || Boolean(relayFrameSrc);

  return (
    <main
      id="mode-viewer"
      data-testid="viewer-view"
      data-size={isQuarter ? "quarter" : "full"}
      data-stopped={isStopped ? "true" : "false"}
      data-streaming={hasAnyVideo ? "true" : "false"}
      onPointerDown={() => {
        if (!isAudioMutedRef.current && needsAudioUnlock) {
          void unlockAudioAndVideo();
        }
      }}
      className="relative h-dvh w-full overflow-hidden bg-black"
    >
      <div
        id="viewerStatus"
        aria-live="polite"
        className="pointer-events-none fixed top-3 left-1/2 z-30 max-w-[92vw] -translate-x-1/2 truncate rounded-xl border border-white/15 bg-slate-900/80 px-3.5 py-1.5 text-xs font-semibold whitespace-nowrap text-slate-100 backdrop-blur-md"
      >
        {statusText}
      </div>

      {needsAudioUnlock && hasAnyVideo && !isAudioMuted && (
        <button
          id="btnUnlockAudio"
          type="button"
          onClick={() => void unlockAudioAndVideo()}
          className="fixed top-14 left-1/2 z-30 flex min-h-[44px] -translate-x-1/2 cursor-pointer items-center gap-2 rounded-full bg-blue-600 px-4 py-2 text-xs font-bold whitespace-nowrap text-white shadow-lg hover:bg-blue-700"
        >
          <Volume2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>ශබ්දය අහන්න (Tap for Audio)</span>
        </button>
      )}

      <div
        id="viewerVideoBox"
        data-testid="viewer-video-box"
        className={`fixed z-10 overflow-hidden bg-black transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
          isQuarter
            ? "right-3 bottom-24 h-[50dvh] w-[50vw] rounded-2xl border border-white/25 shadow-2xl shadow-black/80"
            : "right-0 bottom-0 h-dvh w-screen rounded-none border-0"
        }`}
      >
        <video
          ref={videoRef}
          id="viewerVideo"
          autoPlay
          playsInline
          muted={isAudioMuted}
          onLoadedMetadata={() => void unlockAudioAndVideo()}
          className={`h-full w-full bg-black object-contain ${
            hasWebRtcStream ? "block" : "hidden"
          }`}
        />

        {!hasWebRtcStream && relayFrameSrc && (
          <img
            id="viewerRelayImage"
            src={relayFrameSrc}
            alt="Live Host Stream"
            referrerPolicy="no-referrer"
            className="h-full w-full bg-black object-contain"
          />
        )}

        {needsTapToPlay && hasWebRtcStream && (
          <div className="absolute inset-0 flex items-center justify-center bg-black/60 backdrop-blur-xs">
            <button
              type="button"
              onClick={() => void unlockAudioAndVideo()}
              className="flex min-h-[48px] cursor-pointer items-center gap-2 rounded-xl bg-blue-600 px-5 py-3 text-sm font-bold text-white shadow-lg hover:bg-blue-700"
            >
              <Play className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>වීඩියෝව Play කරන්න (Tap to Play)</span>
            </button>
          </div>
        )}

        {!hasAnyVideo && (
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-3 px-6 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-white/12 bg-slate-900/75 text-slate-300">
              <MonitorPlay className="h-6 w-6" aria-hidden="true" />
            </div>
            <p className="text-sm font-medium text-slate-300">
              සජීවී වීඩියෝව ලැබුණු පසු මෙහි දිස්වේ
            </p>
            <p className="font-mono text-xs tracking-wider text-slate-500">
              Room {roomId}
            </p>
          </div>
        )}
      </div>

      <div className="fixed right-0 bottom-3 left-0 z-30 flex flex-wrap justify-center gap-2 px-3">
        <button
          id="btnToggleMode"
          type="button"
          onClick={handleToggleMode}
          className="min-h-[44px] cursor-pointer rounded-xl border border-white/18 bg-slate-900/85 px-3 py-2 text-xs font-semibold whitespace-nowrap shrink-0 text-white backdrop-blur-md transition-transform duration-150 hover:bg-slate-800/90 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 sm:text-sm"
        >
          තිරය / කැමරාව
        </button>

        <button
          id="btnFlipCam"
          type="button"
          onClick={handleFlipCam}
          className="min-h-[44px] cursor-pointer rounded-xl border border-white/18 bg-slate-900/85 px-3 py-2 text-xs font-semibold whitespace-nowrap shrink-0 text-white backdrop-blur-md transition-transform duration-150 hover:bg-slate-800/90 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 sm:text-sm"
        >
          කැමරා මාරු කරන්න
        </button>

        <button
          id="btnToggleAudio"
          type="button"
          aria-pressed={!isAudioMuted}
          onClick={handleToggleAudio}
          className="flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-xl border border-white/18 bg-slate-900/85 px-3 py-2 text-xs font-semibold whitespace-nowrap shrink-0 text-white backdrop-blur-md transition-transform duration-150 hover:bg-slate-800/90 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 sm:text-sm"
        >
          {isAudioMuted ? (
            <VolumeX className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
          ) : (
            <Volume2 className="h-4 w-4 shrink-0 text-blue-400" aria-hidden="true" />
          )}
          <span>{isAudioMuted ? "ශබ්දය OFF" : "ශබ්දය ON"}</span>
        </button>

        <button
          id="btnToggleSize"
          type="button"
          aria-pressed={isQuarter}
          onClick={handleToggleSize}
          className="min-h-[44px] cursor-pointer rounded-xl border border-white/18 bg-slate-900/85 px-3 py-2 text-xs font-semibold whitespace-nowrap shrink-0 text-white backdrop-blur-md transition-transform duration-150 hover:bg-slate-800/90 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 sm:text-sm"
        >
          Full / 1/4
        </button>

        <button
          id="btnRemoteStop"
          type="button"
          onClick={handleRemoteStop}
          className="min-h-[44px] cursor-pointer rounded-xl border border-red-400/40 bg-red-600/90 px-3 py-2 text-xs font-semibold whitespace-nowrap shrink-0 text-white backdrop-blur-md transition-transform duration-150 hover:bg-red-700 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400 sm:text-sm"
        >
          නවත්වන්න (Stop)
        </button>
      </div>
    </main>
  );
}
