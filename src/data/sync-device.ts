import { createHash } from "node:crypto";
import { homedir, hostname } from "node:os";

/** Stable per-device namespace; never persisted in synchronized Vault settings.
 * Matches the existing ThoughtWindow machine namespace on desktop. */
let cachedDeviceKey: string | null = null;
export function localDeviceKey(): string {
  if (cachedDeviceKey) return cachedDeviceKey;
  try {
    const host = hostname(), home = homedir();
    if (host && home) {
      const key = createHash("sha256").update(`${host}\n${home}`).digest("hex").slice(0, 20);
      if (/^[a-f0-9]{20}$/.test(key)) return cachedDeviceKey = key;
    }
  } catch { /* A desktop OS key may not be available on other platforms. */ }
  try {
    // Browser/mobile fallback: profile-local storage, never inside Vault sync.
    const storage = typeof window !== "undefined" ? window.localStorage : null;
    if (storage) {
      const name = "sws-sync-device-id";
      let key = storage.getItem(name);
      if (!key || !/^[a-z0-9-]{8,64}$/i.test(key)) {
        key = window.crypto.randomUUID();
        storage.setItem(name, key);
      }
      return cachedDeviceKey = key;
    }
  } catch { /* Do not use a shared fallback. */ }
  throw new Error("Stable device identity unavailable. Refusing shared sync write.");
}
