import test from "node:test";
import assert from "node:assert/strict";
import {
  buildHostInviteUrl,
  buildHostPeerId,
  buildSmsInviteHref,
  buildViewerUrl,
  buildWhatsAppShareUrl,
  formatMediaAccessError,
  formatViewerLiveStatus,
  generateRoomId,
  getNextToggleCommand,
  isHostStatusPayload,
  isLikelyInAppBrowser,
  isPrivateDevPreviewUrl,
  isValidPeerId,
  normalizeCustomBaseUrl,
  parseAppRoute,
  PEER_CONFIG,
  probeRelayAvailability,
  resolveBaseUrl,
  resolveHostRoomId,
  ROOM_ID_ALPHABET,
  selectAlternateVideoDeviceId,
  shouldRecoverMediaTrack,
  toggleCameraFacing,
  toSharedAppUrl,
} from "./shareSession";

test("parseAppRoute resolves setup, host (?host=), legacy (?to=), and viewer (?view=)", () => {
  assert.deepEqual(parseAppRoute(""), { mode: "setup" });
  assert.deepEqual(parseAppRoute("?host=AB23CD"), {
    mode: "host",
    roomId: "AB23CD",
    customVideoUrl: "",
  });
  assert.deepEqual(
    parseAppRoute("?host=%20AB23CD%20&vid=https%3A%2F%2Fexample.com%2Fv.mp4"),
    {
      mode: "host",
      roomId: "AB23CD",
      customVideoUrl: "https://example.com/v.mp4",
    }
  );
  assert.deepEqual(parseAppRoute("?to=0771234567"), {
    mode: "host",
    roomId: "",
    customVideoUrl: "",
  });
  assert.deepEqual(parseAppRoute("?view=AB23CD&host=XYZ999"), {
    mode: "viewer",
    roomId: "AB23CD",
  });
});

test("buildHostInviteUrl encodes auto-generated roomId and optional video URL", () => {
  assert.equal(
    buildHostInviteUrl("https://app.example.com/share?old=1", " K7M2P9 "),
    "https://app.example.com/share?host=K7M2P9"
  );

  assert.equal(
    buildHostInviteUrl(
      "https://app.example.com/",
      "K7M2P9",
      "https://cdn.example.com/clip.mp4"
    ),
    "https://app.example.com/?host=K7M2P9&vid=https%3A%2F%2Fcdn.example.com%2Fclip.mp4"
  );
});

test("buildViewerUrl and share href builders format URIs accurately", () => {
  assert.equal(
    buildViewerUrl("https://app.example.com/?host=K7M2P9", "K7M2P9"),
    "https://app.example.com/?view=K7M2P9"
  );

  const waUrl = buildWhatsAppShareUrl("https://app.example.com/?host=K7M2P9");
  assert.ok(waUrl.startsWith("https://wa.me/?text="));
  assert.ok(
    decodeURIComponent(waUrl).includes("https://app.example.com/?host=K7M2P9")
  );

  const smsInvite = buildSmsInviteHref("https://app.example.com/?host=K7M2P9");
  assert.ok(smsInvite.startsWith("sms:?body="));
});

test("resolveHostRoomId keeps preset roomId and falls back to generated code when empty", () => {
  assert.equal(resolveHostRoomId(" K7M2P9 "), "K7M2P9");
  const fallback = resolveHostRoomId("", () => 0.5);
  assert.equal(fallback.length, 6);
  for (const ch of fallback) {
    assert.ok(ROOM_ID_ALPHABET.includes(ch));
  }
});

test("resolveBaseUrl handles standard origin and fallback href", () => {
  assert.equal(
    resolveBaseUrl({
      origin: "https://example.com",
      pathname: "/live",
      href: "https://example.com/live?host=K7M2P9",
    }),
    "https://example.com/live"
  );
  assert.equal(
    resolveBaseUrl({
      origin: "null",
      pathname: "",
      href: "file:///index.html?host=K7M2P9#hash",
    }),
    "file:///index.html"
  );
});

test("generateRoomId produces 6 characters from safe alphabet", () => {
  const id = generateRoomId(() => 0.5);
  assert.equal(id.length, 6);
  for (const ch of id) {
    assert.ok(ROOM_ID_ALPHABET.includes(ch));
  }
});

test("camera facing, mode toggle, and status helpers behave deterministically", () => {
  assert.equal(toggleCameraFacing("environment"), "user");
  assert.equal(toggleCameraFacing("user"), "environment");
  assert.equal(getNextToggleCommand("screen"), "SWITCH_TO_CAMERA");
  assert.equal(getNextToggleCommand("camera"), "SWITCH_TO_SCREEN");
  assert.equal(
    formatViewerLiveStatus("screen", "environment"),
    "Live • තිරය (Screen)"
  );
  assert.equal(
    formatViewerLiveStatus("camera", "user"),
    "Live • කැමරාව (Front)"
  );
  assert.equal(
    formatViewerLiveStatus("camera", "environment"),
    "Live • කැමරාව (Back)"
  );
  assert.equal(
    isHostStatusPayload({ type: "STATUS", mode: "camera", facing: "user" }),
    true
  );
  assert.equal(isHostStatusPayload({ type: "OTHER" }), false);
});

test("in-app browser detection and media error formatting provide actionable guidance", () => {
  assert.equal(
    isLikelyInAppBrowser(
      "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 [FBAN/MessengerForAndroid;FBAV/420.0]"
    ),
    true
  );
  assert.equal(
    isLikelyInAppBrowser(
      "Mozilla/5.0 (Linux; Android 13; wv) AppleWebKit/537.36 Chrome/124.0.0.0 Mobile Safari/537.36"
    ),
    true
  );
  assert.equal(
    isLikelyInAppBrowser(
      "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/124.0.0.0 Mobile Safari/537.36"
    ),
    false
  );

  assert.ok(
    formatMediaAccessError(null, false).includes("Chrome හෝ Safari")
  );
  const permErr = new Error("Denied");
  permErr.name = "NotAllowedError";
  assert.ok(formatMediaAccessError(permErr, true).includes("Allow"));

  const busyErr = new Error("Busy");
  busyErr.name = "NotReadableError";
  assert.ok(formatMediaAccessError(busyErr, true).includes("වෙනත් App"));

  assert.ok((PEER_CONFIG.config?.iceServers?.length ?? 0) >= 4);
});

test("selectAlternateVideoDeviceId picks opposite front/back camera by label or fallback", () => {
  const devices = [
    { kind: "audioinput", deviceId: "mic1", label: "Mic" },
    { kind: "videoinput", deviceId: "cam-back", label: "camera2 0, facing back" },
    { kind: "videoinput", deviceId: "cam-front", label: "camera2 1, facing front" },
  ];

  assert.equal(
    selectAlternateVideoDeviceId(devices, "cam-back", "user"),
    "cam-front"
  );
  assert.equal(
    selectAlternateVideoDeviceId(devices, "cam-front", "environment"),
    "cam-back"
  );

  // When labels are blank (before permission or generic), picks the other camera
  const unlabeled = [
    { kind: "videoinput", deviceId: "id-0", label: "" },
    { kind: "videoinput", deviceId: "id-1", label: "" },
  ];
  assert.equal(
    selectAlternateVideoDeviceId(unlabeled, "id-0", "user"),
    "id-1"
  );
});

test("shouldRecoverMediaTrack triggers only when sharing, visible, and track ended/missing", () => {
  assert.equal(shouldRecoverMediaTrack(false, true, "ended"), false);
  assert.equal(shouldRecoverMediaTrack(true, false, "ended"), false);
  assert.equal(shouldRecoverMediaTrack(true, true, "live"), false);
  assert.equal(shouldRecoverMediaTrack(true, true, "ended"), true);
  assert.equal(shouldRecoverMediaTrack(true, true, null), true);
});

test("isValidPeerId and buildHostPeerId produce PeerJS-safe IDs with fallback suffixes", () => {
  assert.equal(isValidPeerId("JU9P7Z"), true);
  assert.equal(isValidPeerId("JU9P7Z-AB12"), true);
  assert.equal(isValidPeerId("-bad"), false);
  assert.equal(isValidPeerId(""), false);
  assert.equal(isValidPeerId(null), false);

  assert.equal(buildHostPeerId("JU9P7Z", 0), "JU9P7Z");
  const fallback = buildHostPeerId("JU9P7Z", 1, () => 0.5);
  assert.ok(fallback.startsWith("JU9P7Z-"));
  assert.equal(isValidPeerId(fallback), true);

  const sanitized = buildHostPeerId(" _JU9P7Z_ ", 0);
  assert.equal(sanitized, "JU9P7Z");
});

test("isPrivateDevPreviewUrl and toSharedAppUrl detect ais-dev hosts and map to ais-pre", () => {
  assert.equal(
    isPrivateDevPreviewUrl("https://ais-dev-abc123.asia-northeast1.run.app/"),
    true
  );
  assert.equal(
    isPrivateDevPreviewUrl("https://ais-pre-abc123.asia-northeast1.run.app/"),
    false
  );
  assert.equal(isPrivateDevPreviewUrl("http://localhost:3000/"), false);

  assert.equal(
    toSharedAppUrl("https://ais-dev-abc123.asia-northeast1.run.app/"),
    "https://ais-pre-abc123.asia-northeast1.run.app/"
  );
  assert.equal(
    toSharedAppUrl("https://ais-pre-abc123.asia-northeast1.run.app/"),
    null
  );
});

test("normalizeCustomBaseUrl and direct=1 route mode work for external static hosts", () => {
  assert.equal(
    normalizeCustomBaseUrl("my-share.netlify.app"),
    "https://my-share.netlify.app/"
  );
  assert.equal(
    normalizeCustomBaseUrl("https://my-share.tiiny.site/index.html?x=1"),
    "https://my-share.tiiny.site/index.html"
  );
  assert.equal(normalizeCustomBaseUrl("   "), null);

  assert.equal(
    buildViewerUrl("https://app.example.com/", "K7M2P9", true),
    "https://app.example.com/?view=K7M2P9&direct=1"
  );
  assert.deepEqual(parseAppRoute("?view=K7M2P9&direct=1"), {
    mode: "viewer",
    roomId: "K7M2P9",
    direct: true,
  });
});

test("probeRelayAvailability returns true only for healthy JSON /api/health and false on static HTML or 404", async () => {
  const okFetch = (async () =>
    new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { "content-type": "application/json" },
    })) as unknown as typeof fetch;
  assert.equal(await probeRelayAvailability(okFetch), true);

  const staticHtmlFetch = (async () =>
    new Response("<!doctype html><html></html>", {
      status: 200,
      headers: { "content-type": "text/html" },
    })) as unknown as typeof fetch;
  assert.equal(await probeRelayAvailability(staticHtmlFetch), false);

  const notFoundFetch = (async () =>
    new Response("Not Found", {
      status: 404,
      headers: { "content-type": "text/plain" },
    })) as unknown as typeof fetch;
  assert.equal(await probeRelayAvailability(notFoundFetch), false);

  const throwingFetch = (async () => {
    throw new Error("Offline");
  }) as unknown as typeof fetch;
  assert.equal(await probeRelayAvailability(throwingFetch), false);
});

