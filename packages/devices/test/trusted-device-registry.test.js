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
test("trusted devices are encrypted, require mutual confirmation, and can be revoked", async () => {
  const adapter = new AtomicMemoryAdapter();
  const registry = new TrustedDeviceRegistry({ adapter, passphrase });
  await assert.rejects(registry.register({ deviceId: "phone-b", displayName: "Phone B", inviteId: invite }), /handshake/);
  const record = await registry.register({ deviceId: "phone-b", displayName: "Phone B", role: "cashier", inviteId: invite, mutuallyConfirmed: true, now: 100 });
  assert.equal(record.role, "cashier");
  assert.equal(await registry.isTrusted("phone-b"), true);
  assert.equal(JSON.stringify(adapter.value).includes("Phone B"), false);
  await assert.rejects(registry.register({ deviceId: "phone-c", displayName: "Phone C", inviteId: invite, mutuallyConfirmed: true }), /already consumed/);
  assert.equal(await registry.revoke("phone-b", 200), true);
  assert.equal(await registry.isTrusted("phone-b"), false);
  await assert.rejects(registry.assertTrusted("phone-b"), { code: "AM_DEVICE_REVOKED" });
});
test("registry rejects malformed identities", async () => {
  const registry = new TrustedDeviceRegistry({ adapter: new AtomicMemoryAdapter(), passphrase });
  await assert.rejects(registry.register({ deviceId: "bad id", displayName: "Bad", inviteId: invite, mutuallyConfirmed: true }));
  await registry.register({ deviceId: "phone-a", displayName: "Phone A", inviteId: invite, mutuallyConfirmed: true });
  assert.equal((await registry.list()).length, 1);
});
