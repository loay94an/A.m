import test from "node:test";
import assert from "node:assert/strict";
import { encryptJson, decryptJson } from "@am/security";
import { EncryptedSnapshotStore } from "../src/encrypted-snapshot-store.js";
import { Replica } from "@am/sync";

const passphrase = "AM-local-test-passphrase-2026";
const sample = [{
  opId: "stock-1",
  deviceId: "device-a",
  sequence: 1,
  kind: "inventory.movement",
  createdAt: "2026-12-18T00:00:00.000Z",
  payload: { productId: "item-1", quantityDelta: 8 }
}];

class MemoryAdapter {
  data = new Map();
  async get(key) { return this.data.get(key) ?? null; }
  async put(key, value) { this.data.set(key, structuredClone(value)); }
}

test("AES-GCM encrypted JSON round-trips without storing plaintext", async () => {
  const envelope = await encryptJson({ secret: "private business data" }, passphrase);
  assert.equal(envelope.algorithm, "AES-256-GCM");
  assert.equal(JSON.stringify(envelope).includes("private business data"), false);
  assert.deepEqual(await decryptJson(envelope, passphrase), { secret: "private business data" });
});

test("wrong passphrase and tampered ciphertext are rejected", async () => {
  const envelope = await encryptJson({ value: 42 }, passphrase);
  await assert.rejects(() => decryptJson(envelope, "different-passphrase-2026"), /Unable to decrypt/);
  const tampered = { ...envelope, ciphertext: envelope.ciphertext.slice(0, -4) + "AAAA" };
  await assert.rejects(() => decryptJson(tampered, passphrase));
});

test("encrypted snapshot restores operations into a fresh replica", async () => {
  const adapter = new MemoryAdapter();
  const store = new EncryptedSnapshotStore(adapter, passphrase);
  assert.deepEqual(await store.save(sample), { saved: 1, encrypted: true });
  assert.equal(JSON.stringify(adapter.data.get("operations")).includes("item-1"), false);

  const replica = new Replica();
  assert.deepEqual(await store.restore(replica), { restored: 1, empty: false, total: 1 });
  assert.equal(replica.inventoryBalance("item-1"), 8);
});

test("empty store restores safely and a wrong key cannot load data", async () => {
  const adapter = new MemoryAdapter();
  const empty = new EncryptedSnapshotStore(adapter, passphrase);
  assert.deepEqual(await empty.restore(new Replica()), { restored: 0, empty: true });

  await empty.save(sample);
  const locked = new EncryptedSnapshotStore(adapter, "not-the-right-passphrase");
  await assert.rejects(() => locked.load(), /Unable to decrypt/);
});

test("weak passphrases and malformed snapshots are rejected", async () => {
  await assert.rejects(() => encryptJson({ ok: true }, "short"), /at least 12/);
  const adapter = new MemoryAdapter();
  const store = new EncryptedSnapshotStore(adapter, passphrase);
  await assert.rejects(() => store.save({ not: "an array" }), /array/);
});
