import test from "node:test";
import assert from "node:assert/strict";
import {
  ADMIN_PIN,
  BUY_LICENSE_WHATSAPP_URL,
  generateLicenseKey,
  SECRET_SALT,
  validateLicenseKey,
} from "./license";

test("generateLicenseKey and validateLicenseKey accept valid 1M, 1Y, and LT keys", () => {
  const baseNow = Date.UTC(2026, 5, 1, 12, 0, 0);

  const key1M = generateLicenseKey("1M", 30, baseNow);
  const key1Y = generateLicenseKey("1Y", 365, baseNow);
  const keyLT = generateLicenseKey("LT", 36500, baseNow);

  assert.match(key1M, /^CGPRO-1M-\d{8}-[0-9A-F]{4}$/);
  assert.match(key1Y, /^CGPRO-1Y-\d{8}-[0-9A-F]{4}$/);
  assert.match(keyLT, /^CGPRO-LT-\d{8}-[0-9A-F]{4}$/);

  const v1M = validateLicenseKey(key1M.toLowerCase(), baseNow);
  assert.equal(v1M.valid, true);
  assert.equal(v1M.planType, "1M");

  const v1Y = validateLicenseKey(`  ${key1Y}  `, baseNow);
  assert.equal(v1Y.valid, true);
  assert.equal(v1Y.planType, "1Y");

  const vLT = validateLicenseKey(keyLT, baseNow);
  assert.equal(vLT.valid, true);
  assert.equal(vLT.planType, "LT");
});

test("validateLicenseKey rejects tampered signatures, malformed keys, and expired keys", () => {
  const baseNow = Date.UTC(2026, 5, 1, 12, 0, 0);
  const validKey = generateLicenseKey("1M", 30, baseNow);

  const tampered = `${validKey.slice(0, -1)}${
    validKey.endsWith("0") ? "1" : "0"
  }`;
  assert.equal(validateLicenseKey(tampered, baseNow).valid, false);
  assert.equal(validateLicenseKey("", baseNow).valid, false);
  assert.equal(validateLicenseKey("INVALID-1Y-20270101-ABCD", baseNow).valid, false);
  assert.equal(validateLicenseKey("CGPRO-1Y-BADDATE1-ABCD", baseNow).valid, false);

  const farFutureNow = baseNow + 45 * 86400000;
  assert.equal(validateLicenseKey(validKey, farFutureNow).valid, false);
});

test("license constants match commercial specification", () => {
  assert.equal(SECRET_SALT, "CAMGUARD_PRO_SL_2026");
  assert.equal(ADMIN_PIN, "9999");
  assert.equal(
    BUY_LICENSE_WHATSAPP_URL,
    "https://wa.me/94700000000?text=I%20want%20to%20buy%20CamGuard%20Pro"
  );
});
