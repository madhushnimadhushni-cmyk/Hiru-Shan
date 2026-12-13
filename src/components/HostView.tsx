import { useEffect, useRef, useState } from "react";
import Peer, { type MediaConnection } from "peerjs";
import { createHostPeer } from "../utils/shareSession";

interface HostViewProps {
  roomId: string;
  customVideoUrl?: string;
  onToast?: (message: string) => void;
}

export function HostView({ roomId, onToast }: HostViewProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const peerRef = useRef<Peer | null>(null);
  const [isSharing, setIsSharing] = useState(false);
  const [needsTap, setNeedsTap] = useState(false);

  const startCamera = async () => {
    try {
      setNeedsTap(false);
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
      }

      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "environment" },
        audio: true,
      });

      streamRef.current = stream;

      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        videoRef.current.muted = true;
        await videoRef.current.play().catch(() => {});
      }

      if (!peerRef.current || peerRef.current.destroyed) {
        const peer = createHostPeer(roomId);
        peerRef.current = peer;

        peer.on("call", (call: MediaConnection) => {
          if (streamRef.current) {
            call.answer(streamRef.current);
          }
        });
      }

      setIsSharing(true);

      if ("wakeLock" in navigator) {
        try {
          await navigator.wakeLock.request("screen");
        } catch {}
      }
    } catch {
      setNeedsTap(true);
      onToast?.("Allow camera permission");
    }
  };

  useEffect(() => {
    void startCamera();

    return () => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
      }
      if (peerRef.current) {
        peerRef.current.destroy();
      }
    };
  }, [roomId]);

  return (
    <main
      onClick={() => {
        if (!isSharing) void startCamera();
      }}
      className="fixed inset-0 flex h-dvh w-full items-center justify-center bg-black overflow-hidden"
    >
      <video
        ref={videoRef}
        autoPlay
        muted
        playsInline
        className="pointer-events-none fixed -top-[9999px] -left-[9999px] h-1 w-1 opacity-0"
      />

      {!isSharing && needsTap && (
        <p className="px-6 text-center text-sm text-neutral-400">
          Tap anywhere on screen to start camera
        </p>
      )}
    </main>
  );
}
