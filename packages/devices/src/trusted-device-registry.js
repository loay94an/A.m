import { decryptJson, encryptJson } from "@am/security";
const SCHEMA_VERSION = 1;
const MAX_RETRIES = 8;
function validateDeviceId(deviceId) {
  if (typeof deviceId !== "string" || !/^[A-Za-z0-9._-]{1,64}$/.test(deviceId)) throw new TypeError("deviceId must be a 1-64 character identifier");
}
function validateTimestamp(now) {
  if (!Number.isSafeInteger(now) || now < 0) throw new TypeError("now must be a valid timestamp");
}
function emptyState() { return { schemaVersion: SCHEMA_VERSION, devices: [], consumedInviteIds: [] }; }
/** Stores encrypted device metadata only; adapter must provide atomic compareAndSwap. */
export class TrustedDeviceRegistry {
  constructor({ adapter, passphrase, key = "trusted-devices" }) {
    if (!adapter || typeof adapter.get !== "function" || typeof adapter.compareAndSwap !== "function") throw new TypeError("Registry adapter must implement get and atomic compareAndSwap");
    if (typeof key !== "string" || !key.trim()) throw new TypeError("Registry key is required");
    if (typeof passphrase !== "string" || passphrase.length < 12) throw new TypeError("A strong local passphrase is required");
    this.adapter = adapter; this.passphrase = passphrase; this.key = key;
  }
  async #read() {
    const stored = await this.adapter.get(this.key);
    if (stored == null) return { revision: 0, state: emptyState() };
    if (!Number.isSafeInteger(stored.revision) || stored.revision < 1 || !stored.encrypted) throw new TypeError("Invalid trusted-device registry envelope");
    const state = await decryptJson(stored.encrypted, this.passphrase);
    if (!state || state.schemaVersion !== SCHEMA_VERSION || !Array.isArray(state.devices) || !Array.isArray(state.consumedInviteIds)) throw new TypeError("Invalid trusted-device registry payload");
    return { revision: stored.revision, state };
  }
  async #mutate(mutator) {
    for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
      const current = await this.#read(); const next = structuredClone(current.state);
      const result = mutator(next); const revision = current.revision + 1;
      const encrypted = await encryptJson(next, this.passphrase);
      if (await this.adapter.compareAndSwap(this.key, current.revision, { revision, encrypted })) return result;
    }
    throw new Error("Trusted-device registry changed concurrently; retry the operation");
  }
  async register({ deviceId, displayName, role = "staff", inviteId, publicKeyJwk, now = Date.now(), mutuallyConfirmed = false }) {
    validateDeviceId(deviceId); validateTimestamp(now);
    if (typeof displayName !== "string" || !displayName.trim() || displayName.length > 80) throw new TypeError("A device display name (1-80 characters) is required");
    if (!["owner", "manager", "accountant", "cashier", "inventory", "staff"].includes(role)) throw new TypeError("Unknown AM role");
    if (typeof inviteId !== "string" || !/^[A-Za-z0-9_-]{20,40}$/.test(inviteId)) throw new TypeError("A valid invitation ID is required");
    if (mutuallyConfirmed !== true) throw new Error("Both devices must complete the verified pairing handshake first");
    if (!publicKeyJwk || publicKeyJwk.kty !== "EC" || publicKeyJwk.crv !== "P-256" || typeof publicKeyJwk.x !== "string" || typeof publicKeyJwk.y !== "string") throw new TypeError("A verified P-256 device identity key is required");
    return this.#mutate((state) => {
      if (state.consumedInviteIds.includes(inviteId)) throw new Error("Pairing invitation was already consumed");
      if (state.devices.some((item) => item.deviceId === deviceId && !item.revokedAt)) throw new Error("Device is already trusted");
      const record = { deviceId, displayName: displayName.trim(), role, publicKeyJwk: { ...publicKeyJwk }, trustedAt: now, lastSeenAt: now, revokedAt: null };
      state.devices.push(record); state.consumedInviteIds.push(inviteId);
      return Object.freeze({ ...record });
    });
  }
  async touch(deviceId, now = Date.now()) {
    validateDeviceId(deviceId); validateTimestamp(now);
    return this.#mutate((state) => {
      const record = state.devices.find((item) => item.deviceId === deviceId && !item.revokedAt);
      if (!record) throw new Error("Device is not trusted");
      record.lastSeenAt = Math.max(record.lastSeenAt, now); return Object.freeze({ ...record });
    });
  }
  async revokeOrRecord({ deviceId, role, now = Date.now() }) {
    validateDeviceId(deviceId); validateTimestamp(now);
    if (!["owner", "manager", "accountant", "cashier", "inventory", "staff"].includes(role)) throw new TypeError("Unknown AM role");
    return this.#mutate((state) => {
      const record = state.devices.find((item) => item.deviceId === deviceId && !item.revokedAt);
      if (record) {
        if (record.role !== role) throw new Error("Signed revocation role does not match the trusted-device record");
        record.revokedAt = now;
        return { changed: true, tombstone: false };
      }
      const prior = state.devices.find((item) => item.deviceId === deviceId && item.revokedAt);
      if (prior) {
        if (prior.role !== role) throw new Error("Revocation tombstone role conflict");
        return { changed: false, tombstone: true };
      }
      state.devices.push({ deviceId, displayName: "Revoked device", role, publicKeyJwk: null, trustedAt: 0, lastSeenAt: 0, revokedAt: now, revocationTombstone: true });
      return { changed: true, tombstone: true };
    });
  }

  async revoke(deviceId, now = Date.now()) {
    validateDeviceId(deviceId); validateTimestamp(now);
    return this.#mutate((state) => {
      const record = state.devices.find((item) => item.deviceId === deviceId && !item.revokedAt);
      if (!record) return false;
      record.revokedAt = now; return true;
    });
  }
  async isTrusted(deviceId) {
    validateDeviceId(deviceId); const { state } = await this.#read();
    return state.devices.some((item) => item.deviceId === deviceId && !item.revokedAt);
  }
  async assertTrusted(deviceId) {
    if (!await this.isTrusted(deviceId)) {
      const error = new Error("Device is not trusted or has been revoked"); error.code = "AM_DEVICE_REVOKED"; throw error;
    }
  }
  async list() {
    const { state } = await this.#read();
    return state.devices.map((item) => Object.freeze({ ...item }));
  }
}
