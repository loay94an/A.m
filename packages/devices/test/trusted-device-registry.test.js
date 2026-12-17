import test from "node:test";
import assert from "node:assert/strict";
import { TrustedDeviceRegistry } from "../src/trusted-device-registry.js";
class AtomicMemoryAdapter {
  value = null;
  async get() { return this.value == null ? null : structuredClone(this.value); }
  async compareAndSwap(key, expectedRevision, next) {
    const actual = this.value?.revision ?? 0;
    if (actual !== expectedRevision) return false;
    this.value = structuredClone(next); return true;
  }
}
const passphrase = "AM-registry-test-passphrase-2026";
const invite = "abcdefghijklmnopqrstuvwx";
const publicKeyJwk = { kty: "EC", crv: "P-256", x: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", y: "BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB" };
test("trusted devices require mutual confirmation and a pinned identity key", async () => {
  const adapter = new AtomicMemoryAdapter();
  const registry = new TrustedDeviceRegistry({ adapter, passphrase });
  await assert.rejects(registry.register({ deviceId: "phone-b", displayName: "Phone B", inviteId: invite, publicKeyJwk }), /handshake/);
  const record = await registry.register({ deviceId: "phone-b", displayName: "Phone B", role: "cashier", inviteId: invite, publicKeyJwk, mutuallyConfirmed: true, now: 100 });
  assert.equal(record.role, "cashier");
  assert.deepEqual(record.publicKeyJwk, publicKeyJwk);
  assert.equal(await registry.isTrusted("phone-b"), true);
  assert.equal(JSON.stringify(adapter.value).includes("Phone B"), false);
  await assert.rejects(registry.register({ deviceId: "phone-c", displayName: "Phone C", inviteId: invite, publicKeyJwk, mutuallyConfirmed: true }), /already consumed/);
  assert.equal(await registry.revoke("phone-b", 200), true);
  assert.equal(await registry.isTrusted("phone-b"), false);
});
test("registry rejects malformed identities", async () => {
  const registry = new TrustedDeviceRegistry({ adapter: new AtomicMemoryAdapter(), passphrase });
  await assert.rejects(registry.register({ deviceId: "bad id", displayName: "Bad", inviteId: invite, publicKeyJwk, mutuallyConfirmed: true }));
  await assert.rejects(registry.register({ deviceId: "phone-a", displayName: "Phone A", inviteId: invite, mutuallyConfirmed: true }));
});

test("re-enrolling a revoked device preserves the revocation audit record", async () => {
  const registry = new TrustedDeviceRegistry({ adapter: new AtomicMemoryAdapter(), passphrase });
  await registry.register({ deviceId: "phone-b", displayName: "Phone B", role: "cashier", inviteId: invite, publicKeyJwk, mutuallyConfirmed: true, now: 100 });
  await registry.revoke("phone-b", 200);
  await registry.register({ deviceId: "phone-b", displayName: "Phone B replacement", role: "cashier", inviteId: "zyxwvutsrqponmlkjihgfedc", publicKeyJwk, mutuallyConfirmed: true, now: 300 });
  const records = await registry.list();
  assert.equal(records.length, 2);
  assert.equal(records[0].revokedAt, 200);
  assert.equal(records[1].revokedAt, null);
  assert.equal(await registry.isTrusted("phone-b"), true);
});

test("signed revocation can create a tombstone on a peer that never saw the enrollment", async () => {
  const registry = new TrustedDeviceRegistry({ adapter: new AtomicMemoryAdapter(), passphrase });
  const result = await registry.revokeOrRecord({ deviceId: "offline-cashier", role: "cashier", now: 500 });
  assert.deepEqual(result, { changed: true, tombstone: true });
  const records = await registry.list();
  assert.equal(records.length, 1);
  assert.equal(records[0].revokedAt, 500);
  assert.equal(records[0].role, "cashier");
  assert.equal(records[0].revocationTombstone, true);
  assert.equal(await registry.isTrusted("offline-cashier"), false);
});
