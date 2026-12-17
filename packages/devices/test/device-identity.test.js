import test from "node:test";
import assert from "node:assert/strict";
import { DeviceIdentity, verifyDeviceSignature } from "../src/device-identity.js";
import { createDeviceRevocation, verifyDeviceRevocation, applyDeviceRevocation } from "../src/device-revocation.js";
class AtomicAdapter {
  value = null;
  async get() { return this.value == null ? null : structuredClone(this.value); }
  async compareAndSwap(key, expected, next) {
    if ((this.value?.revision ?? 0) !== expected) return false;
    this.value = structuredClone(next); return true;
  }
}
const passphrase = "AM-device-identity-test-2026";
test("device identity persists encrypted and signs verifiable messages", async () => {
  const adapter = new AtomicAdapter();
  const identity = await DeviceIdentity.loadOrCreate({ deviceId: "owner-phone", adapter, passphrase });
  const signed = { purpose: "test", value: 42 };
  const signature = await identity.sign(signed);
  assert.equal(await verifyDeviceSignature(signed, signature, identity.publicKeyJwk), true);
  assert.equal(await verifyDeviceSignature({ ...signed, value: 43 }, signature, identity.publicKeyJwk), false);
  assert.equal(JSON.stringify(adapter.value).includes("privateKeyJwk"), false);
  const restored = await DeviceIdentity.loadOrCreate({ deviceId: "owner-phone", adapter, passphrase });
  assert.equal(await verifyDeviceSignature(signed, await restored.sign(signed), identity.publicKeyJwk), true);
});
test("only an owner-signed revocation from a trusted identity verifies", async () => {
  const owner = await DeviceIdentity.loadOrCreate({ deviceId: "owner-phone", adapter: new AtomicAdapter(), passphrase });
  const operation = await createDeviceRevocation({ opId: "revoke-1", sequence: 1, targetDeviceId: "cashier-phone", issuedAt: 1000, reason: "Device lost", identity: owner });
  const issuer = { deviceId: "owner-phone", role: "owner", publicKeyJwk: owner.publicKeyJwk };
  assert.equal(await verifyDeviceRevocation(operation, { issuerDeviceId: issuer.deviceId, issuerRole: issuer.role, issuerPublicKeyJwk: issuer.publicKeyJwk }), true);
  assert.equal(await verifyDeviceRevocation(operation, { issuerDeviceId: issuer.deviceId, issuerRole: "manager", issuerPublicKeyJwk: issuer.publicKeyJwk }), false);
  const altered = { ...operation, payload: { ...operation.payload, reason: "not lost" } };
  assert.equal(await verifyDeviceRevocation(altered, { issuerDeviceId: issuer.deviceId, issuerRole: issuer.role, issuerPublicKeyJwk: issuer.publicKeyJwk }), false);
});
test("applying signed revocation rotates target role keys idempotently", async () => {
  const owner = await DeviceIdentity.loadOrCreate({ deviceId: "owner-phone", adapter: new AtomicAdapter(), passphrase });
  const operation = await createDeviceRevocation({ opId: "revoke-cashier-1", sequence: 1, targetDeviceId: "cashier-phone", issuedAt: 2000, identity: owner });
  const records = [{ deviceId: "cashier-phone", role: "cashier", revokedAt: null }];
  const registry = {
    async list() { return records.map((record) => ({ ...record })); },
    async revoke(deviceId, now) {
      const record = records.find((item) => item.deviceId === deviceId);
      if (!record || record.revokedAt) return false;
      record.revokedAt = now; return true;
    }
  };
  const rotations = new Set();
  const keyring = { async rotate(domain, { rotationId }) { rotations.add(domain + ":" + rotationId); return "v2"; } };
  const issuerDevice = { deviceId: owner.deviceId, role: "owner", publicKeyJwk: owner.publicKeyJwk };
  const first = await applyDeviceRevocation({ operation, issuerDevice, registry, keyring });
  const second = await applyDeviceRevocation({ operation, issuerDevice, registry, keyring });
  assert.deepEqual(first.rotatedDomains, ["sales"]);
  assert.equal(first.alreadyRevoked, false);
  assert.equal(second.alreadyRevoked, true);
  assert.equal(rotations.size, 1);
});
