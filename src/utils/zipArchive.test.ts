import test from "node:test";
import assert from "node:assert/strict";
import { buildStoredZip, crc32 } from "./zipArchive";

test("crc32 matches standard IEEE 802.3 checksum", () => {
  const bytes = new TextEncoder().encode("123456789");
  assert.equal(crc32(bytes), 0xcbf43926);
});

test("buildStoredZip generates valid PKZIP headers, file entries, and EOCD", () => {
  const enc = new TextEncoder();
  const zip = buildStoredZip([
    { name: "README.md", data: enc.encode("Hello CamGuard") },
    { name: "background_cam_app/pubspec.yaml", data: enc.encode("name: background_cam_app\n") },
  ]);

  const dv = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  // Starts with Local File Header PK\x03\x04
  assert.equal(dv.getUint32(0, true), 0x04034b50);
  // Ends with End of Central Directory PK\x05\x06
  const eocdOffset = zip.length - 22;
  assert.equal(dv.getUint32(eocdOffset, true), 0x06054b50);
  assert.equal(dv.getUint16(eocdOffset + 8, true), 2);
  assert.equal(dv.getUint16(eocdOffset + 10, true), 2);

  const text = new TextDecoder().decode(zip);
  assert.ok(text.includes("README.md"));
  assert.ok(text.includes("background_cam_app/pubspec.yaml"));
  assert.ok(text.includes("Hello CamGuard"));
});
