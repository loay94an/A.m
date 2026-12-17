import { decryptJson, encryptJson } from "@am/security";
import { stableStringify } from "@am/domain";
function cryptoApi() {
  if (!globalThis.crypto?.subtle || !globalThis.crypto?.getRandomValues) throw new Error("WebCrypto is required");
  return globalThis.crypto;
}
function toBase64(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}
function fromBase64(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9+/]{80,100}={0,2}$/.test(value)) throw new TypeError("Invalid device signature encoding");
  return Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
}
function validateDeviceId(deviceId) {
  if (typeof deviceId !== "string" || !/^[A-Za-z0-9._-]{1,64}$/.test(deviceId)) throw new TypeError("Invalid device ID");
}
export class DeviceIdentity {
  constructor({ deviceId, privateKey, publicKeyJwk }) {
    this.deviceId = deviceId; this.privateKey = privateKey;
    this.publicKeyJwk = Object.freeze({ ...publicKeyJwk });
  }
  static async loadOrCreate({ deviceId, adapter, passphrase, key = "device-identity" }) {
    validateDeviceId(deviceId);
    if (!adapter || typeof adapter.get !== "function" || typeof adapter.compareAndSwap !== "function") throw new TypeError("Identity adapter must implement get and atomic compareAndSwap");
    if (typeof passphrase !== "string" || passphrase.length < 12) throw new TypeError("A strong local passphrase is required");
    const stored = await adapter.get(key);
    if (stored) {
      const state = await decryptJson(stored.encrypted, passphrase);
      if (state.deviceId !== deviceId) throw new Error("Stored identity belongs to a different device");
      const privateKey = await cryptoApi().subtle.importKey("jwk", state.privateKeyJwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
      return new DeviceIdentity({ deviceId, privateKey, publicKeyJwk: state.publicKeyJwk });
    }
    const pair = await cryptoApi().subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
    const privateKeyJwk = await cryptoApi().subtle.exportKey("jwk", pair.privateKey);
    const publicKeyJwk = await cryptoApi().subtle.exportKey("jwk", pair.publicKey);
    const encrypted = await encryptJson({ deviceId, privateKeyJwk, publicKeyJwk }, passphrase);
    if (!await adapter.compareAndSwap(key, 0, { revision: 1, encrypted })) return DeviceIdentity.loadOrCreate({ deviceId, adapter, passphrase, key });
    const privateKey = await cryptoApi().subtle.importKey("jwk", privateKeyJwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
    return new DeviceIdentity({ deviceId, privateKey, publicKeyJwk });
  }
  async sign(value) {
    const signature = await cryptoApi().subtle.sign({ name: "ECDSA", hash: "SHA-256" }, this.privateKey,
      new TextEncoder().encode(stableStringify(value)));
    return toBase64(new Uint8Array(signature));
  }
}
export async function verifyDeviceSignature(value, signature, publicKeyJwk) {
  if (!publicKeyJwk || publicKeyJwk.kty !== "EC" || publicKeyJwk.crv !== "P-256") return false;
  try {
    const key = await cryptoApi().subtle.importKey("jwk", publicKeyJwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    return cryptoApi().subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, fromBase64(signature),
      new TextEncoder().encode(stableStringify(value)));
  } catch { return false; }
}
