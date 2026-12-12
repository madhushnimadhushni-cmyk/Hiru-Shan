import type { CameraFacing, RemoteCommand, StreamMode } from "./shareSession";

export const VALID_REMOTE_COMMANDS: ReadonlySet<string> = new Set([
  "SWITCH_TO_CAMERA",
  "FLIP_CAMERA",
  "SWITCH_TO_SCREEN",
  "REMOTE_STOP",
]);

export function sanitizeRoomId(raw: string): string {
  return raw.trim().replace(/[^A-Za-z0-9_-]/g, "").slice(0, 32);
}

export function isValidRemoteCommand(value: unknown): value is RemoteCommand {
  return typeof value === "string" && VALID_REMOTE_COMMANDS.has(value);
}

export interface RelayStatusUpdate {
  mode: StreamMode;
  facing: CameraFacing;
  hostPeerId?: string | null;
  error?: string;
}

export function isValidRelayStatus(value: unknown): value is RelayStatusUpdate {
  if (!value || typeof value !== "object") {
    return false;
  }
  const obj = value as Record<string, unknown>;
  return (
    (obj.mode === "screen" || obj.mode === "camera") &&
    (obj.facing === "environment" || obj.facing === "user") &&
    (obj.hostPeerId === undefined ||
      obj.hostPeerId === null ||
      typeof obj.hostPeerId === "string") &&
    (obj.error === undefined || typeof obj.error === "string")
  );
}

export function formatRelayLiveStatus(
  mode: StreamMode,
  facing: CameraFacing
): string {
  if (mode === "screen") {
    return "Live (Relay) • තිරය (Screen)";
  }
  return `Live (Relay) • කැමරාව (${facing === "user" ? "Front" : "Back"})`;
}

export function float32ToInt16Pcm(input: Float32Array): Int16Array {
  const output = new Int16Array(input.length);
  for (let i = 0; i < input.length; i += 1) {
    const clamped = Math.max(-1, Math.min(1, input[i]));
    output[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
  }
  return output;
}

export function int16PcmToFloat32(input: Int16Array): Float32Array {
  const output = new Float32Array(input.length);
  for (let i = 0; i < input.length; i += 1) {
    output[i] = input[i] / (input[i] < 0 ? 0x8000 : 0x7fff);
  }
  return output;
}

export function uint8ArrayToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export function base64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}
