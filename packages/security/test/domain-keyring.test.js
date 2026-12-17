import test from "node:test";
import assert from "node:assert/strict";
import { DomainKeyring } from "../src/domain-keyring.js";

class AtomicAdapter {
  value = null;
  async get() { return this.value == null ? null : structuredClone(this.value); }
  async compareAndSwap(key, expected, next) {
    if ((this.value?.revision ?? 0) !== expected) return false;
    this.value = structuredClone(next); return true;
  }
}
const passphrase = "AM-domain-keyring-test-2026";

test("domain keys encrypt separately and rotate without losing old-data access", async () => {
  const adapter = new AtomicAdapter();
  const keyring = await new DomainKeyring({ adapter, passphrase }).initialize(["sales", "finance"]);
  const old = await keyring.encrypt("sales", { totalMinor: 1200 });
  assert.deepEqual(await keyring.decrypt(old), { totalMinor: 1200 });
  const oldKeyId = old.keyId;
  const nextKeyId = await keyring.rotate("sales");
  assert.notEqual(nextKeyId, oldKeyId);
  const next = await keyring.encrypt("sales", { totalMinor: 2500 });
  assert.equal(next.keyId, nextKeyId);
  assert.deepEqual(await keyring.decrypt(old), { totalMinor: 1200 });
  assert.deepEqual(await keyring.decrypt(next), { totalMinor: 2500 });
  await assert.rejects(keyring.decrypt({ ...next, domain: "finance" }));
});

test("keyring survives reload and can securely provision a domain key", async () => {
  const adapterA = new AtomicAdapter();
  const a = await new DomainKeyring({ adapter: adapterA, passphrase }).initialize(["inventory"]);
  const key = await a.exportKey("inventory");
  const adapterB = new AtomicAdapter();
  const b = await new DomainKeyring({ adapter: adapterB, passphrase }).initialize(["sales"]);
  await b.importKey(key);
  const envelope = await a.encrypt("inventory", { count: 9 });
  assert.deepEqual(await b.decrypt(envelope), { count: 9 });
  const reloaded = await new DomainKeyring({ adapter: adapterA, passphrase }).initialize();
  assert.deepEqual(await reloaded.decrypt(envelope), { count: 9 });
});

test("unknown domains and conflicting key IDs fail closed", async () => {
  const adapter = new AtomicAdapter();
  const keyring = await new DomainKeyring({ adapter, passphrase }).initialize(["sales"]);
  await assert.rejects(keyring.encrypt("payroll", {}), /No active key/);
  const key = await keyring.exportKey("sales");
  await assert.rejects(keyring.importKey({ ...key, rawKey: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=" }), /collision/);
});

test("the same revocation rotation ID cannot rotate a domain twice", async () => {
  const adapter = new AtomicAdapter();
  const keyring = await new DomainKeyring({ adapter, passphrase }).initialize(["sales"]);
  const first = await keyring.rotate("sales", { rotationId: "revocation-op-1" });
  const replay = await keyring.rotate("sales", { rotationId: "revocation-op-1" });
  assert.equal(replay, first);
  assert.equal(keyring.currentKeyId("sales"), first);
});

test("join-mode keyring starts empty and imports the owner's domain key", async () => {
  const adapter = new AtomicAdapter();
  const keyring = await new DomainKeyring({ adapter, passphrase }).initializeEmpty();
  assert.deepEqual(keyring.domains(), []);
  const rawKey = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";
  await keyring.importKey({ domain: "sales", keyId: "v1", rawKey, rotationId: "pair-invite-1" });
  assert.deepEqual(keyring.domains(), ["sales"]);
  assert.equal(keyring.currentKeyId("sales"), "v1");
  const envelope = await keyring.encrypt("sales", { invoice: 1 });
  assert.deepEqual(await keyring.decrypt(envelope), { invoice: 1 });
});
