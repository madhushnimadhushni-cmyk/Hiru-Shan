import type { CameraFacing } from "./shareSession";

export interface BrowserCapabilities {
  isIOS: boolean;
  isAndroid: boolean;
  isFirefox: boolean;
  isSafari: boolean;
  isInAppBrowser: boolean;
  isSecureContext: boolean;
  supportsCamera: boolean;
  supportsScreenShare: boolean;
  supportsWebRTC: boolean;
}

export interface BrowserEnvInput {
  userAgent?: string;
  platform?: string;
  maxTouchPoints?: number;
  isSecureContext?: boolean;
  hasMediaDevices?: boolean;
  hasGetUserMedia?: boolean;
  hasLegacyGetUserMedia?: boolean;
  hasGetDisplayMedia?: boolean;
  hasWebRTC?: boolean;
}

export function detectBrowserCapabilities(
  input?: BrowserEnvInput
): BrowserCapabilities {
  const nav = typeof navigator !== "undefined" ? navigator : undefined;
  const win = typeof window !== "undefined" ? window : undefined;

  const ua = input?.userAgent ?? nav?.userAgent ?? "";
  const platform = input?.platform ?? nav?.platform ?? "";
  const maxTouchPoints = input?.maxTouchPoints ?? nav?.maxTouchPoints ?? 0;

  const isIOS =
    /iPad|iPhone|iPod/i.test(ua) ||
    (platform === "MacIntel" && maxTouchPoints > 1);
  const isAndroid = /Android/i.test(ua);
  const isFirefox = /Firefox|FxiOS/i.test(ua);
  const isSafari =
    /Safari/i.test(ua) &&
    !/Chrome|CriOS|Chromium|Edg|EdgA|EdgiOS|OPR|SamsungBrowser|Firefox|FxiOS/i.test(
      ua
    );
  const isInAppBrowser =
    /FBAN|FBAV|Instagram|Line\/|MicroMessenger|WhatsApp|Snapchat|BytedanceWebview|Musical_ly|\bwv\b/i.test(
      ua
    );

  const isSecureContext =
    input?.isSecureContext ?? (win ? Boolean(win.isSecureContext) : true);

  const hasMediaDevices = input?.hasMediaDevices ?? Boolean(nav?.mediaDevices);
  const hasGetUserMedia =
    input?.hasGetUserMedia ??
    Boolean(nav?.mediaDevices && typeof nav.mediaDevices.getUserMedia === "function");

  const legacyNav = nav as unknown as {
    getUserMedia?: unknown;
    webkitGetUserMedia?: unknown;
    mozGetUserMedia?: unknown;
  };
  const hasLegacyGetUserMedia =
    input?.hasLegacyGetUserMedia ??
    Boolean(
      legacyNav &&
        (typeof legacyNav.getUserMedia === "function" ||
          typeof legacyNav.webkitGetUserMedia === "function" ||
          typeof legacyNav.mozGetUserMedia === "function")
    );

  const hasGetDisplayMedia =
    input?.hasGetDisplayMedia ??
    Boolean(
      hasMediaDevices &&
        nav?.mediaDevices &&
        typeof nav.mediaDevices.getDisplayMedia === "function"
    );

  const supportsWebRTC =
    input?.hasWebRTC ??
    Boolean(
      win &&
        (typeof win.RTCPeerConnection === "function" ||
          typeof (win as unknown as { webkitRTCPeerConnection?: unknown })
            .webkitRTCPeerConnection === "function")
    );

  return {
    isIOS,
    isAndroid,
    isFirefox,
    isSafari,
    isInAppBrowser,
    isSecureContext,
    supportsCamera: hasGetUserMedia || hasLegacyGetUserMedia,
    supportsScreenShare: hasGetDisplayMedia,
    supportsWebRTC,
  };
}

export function getDisplayMediaConstraints(
  caps: Pick<BrowserCapabilities, "isFirefox" | "isSafari">
): DisplayMediaStreamOptions {
  if (caps.isFirefox || caps.isSafari) {
    return { video: true, audio: false };
  }
  return {
    video: { displaySurface: "monitor" } as MediaTrackConstraints,
    audio: false,
  };
}

export function buildCameraConstraintAttempts(
  facing: CameraFacing,
  preferExact: boolean
): MediaStreamConstraints[] {
  if (preferExact) {
    return [
      { video: { facingMode: { exact: facing } }, audio: false },
      { video: { facingMode: { ideal: facing } }, audio: false },
      { video: true, audio: false },
    ];
  }
  return [
    { video: { facingMode: { ideal: facing } }, audio: false },
    { video: true, audio: false },
  ];
}

export function buildCombinedMediaConstraintAttempts(
  facing: CameraFacing
): MediaStreamConstraints[] {
  return [
    {
      video: { facingMode: { ideal: facing } },
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    },
    {
      video: { facingMode: { ideal: facing } },
      audio: true,
    },
    {
      video: true,
      audio: true,
    },
  ];
}

export type LegacyGetUserMediaFn = (
  constraints: MediaStreamConstraints,
  onSuccess: (stream: MediaStream) => void,
  onError: (err: unknown) => void
) => void;

export async function requestUserMedia(
  constraints: MediaStreamConstraints
): Promise<MediaStream> {
  if (
    typeof navigator !== "undefined" &&
    navigator.mediaDevices &&
    typeof navigator.mediaDevices.getUserMedia === "function"
  ) {
    return navigator.mediaDevices.getUserMedia(constraints);
  }

  const nav =
    typeof navigator !== "undefined"
      ? (navigator as unknown as {
          getUserMedia?: LegacyGetUserMediaFn;
          webkitGetUserMedia?: LegacyGetUserMediaFn;
          mozGetUserMedia?: LegacyGetUserMediaFn;
        })
      : undefined;

  const legacyFn =
    nav?.getUserMedia || nav?.webkitGetUserMedia || nav?.mozGetUserMedia;

  if (typeof legacyFn === "function") {
    return new Promise<MediaStream>((resolve, reject) => {
      legacyFn.call(navigator, constraints, resolve, reject);
    });
  }

  const err = new Error("getUserMedia unsupported");
  err.name = "UnsupportedMediaError";
  throw err;
}

export type ScreenShareStrategy = "screen" | "fallback-camera" | "unsupported";

export function resolveScreenShareStrategy(
  caps: Pick<BrowserCapabilities, "supportsScreenShare" | "supportsCamera">
): ScreenShareStrategy {
  if (caps.supportsScreenShare) {
    return "screen";
  }
  if (caps.supportsCamera) {
    return "fallback-camera";
  }
  return "unsupported";
}

export function dataUrlToJpegBlob(dataUrl: string): Blob | null {
  try {
    const commaIdx = dataUrl.indexOf(",");
    if (commaIdx < 0) return null;
    const header = dataUrl.slice(0, commaIdx);
    const base64 = dataUrl.slice(commaIdx + 1);
    const mimeMatch = /data:([^;]+);base64/i.exec(header);
    const mimeType = mimeMatch?.[1] ?? "image/jpeg";
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new Blob([bytes], { type: mimeType });
  } catch {
    return null;
  }
}

export function formatHostBrowserNotice(
  caps: BrowserCapabilities
): string | null {
  if (!caps.isSecureContext) {
    return "ආරක්ෂිත HTTPS සම්බන්ධතාවයක් අවශ්‍යයි — Camera/Screen සඳහා HTTPS Link එක විවෘත කරන්න.";
  }
  if (caps.isInAppBrowser) {
    return caps.isIOS
      ? "මෙය In-App Browser එකක් නම් අවසර අවහිර විය හැක. ඉහළ/පහළ Menu එකෙන් Open in Safari තෝරන්න."
      : "මෙය In-App Browser එකක් නම් අවසර අවහිර විය හැක. ඉහළ Menu එකෙන් Open in Chrome / Browser තෝරන්න.";
  }
  return null;
}

export interface PictureInPictureEnv {
  pictureInPictureEnabled?: boolean;
  disablePictureInPicture?: boolean;
  hasRequestPictureInPicture?: boolean;
}

export function supportsPictureInPicture(env?: PictureInPictureEnv): boolean {
  if (env) {
    return Boolean(
      env.pictureInPictureEnabled &&
        !env.disablePictureInPicture &&
        env.hasRequestPictureInPicture
    );
  }
  if (typeof document === "undefined") {
    return false;
  }
  const enabled = Boolean(
    (document as unknown as { pictureInPictureEnabled?: boolean })
      .pictureInPictureEnabled
  );
  const proto =
    typeof HTMLVideoElement !== "undefined"
      ? (HTMLVideoElement.prototype as unknown as {
          requestPictureInPicture?: unknown;
        })
      : undefined;
  return enabled && typeof proto?.requestPictureInPicture === "function";
}

export function formatHostBackgroundStatus(
  mode: "screen" | "camera",
  isHidden: boolean,
  isTrackMuted: boolean
): string | null {
  if (mode === "camera" && isTrackMuted) {
    return isHidden
      ? "Host වෙනත් App එකක සිටී — OS මගින් කැමරාව තාවකාලිකව විරාම ගන්වා ඇත"
      : "කැමරාව තාවකාලිකව විරාම ගන්වා ඇත";
  }
  return null;
}
