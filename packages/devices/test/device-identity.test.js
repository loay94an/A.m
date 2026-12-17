import test from "node:test";
import assert from "node:assert/strict";
import { DeviceIdentity, verifyDeviceSignature } from "../src/device-identity.js";
import { createDeviceRevocation, verifyDeviceRevocation, applyDeviceRevocation, rotateRevokedDeviceDomains, importRevokedDeviceDomainKeys } from "../src/device-revocation.js";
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
  const operation = await createDeviceRevocation({ opId: "revoke-1", sequence: 1, targetDeviceId: "cashier-phone", targetRole: "cashier", issuedAt: 1000, reason: "Device lost", identity: owner });
  const issuer = { deviceId: "owner-phone", role: "owner", publicKeyJwk: owner.publicKeyJwk };
  assert.equal(await verifyDeviceRevocation(operation, { issuerDeviceId: issuer.deviceId, issuerRole: issuer.role, issuerPublicKeyJwk: issuer.publicKeyJwk }), true);
  assert.equal(await verifyDeviceRevocation(operation, { issuerDeviceId: issuer.deviceId, issuerRole: "manager", issuerPublicKeyJwk: issuer.publicKeyJwk }), false);
  const altered = { ...operation, payload: { ...operation.payload, reason: "not lost" } };
  assert.equal(await verifyDeviceRevocation(altered, { issuerDeviceId: issuer.deviceId, issuerRole: issuer.role, issuerPublicKeyJwk: issuer.publicKeyJwk }), false);
});
test("issuer rotates shared domain keys once and peers import the same key bundle", async () => {
  const owner = await DeviceIdentity.loadOrCreate({ deviceId: "owner-phone", adapter: new AtomicAdapter(), passphrase });
  const operation = await createDeviceRevocation({ opId: "revoke-cashier-1", sequence: 1, targetDeviceId: "cashier-phone", targetRole: "cashier", issuedAt: 2000, identity: owner });
  const records = [{ deviceId: "cashier-phone", role: "cashier", revokedAt: null }];
  const registry = {
    async list() { return records.map((record) => ({ ...record })); },
    async revokeOrRecord({ deviceId, role, now }) {
      const record = records.find((item) => item.deviceId === deviceId);
      if (!record || record.revokedAt) return { changed: false, tombstone: false };
      if (record.role !== role) throw new Error("role mismatch");
      record.revokedAt = now; return { changed: true, tombstone: false };
    }
  };
  const applied = await applyDeviceRevocation({
    operation, issuerDevice: { deviceId: owner.deviceId, role: "owner", publicKeyJwk: owner.publicKeyJwk }, registry
  });
  assert.deepEqual(applied.domainsRequiringRotation, ["sales"]);
  const keyringA = {
    current: new Map([["sales", "v1"]]), keys: new Map(),
    async rotate(domain, { rotationId }) {
      if (this.keys.has(rotationId)) return this.keys.get(rotationId).keyId;
      const item = { domain, keyId: "v2", rawKey: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=" };
      this.keys.set(rotationId, item); this.current.set(domain, "v2"); return "v2";
    },
    async exportKey(domain, keyId) { return this.keys.get("revoke-cashier-1"); }
  };
  const bundle = await rotateRevokedDeviceDomains({ targetRole: applied.targetRole, keyring: keyringA, rotationId: operation.opId });
  const imported = [];
  const keyringB = { async importKey(item) { imported.push(item); return { imported: true, domain: item.domain }; } };
  await importRevokedDeviceDomainKeys({ rotationId: operation.opId, rotationKeys: bundle, keyring: keyringB, expectedDomains: ["sales"] });
  assert.equal(imported.length, 1);
  assert.equal(imported[0].domain, "sales");
  assert.equal(imported[0].rawKey, bundle[0].rawKey);
});
