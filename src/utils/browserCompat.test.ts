import test from "node:test";
import assert from "node:assert/strict";
import {
  buildCameraConstraintAttempts,
  buildCombinedMediaConstraintAttempts,
  dataUrlToJpegBlob,
  detectBrowserCapabilities,
  formatHostBackgroundStatus,
  formatHostBrowserNotice,
  getDisplayMediaConstraints,
  resolveScreenShareStrategy,
  supportsPictureInPicture,
} from "./browserCompat";

test("detectBrowserCapabilities accurately identifies iOS Safari, Android Chrome, Samsung Internet, Firefox, and In-App WebViews", () => {
  const iosSafari = detectBrowserCapabilities({
    userAgent:
      "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1",
    isSecureContext: true,
    hasMediaDevices: true,
    hasGetUserMedia: true,
    hasGetDisplayMedia: false,
    hasWebRTC: true,
  });
  assert.equal(iosSafari.isIOS, true);
  assert.equal(iosSafari.isSafari, true);
  assert.equal(iosSafari.isAndroid, false);
  assert.equal(iosSafari.isInAppBrowser, false);
  assert.equal(iosSafari.supportsCamera, true);
  assert.equal(iosSafari.supportsScreenShare, false);

  const samsung = detectBrowserCapabilities({
    userAgent:
      "Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/24.0 Chrome/117.0.0.0 Mobile Safari/537.36",
    isSecureContext: true,
    hasMediaDevices: true,
    hasGetUserMedia: true,
    hasGetDisplayMedia: false,
    hasWebRTC: true,
  });
  assert.equal(samsung.isAndroid, true);
  assert.equal(samsung.isSafari, false);
  assert.equal(samsung.isInAppBrowser, false);
  assert.equal(samsung.supportsCamera, true);

  const androidFirefox = detectBrowserCapabilities({
    userAgent:
      "Mozilla/5.0 (Android 14; Mobile; rv:125.0) Gecko/125.0 Firefox/125.0",
    isSecureContext: true,
    hasMediaDevices: true,
    hasGetUserMedia: true,
    hasGetDisplayMedia: true,
    hasWebRTC: true,
  });
  assert.equal(androidFirefox.isAndroid, true);
  assert.equal(androidFirefox.isFirefox, true);
  assert.equal(androidFirefox.supportsScreenShare, true);

  const whatsappWebView = detectBrowserCapabilities({
    userAgent:
      "Mozilla/5.0 (Linux; Android 13; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/120.0.0.0 Mobile Safari/537.36",
    isSecureContext: true,
    hasMediaDevices: false,
    hasGetUserMedia: false,
    hasGetDisplayMedia: false,
    hasWebRTC: true,
  });
  assert.equal(whatsappWebView.isInAppBrowser, true);
  assert.equal(whatsappWebView.supportsCamera, false);
});

test("getDisplayMediaConstraints avoids Chromium-only displaySurface on Firefox and Safari", () => {
  assert.deepEqual(
    getDisplayMediaConstraints({ isFirefox: true, isSafari: false }),
    { video: true, audio: false }
  );
  assert.deepEqual(
    getDisplayMediaConstraints({ isFirefox: false, isSafari: true }),
    { video: true, audio: false }
  );
  const chromeOpts = getDisplayMediaConstraints({
    isFirefox: false,
    isSafari: false,
  });
  assert.equal(typeof chromeOpts.video, "object");
});

test("camera and combined media constraint builders provide progressive fallbacks", () => {
  const exactAttempts = buildCameraConstraintAttempts("user", true);
  assert.equal(exactAttempts.length, 3);
  assert.deepEqual(exactAttempts[0], {
    video: { facingMode: { exact: "user" } },
    audio: false,
  });

  const idealAttempts = buildCameraConstraintAttempts("environment", false);
  assert.equal(idealAttempts.length, 2);
  assert.deepEqual(idealAttempts[0], {
    video: { facingMode: { ideal: "environment" } },
    audio: false,
  });

  const combined = buildCombinedMediaConstraintAttempts("environment");
  assert.equal(combined.length, 3);
  assert.ok(typeof combined[0].audio === "object");
  assert.equal(combined[2].audio, true);
});

test("resolveScreenShareStrategy picks screen, fallback-camera, or unsupported", () => {
  assert.equal(
    resolveScreenShareStrategy({
      supportsScreenShare: true,
      supportsCamera: true,
    }),
    "screen"
  );
  assert.equal(
    resolveScreenShareStrategy({
      supportsScreenShare: false,
      supportsCamera: true,
    }),
    "fallback-camera"
  );
  assert.equal(
    resolveScreenShareStrategy({
      supportsScreenShare: false,
      supportsCamera: false,
    }),
    "unsupported"
  );
});

test("dataUrlToJpegBlob converts base64 data URLs to Blob when toBlob is unavailable", () => {
  const sampleBase64 = "data:image/jpeg;base64,/9j/4AAQSkZJRg==";
  const blob = dataUrlToJpegBlob(sampleBase64);
  assert.ok(blob instanceof Blob);
  assert.equal(blob.type, "image/jpeg");
  assert.ok(blob.size > 0);
  assert.equal(dataUrlToJpegBlob("invalid"), null);
});

test("formatHostBrowserNotice prioritizes insecure context and platform-specific in-app guidance", () => {
  const insecure = detectBrowserCapabilities({
    userAgent: "Chrome/124.0",
    isSecureContext: false,
    hasMediaDevices: false,
    hasGetUserMedia: false,
    hasGetDisplayMedia: false,
    hasWebRTC: false,
  });
  assert.ok(formatHostBrowserNotice(insecure)?.includes("HTTPS"));

  const iosInApp = detectBrowserCapabilities({
    userAgent:
      "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Instagram 300.0",
    isSecureContext: true,
    hasMediaDevices: true,
    hasGetUserMedia: true,
    hasGetDisplayMedia: false,
    hasWebRTC: true,
  });
  assert.ok(formatHostBrowserNotice(iosInApp)?.includes("Safari"));

  const standardChrome = detectBrowserCapabilities({
    userAgent:
      "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/124.0 Mobile Safari/537.36",
    isSecureContext: true,
    hasMediaDevices: true,
    hasGetUserMedia: true,
    hasGetDisplayMedia: true,
    hasWebRTC: true,
  });
  assert.equal(formatHostBrowserNotice(standardChrome), null);
});

test("supportsPictureInPicture and formatHostBackgroundStatus reflect PiP and OS camera pause states", () => {
  assert.equal(
    supportsPictureInPicture({
      pictureInPictureEnabled: true,
      disablePictureInPicture: false,
      hasRequestPictureInPicture: true,
    }),
    true
  );
  assert.equal(
    supportsPictureInPicture({
      pictureInPictureEnabled: true,
      disablePictureInPicture: true,
      hasRequestPictureInPicture: true,
    }),
    false
  );
  assert.equal(
    supportsPictureInPicture({
      pictureInPictureEnabled: false,
      disablePictureInPicture: false,
      hasRequestPictureInPicture: true,
    }),
    false
  );

  assert.ok(
    formatHostBackgroundStatus("camera", true, true)?.includes("වෙනත් App")
  );
  assert.equal(formatHostBackgroundStatus("camera", false, false), null);
  assert.equal(formatHostBackgroundStatus("screen", true, true), null);
});
