import type { PeerOptions } from "peerjs";

export const DEFAULT_BG_VIDEO =
  "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerBlazes.mp4";

export const FIREFOX_ANDROID_LINK =
  "market://details?id=org.mozilla.firefox";

export const ROOM_ID_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export const ICE_SERVERS = [
  { urls: "stun:stun.l.google.com:19302" },
  { urls: "stun:stun1.l.google.com:19302" },
  { urls: "stun:stun.relay.metered.ca:80" },
  {
    urls: "turn:global.relay.metered.ca:80",
    username: "e8dd65b92f62d3e36cab2d29",
    credential: "uWdWNmkhvyqTEAcO",
  },
  {
    urls: "turn:global.relay.metered.ca:80?transport=tcp",
    username: "e8dd65b92f62d3e36cab2d29",
    credential: "uWdWNmkhvyqTEAcO",
  },
  {
    urls: "turn:global.relay.metered.ca:443",
    username: "e8dd65b92f62d3e36cab2d29",
    credential: "uWdWNmkhvyqTEAcO",
  },
  {
    urls: "turns:global.relay.metered.ca:443?transport=tcp",
    username: "e8dd65b92f62d3e36cab2d29",
    credential: "uWdWNmkhvyqTEAcO",
  },
];

export const PEER_CONFIG: PeerOptions = {
  debug: 0,
  config: {
    iceCandidatePoolSize: 4,
    iceServers: ICE_SERVERS,
  },
};

export type StreamMode = "screen" | "camera";
export type CameraFacing = "environment" | "user";
export type RemoteCommand =
  | "SWITCH_TO_CAMERA"
  | "FLIP_CAMERA"
  | "SWITCH_TO_SCREEN"
  | "REMOTE_STOP";

export interface HostStatusPayload {
  type: "STATUS";
  mode: StreamMode;
  facing: CameraFacing;
  error?: string;
}

export type AppRoute =
  | { mode: "setup"; admin?: boolean }
  | { mode: "host"; roomId: string; customVideoUrl: string; admin?: boolean }
  | { mode: "viewer"; roomId: string; direct?: boolean };

export function parseAppRoute(search: string): AppRoute {
  const params = new URLSearchParams(search);
  const adminFlag = params.get("admin") === "true" || params.get("admin") === "1";
  const viewParam = params.get("view")?.trim() ?? "";
  if (viewParam) {
    const isDirect = params.get("direct") === "1";
    return {
      mode: "viewer",
      roomId: viewParam,
      ...(isDirect ? { direct: true } : {}),
    };
  }

  const hostParam = params.get("host")?.trim() ?? "";
  if (hostParam) {
    const vidParam = params.get("vid")?.trim() ?? "";
    return {
      mode: "host",
      roomId: hostParam,
      customVideoUrl: vidParam,
      ...(adminFlag ? { admin: true } : {}),
    };
  }

  const toParam = params.get("to")?.trim() ?? "";
  if (toParam) {
    const vidParam = params.get("vid")?.trim() ?? "";
    return {
      mode: "host",
      roomId: "",
      customVideoUrl: vidParam,
      ...(adminFlag ? { admin: true } : {}),
    };
  }

  return { mode: "setup", ...(adminFlag ? { admin: true } : {}) };
}

export function resolveBaseUrl(loc?: {
  origin?: string;
  pathname?: string;
  href: string;
}): string {
  const target =
    loc ?? (typeof window !== "undefined" ? window.location : undefined);
  if (!target) {
    return "";
  }
  if (target.origin && target.origin !== "null") {
    return `${target.origin}${target.pathname ?? ""}`;
  }
  return target.href.split("?")[0].split("#")[0];
}

export function isPrivateDevPreviewUrl(urlOrHost: string): boolean {
  const trimmed = urlOrHost.trim();
  if (!trimmed) return false;
  try {
    const parsed = /^https?:\/\//i.test(trimmed)
      ? new URL(trimmed)
      : new URL(`https://${trimmed}`);
    return /^ais-dev-/i.test(parsed.hostname);
  } catch {
    return /^ais-dev-/i.test(trimmed);
  }
}

export function toSharedAppUrl(url: string): string | null {
  const trimmed = url.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (!/^ais-dev-/i.test(parsed.hostname)) {
      return null;
    }
    parsed.hostname = parsed.hostname.replace(/^ais-dev-/i, "ais-pre-");
    return parsed.toString().replace(/\?.*$/, "").replace(/#.*$/, "");
  } catch {
    return null;
  }
}

export function buildHostInviteUrl(
  baseUrl: string,
  roomId: string,
  videoUrl = ""
): string {
  const cleanBase = baseUrl.split("?")[0].split("#")[0];
  const cleanRoom = roomId.trim();
  let inviteUrl = `${cleanBase}?host=${encodeURIComponent(cleanRoom)}`;
  const trimmedVideo = videoUrl.trim();
  if (trimmedVideo) {
    inviteUrl += `&vid=${encodeURIComponent(trimmedVideo)}`;
  }
  return inviteUrl;
}

export function normalizeCustomBaseUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const candidate = /^https?:\/\//i.test(trimmed)
      ? trimmed
      : `https://${trimmed}`;
    const parsed = new URL(candidate);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    return `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, "/");
  } catch {
    return null;
  }
}

export function buildViewerUrl(
  baseUrl: string,
  roomId: string,
  direct = false
): string {
  const cleanBase = baseUrl.split("?")[0].split("#")[0];
  return `${cleanBase}?view=${encodeURIComponent(roomId.trim())}${
    direct ? "&direct=1" : ""
  }`;
}

export function buildWhatsAppShareUrl(inviteUrl: string): string {
  return `https://wa.me/?text=${encodeURIComponent(
    `මෙම Link එක Open කරන්න: ${inviteUrl}`
  )}`;
}

export function buildSmsInviteHref(inviteUrl: string): string {
  return `sms:?body=${encodeURIComponent(
    `මෙම Link එක Open කරන්න:\n${inviteUrl}`
  )}`;
}

export function generateRoomId(randomFn: () => number = Math.random): string {
  let id = "";
  for (let i = 0; i < 6; i += 1) {
    const idx = Math.floor(randomFn() * ROOM_ID_ALPHABET.length);
    id += ROOM_ID_ALPHABET.charAt(
      Math.min(Math.max(idx, 0), ROOM_ID_ALPHABET.length - 1)
    );
  }
  return id;
}

export function resolveHostRoomId(
  presetRoomId: string,
  randomFn: () => number = Math.random
): string {
  const trimmed = presetRoomId.trim();
  return trimmed || generateRoomId(randomFn);
}

export function isValidPeerId(id: unknown): id is string {
  return (
    typeof id === "string" &&
    id.length > 0 &&
    /^[A-Za-z0-9]+(?:[ _-][A-Za-z0-9]+)*$/.test(id)
  );
}

export function buildHostPeerId(
  roomId: string,
  attempt = 0,
  randomFn: () => number = Math.random
): string {
  const cleanBase = roomId
    .trim()
    .replace(/[^A-Za-z0-9_-]/g, "")
    .replace(/^[_-]+|[_-]+$/g, "");
  const base = isValidPeerId(cleanBase)
    ? cleanBase
    : generateRoomId(randomFn);
  if (attempt <= 0) {
    return base;
  }
  let suffix = "";
  for (let i = 0; i < 4; i += 1) {
    const idx = Math.floor(randomFn() * ROOM_ID_ALPHABET.length);
    suffix += ROOM_ID_ALPHABET.charAt(
      Math.min(Math.max(idx, 0), ROOM_ID_ALPHABET.length - 1)
    );
  }
  return `${base}-${suffix}`;
}

export function toggleCameraFacing(facing: CameraFacing): CameraFacing {
  return facing === "environment" ? "user" : "environment";
}

export function getNextToggleCommand(currentMode: StreamMode): RemoteCommand {
  return currentMode === "screen" ? "SWITCH_TO_CAMERA" : "SWITCH_TO_SCREEN";
}

export function formatViewerLiveStatus(
  mode: StreamMode,
  facing: CameraFacing
): string {
  if (mode === "screen") {
    return "Live • තිරය (Screen)";
  }
  return `Live • කැමරාව (${facing === "user" ? "Front" : "Back"})`;
}

export function isHostStatusPayload(value: unknown): value is HostStatusPayload {
  if (!value || typeof value !== "object") {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  return (
    candidate.type === "STATUS" &&
    (candidate.mode === "screen" || candidate.mode === "camera") &&
    (candidate.facing === "environment" || candidate.facing === "user")
  );
}

export function isLikelyInAppBrowser(userAgent: string): boolean {
  return /FBAN|FBAV|Instagram|Line\/|MicroMessenger|WhatsApp|\bwv\b/i.test(
    userAgent
  );
}

export function formatMediaAccessError(
  error: unknown,
  hasMediaDevices = true
): string {
  if (!hasMediaDevices) {
    return "මෙම Browser එක Camera/Screen සඳහා සහය නොදක්වයි. Chrome හෝ Safari භාවිතා කරන්න.";
  }

  const name =
    error instanceof Error
      ? error.name
      : typeof error === "object" && error !== null && "name" in error
      ? String((error as { name: unknown }).name)
      : "";

  if (name === "NotAllowedError" || name === "PermissionDeniedError") {
    return "Camera/Screen අවසරය ප්‍රතික්ෂේප විය. Browser Settings වලින් Allow කරන්න.";
  }
  if (name === "NotFoundError" || name === "DevicesNotFoundError") {
    return "මෙම උපාංගයේ Camera එකක් හමු නොවීය.";
  }
  if (name === "NotReadableError" || name === "TrackStartError") {
    return "Camera වෙනත් App එකක් මගින් භාවිතා වෙමින් පවතී.";
  }

  return "Camera/Screen ලබා ගැනීමට නොහැකි විය. Chrome හෝ Safari භාවිතා කරන්න.";
}

export interface VideoInputLike {
  kind: string;
  deviceId: string;
  label: string;
}

export function selectAlternateVideoDeviceId(
  devices: VideoInputLike[],
  currentDeviceId: string,
  targetFacing: CameraFacing
): string | null {
  const videoInputs = devices.filter(
    (d) => d.kind === "videoinput" && Boolean(d.deviceId)
  );
  if (videoInputs.length === 0) {
    return null;
  }

  const desiredPattern =
    targetFacing === "user"
      ? /front|user|selfie|facetime/i
      : /back|rear|environment/i;

  const labelMatch = videoInputs.find(
    (d) => d.deviceId !== currentDeviceId && desiredPattern.test(d.label)
  );
  if (labelMatch) {
    return labelMatch.deviceId;
  }

  const otherDevice = videoInputs.find((d) => d.deviceId !== currentDeviceId);
  if (otherDevice) {
    return otherDevice.deviceId;
  }

  return videoInputs[0]?.deviceId ?? null;
}

export function shouldRecoverMediaTrack(
  isSharing: boolean,
  isVisible: boolean,
  readyState: MediaStreamTrackState | null | undefined
): boolean {
  if (!isSharing || !isVisible) {
    return false;
  }
  return !readyState || readyState === "ended";
}

export function normalizeRoomPin(raw: string): string {
  return raw.replace(/\D/g, "").slice(0, 4);
}

export function isValidRoomPin(pin: string): boolean {
  return /^\d{4}$/.test(pin);
}

export async function probeRelayAvailability(
  fetchImpl: typeof fetch = fetch,
  timeoutMs = 2500
): Promise<boolean> {
  if (typeof fetchImpl !== "function") {
    return false;
  }
  const controller =
    typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer =
    controller && typeof setTimeout === "function"
      ? setTimeout(() => controller.abort(), timeoutMs)
      : null;
  try {
    const res = await fetchImpl("/api/health", {
      cache: "no-store",
      ...(controller ? { signal: controller.signal } : {}),
    });
    if (!res.ok) return false;
    const contentType = res.headers.get("content-type") ?? "";
    if (!contentType.toLowerCase().includes("application/json")) {
      return false;
    }
    const data = (await res.json()) as { ok?: unknown };
    return data?.ok === true;
  } catch {
    return false;
  } finally {
    if (timer !== null && typeof clearTimeout === "function") {
      clearTimeout(timer);
    }
  }
}
