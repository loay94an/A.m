import test from "node:test";
import assert from "node:assert/strict";
import { savePendingRotation, loadPendingRotations, acknowledgePendingRotation } from "../src/pending-rotations.js";
class MemoryAdapter { values = new Map(); async get(key) { return this.values.get(key); } async put(key, value) { this.values.set(key, structuredClone(value)); } async delete(key) { this.values.delete(key); } }
const passphrase = "AM-pending-rotation-test-2026";
test("pending domain-key bundles remain encrypted and are acknowledged per peer", async () => {
  const adapter = new MemoryAdapter();
  const rotationKeys = [{ domain: "sales", keyId: "v2", rawKey: "secret-domain-key-material" }];
  const saved = await savePendingRotation({ adapter, passphrase, rotationId: "rotation-1", targetDeviceId: "lost-phone", targetRole: "cashier", rotationKeys, pendingDeviceIds: ["manager-phone", "accountant-phone", "lost-phone"] });
  assert.equal(saved.saved, true);
  assert.equal(JSON.stringify([...adapter.values.entries()]).includes("secret-domain-key-material"), false);
  let pending = await loadPendingRotations({ adapter, passphrase });
  assert.equal(pending.length, 1);
  assert.deepEqual(pending[0].pendingDeviceIds, ["manager-phone", "accountant-phone"]);
  await acknowledgePendingRotation({ adapter, passphrase, rotationId: "rotation-1", peerDeviceId: "manager-phone" });
  pending = await loadPendingRotations({ adapter, passphrase });
  assert.deepEqual(pending[0].pendingDeviceIds, ["accountant-phone"]);
  await acknowledgePendingRotation({ adapter, passphrase, rotationId: "rotation-1", peerDeviceId: "accountant-phone" });
  assert.deepEqual(await loadPendingRotations({ adapter, passphrase }), []);
});
test("no pending peers means no rotation bundle is retained", async () => {
  const adapter = new MemoryAdapter();
  const result = await savePendingRotation({ adapter, passphrase, rotationId: "rotation-empty", targetDeviceId: "lost-phone", targetRole: "cashier", rotationKeys: [], pendingDeviceIds: ["lost-phone"] });
  assert.deepEqual(result, { saved: false, pendingPeers: 0 });
});
