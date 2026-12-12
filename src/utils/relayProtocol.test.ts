import test from "node:test";
import assert from "node:assert/strict";
import {
  base64ToUint8Array,
  float32ToInt16Pcm,
  formatRelayLiveStatus,
  int16PcmToFloat32,
  isValidRelayStatus,
  isValidRemoteCommand,
  sanitizeRoomId,
  uint8ArrayToBase64,
} from "./relayProtocol";

test("sanitizeRoomId strips unsafe characters and limits length", () => {
  assert.equal(sanitizeRoomId(" AB12-cd_3 "), "AB12-cd_3");
  assert.equal(sanitizeRoomId("../../etc/passwd"), "etcpasswd");
  assert.equal(sanitizeRoomId("A".repeat(50)).length, 32);
});

test("isValidRemoteCommand accepts only protocol commands", () => {
  assert.equal(isValidRemoteCommand("SWITCH_TO_CAMERA"), true);
  assert.equal(isValidRemoteCommand("FLIP_CAMERA"), true);
  assert.equal(isValidRemoteCommand("SWITCH_TO_SCREEN"), true);
  assert.equal(isValidRemoteCommand("REMOTE_STOP"), true);
  assert.equal(isValidRemoteCommand("INVALID"), false);
  assert.equal(isValidRemoteCommand(123), false);
});

test("isValidRelayStatus validates mode, facing, hostPeerId, and optional error", () => {
  assert.equal(
    isValidRelayStatus({ mode: "camera", facing: "environment" }),
    true
  );
  assert.equal(
    isValidRelayStatus({
      mode: "screen",
      facing: "user",
      hostPeerId: "JU9P7Z",
      error: "msg",
    }),
    true
  );
  assert.equal(
    isValidRelayStatus({ mode: "camera", facing: "user", hostPeerId: null }),
    true
  );
  assert.equal(
    isValidRelayStatus({ mode: "camera", facing: "user", hostPeerId: 123 }),
    false
  );
  assert.equal(isValidRelayStatus({ mode: "other", facing: "user" }), false);
  assert.equal(isValidRelayStatus(null), false);
});

test("formatRelayLiveStatus formats Sinhala/English relay labels", () => {
  assert.equal(
    formatRelayLiveStatus("screen", "environment"),
    "Live (Relay) • තිරය (Screen)"
  );
  assert.equal(
    formatRelayLiveStatus("camera", "user"),
    "Live (Relay) • කැමරාව (Front)"
  );
  assert.equal(
    formatRelayLiveStatus("camera", "environment"),
    "Live (Relay) • කැමරාව (Back)"
  );
});

test("PCM Int16 <-> Float32 and base64 round-trip accurately", () => {
  const input = new Float32Array([-1, -0.5, 0, 0.5, 1]);
  const int16 = float32ToInt16Pcm(input);
  const bytes = new Uint8Array(int16.buffer);
  const b64 = uint8ArrayToBase64(bytes);
  const decodedBytes = base64ToUint8Array(b64);
  const decodedInt16 = new Int16Array(
    decodedBytes.buffer,
    decodedBytes.byteOffset,
    decodedBytes.byteLength / 2
  );
  const output = int16PcmToFloat32(decodedInt16);

  assert.equal(output.length, input.length);
  for (let i = 0; i < input.length; i += 1) {
    assert.ok(Math.abs(output[i] - input[i]) < 0.001);
  }
});
