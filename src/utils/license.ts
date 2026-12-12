export const SECRET_SALT = "CAMGUARD_PRO_SL_2026";
export const LICENSE_KEY_STORAGE_KEY = "cgpro_license_key";
export const LICENSE_EXPIRY_STORAGE_KEY = "cgpro_license_expiry";
export const ADMIN_PIN = "9999";
export const BUY_LICENSE_WHATSAPP_URL =
  "https://wa.me/94700000000?text=I%20want%20to%20buy%20CamGuard%20Pro";

export type LicensePlanType = "1M" | "1Y" | "LT";

export interface LicenseValidationResult {
  valid: boolean;
  planType?: string;
  expiryDate?: string;
}

export function generateLicenseKey(
  planType: LicensePlanType | string,
  daysValid: number,
  nowMs: number = Date.now()
): string {
  const cleanPlan = planType.trim().toUpperCase();
  const expDate = new Date(nowMs + daysValid * 86400000);
  const expiryStr = `${expDate.getFullYear()}${String(
    expDate.getMonth() + 1
  ).padStart(2, "0")}${String(expDate.getDate()).padStart(2, "0")}`;
  const raw = `${cleanPlan}-${expiryStr}-${SECRET_SALT}`;
  let hash = 0;
  for (let i = 0; i < raw.length; i += 1) {
    hash = (hash << 5) - hash + raw.charCodeAt(i);
    hash |= 0;
  }
  const sig = Math.abs(hash)
    .toString(16)
    .toUpperCase()
    .padStart(4, "0")
    .slice(0, 4);
  return `CGPRO-${cleanPlan}-${expiryStr}-${sig}`;
}

export function validateLicenseKey(
  key: string | null | undefined,
  nowMs: number = Date.now()
): LicenseValidationResult {
  if (!key) return { valid: false };
  const parts = key.trim().toUpperCase().split("-");
  if (parts.length !== 4 || parts[0] !== "CGPRO") {
    return { valid: false };
  }
  const [, planType, expiryStr, sig] = parts;
  if (!planType || !/^\d{8}$/.test(expiryStr)) {
    return { valid: false };
  }

  const raw = `${planType}-${expiryStr}-${SECRET_SALT}`;
  let hash = 0;
  for (let i = 0; i < raw.length; i += 1) {
    hash = (hash << 5) - hash + raw.charCodeAt(i);
    hash |= 0;
  }
  const expectedSig = Math.abs(hash)
    .toString(16)
    .toUpperCase()
    .padStart(4, "0")
    .slice(0, 4);

  if (sig !== expectedSig) {
    return { valid: false };
  }

  const year = parseInt(expiryStr.slice(0, 4), 10);
  const month = parseInt(expiryStr.slice(4, 6), 10) - 1;
  const day = parseInt(expiryStr.slice(6, 8), 10);
  const expDate = new Date(year, month, day, 23, 59, 59);
  if (Number.isNaN(expDate.getTime()) || nowMs > expDate.getTime()) {
    return { valid: false };
  }

  return {
    valid: true,
    planType,
    expiryDate: `${expiryStr.slice(0, 4)}-${expiryStr.slice(
      4,
      6
    )}-${expiryStr.slice(6, 8)}`,
  };
}

export function readStoredLicense(
  nowMs: number = Date.now()
): LicenseValidationResult & { key?: string } {
  try {
    if (typeof window === "undefined" || !window.localStorage) {
      return { valid: false };
    }
    const storedKey = window.localStorage.getItem(LICENSE_KEY_STORAGE_KEY);
    if (!storedKey) return { valid: false };
    const result = validateLicenseKey(storedKey, nowMs);
    if (!result.valid) {
      return { valid: false };
    }
    return { ...result, key: storedKey.trim().toUpperCase() };
  } catch {
    return { valid: false };
  }
}

export function storeLicenseKey(
  key: string,
  nowMs: number = Date.now()
): LicenseValidationResult {
  const result = validateLicenseKey(key, nowMs);
  if (!result.valid || !result.expiryDate) {
    return { valid: false };
  }
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      window.localStorage.setItem(
        LICENSE_KEY_STORAGE_KEY,
        key.trim().toUpperCase()
      );
      window.localStorage.setItem(
        LICENSE_EXPIRY_STORAGE_KEY,
        result.expiryDate
      );
    }
  } catch {
    // Ignore storage failures in restricted contexts.
  }
  return result;
}

export function clearStoredLicense(): void {
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      window.localStorage.removeItem(LICENSE_KEY_STORAGE_KEY);
      window.localStorage.removeItem(LICENSE_EXPIRY_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors.
  }
}
