import { PeerSessionCipher } from "./session-cipher.js";
const SCHEME = "am-pair://v1/";
const MAX_TTL_MS = 120_000;
const DEFAULT_TTL_MS = 90_000;
const encoder = new TextEncoder();
function cryptoApi() { if (!globalThis.crypto?.getRandomValues || !globalThis.crypto?.subtle) throw new Error("Secure WebCrypto support is required for device pairing"); return globalThis.crypto; }
function randomBytes(length) { return cryptoApi().getRandomValues(new Uint8Array(length)); }
function toBase64Url(value) { let binary = ""; for (const byte of value) binary += String.fromCharCode(byte); return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, ""); }
function fromBase64Url(value) { if (typeof value !== "string" || value.length > 2048 || !/^[A-Za-z0-9_-]+$/.test(value)) throw new TypeError("Invalid pairing QR payload"); const base64 = value.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - value.length % 4) % 4); const binary = atob(base64); return Uint8Array.from(binary, (char) => char.charCodeAt(0)); }
function encodeText(value) { return toBase64Url(encoder.encode(value)); }
function decodeText(value) { return new TextDecoder("utf-8", { fatal: true }).decode(fromBase64Url(value)); }
function validateDeviceId(deviceId) { if (typeof deviceId !== "string" || !/^[A-Za-z0-9._-]{1,64}$/.test(deviceId)) throw new TypeError("deviceId must be a 1-64 character device identifier"); }
function parsePayload(qrText, now) {
 if (typeof qrText !== "string" || !qrText.startsWith(SCHEME)) throw new TypeError("Unsupported AM pairing QR code");
 const encoded = qrText.slice(SCHEME.length); if (!encoded || encoded.length > 2048) throw new TypeError("Invalid AM pairing QR code");
 let payload; try { payload = JSON.parse(decodeText(encoded)); } catch { throw new TypeError("Malformed AM pairing QR code"); }
 if (!payload || payload.version !== 1 || typeof payload.inviteId !== "string" || !/^[A-Za-z0-9_-]{20,40}$/.test(payload.inviteId)) throw new TypeError("Unsupported AM pairing invitation");
 validateDeviceId(payload.deviceId);
 if (!Number.isSafeInteger(payload.expiresAt) || payload.expiresAt <= now) throw new Error("AM pairing invitation has expired");
 if (payload.expiresAt - now > MAX_TTL_MS) throw new Error("AM pairing invitation expiry is invalid");
 const sessionId = fromBase64Url(payload.sessionId); const pairingSecret = fromBase64Url(payload.secret);
 if (sessionId.byteLength !== 16 || pairingSecret.byteLength !== 32) {
  pairingSecret.fill(0);
  throw new TypeError("Invalid AM pairing key material");
 }
 return { ...payload, sessionId, pairingSecret };
}
/** QR text is a bearer secret: show only to the intended nearby device; never log or persist it. */
export async function createPairingOffer({ deviceId, now = Date.now(), ttlMs = DEFAULT_TTL_MS } = {}) {
 validateDeviceId(deviceId);
 if (!Number.isSafeInteger(now) || now < 0) throw new TypeError("now must be a valid timestamp");
 if (!Number.isSafeInteger(ttlMs) || ttlMs < 10_000 || ttlMs > MAX_TTL_MS) throw new RangeError("Pairing invitation lifetime must be 10-120 seconds");
 const pairingSecret = randomBytes(32); const sessionId = randomBytes(16); const inviteId = toBase64Url(randomBytes(18)); const expiresAt = now + ttlMs;
 const payload = { version: 1, inviteId, deviceId, sessionId: toBase64Url(sessionId), secret: toBase64Url(pairingSecret), expiresAt };
 const qrText = SCHEME + encodeText(JSON.stringify(payload));
 let cipher;
 try { cipher = await PeerSessionCipher.create({ pairingSecret, sessionId, role: "initiator" }); }
 finally { pairingSecret.fill(0); }
 let claimed = false; let expired = false;
 return Object.freeze({
  qrText, inviteId, expiresAt, cipher,
  claim({ peerDeviceId, at = Date.now() } = {}) {
   validateDeviceId(peerDeviceId); if (!Number.isSafeInteger(at) || at < 0) throw new TypeError("at must be a valid timestamp");
   if (expired || at >= expiresAt) { expired = true; throw new Error("AM pairing invitation has expired"); }
   if (claimed) throw new Error("AM pairing invitation has already been used");
   if (peerDeviceId === deviceId) throw new Error("A device cannot pair with itself");
   claimed = true; return Object.freeze({ inviteId, localDeviceId: deviceId, peerDeviceId, claimedAt: at });
  },
  expire() { expired = true; claimed = true; },
  get isClaimed() { return claimed; },
  get isExpired() { return expired || Date.now() >= expiresAt; }
 });
}
export async function acceptPairingQr(qrText, { deviceId, now = Date.now() } = {}) {
 validateDeviceId(deviceId); if (!Number.isSafeInteger(now) || now < 0) throw new TypeError("now must be a valid timestamp");
 const payload = parsePayload(qrText, now);
 if (payload.deviceId === deviceId) {
  payload.pairingSecret.fill(0);
  throw new Error("A device cannot pair with itself");
 }
 let cipher;
 try { cipher = await PeerSessionCipher.create({ pairingSecret: payload.pairingSecret, sessionId: payload.sessionId, role: "responder" }); }
 finally { payload.pairingSecret.fill(0); }
 return Object.freeze({ inviteId: payload.inviteId, inviterDeviceId: payload.deviceId, localDeviceId: deviceId, expiresAt: payload.expiresAt, cipher });
}
export const PAIRING_QR_SCHEME = SCHEME;
export const PAIRING_INVITE_MAX_TTL_MS = MAX_TTL_MS;
