import test from "node:test";
import assert from "node:assert/strict";
import { PersistentReplica } from "../src/persistent-replica.js";
import { createOperation } from "@am/domain";

const operation = (opId, quantityDelta) => createOperation({
  opId, deviceId: "device-a", sequence: Number(opId.slice(1)),
  kind: "inventory.movement",
  payload: { productId: "coffee", quantityDelta },
  createdAt: "2026-12-18T00:00:00.000Z"
});

class MemoryJournal {
  operations = new Map();
  fail = false;
  async appendBatch(batch) {
    if (this.fail) throw new Error("storage unavailable");
    for (const op of batch) {
      const existing = this.operations.get(op.opId);
      if (existing && JSON.stringify(existing) !== JSON.stringify(op)) throw new Error("collision");
    }
    for (const op of batch) this.operations.set(op.opId, structuredClone(op));
    return { inserted: batch.length };
  }
  async loadAll() { return [...this.operations.values()]; }
}

test("persistent replica commits to journal before exposing changes", async () => {
  const journal = new MemoryJournal();
  const replica = new PersistentReplica({ journal });
  const result = await replica.applyBatch([operation("o1", 6)]);
  assert.equal(result.inserted, 1);
  assert.equal(await journal.operations.size, 1);
  assert.equal(replica.inventoryBalance("coffee"), 6);
});

test("failed durable write leaves in-memory replica unchanged", async () => {
  const journal = new MemoryJournal();
  const replica = new PersistentReplica({ journal });
  journal.fail = true;
  await assert.rejects(replica.applyBatch([operation("o1", 6)]), /storage unavailable/);
  assert.equal(replica.size, 0);
  assert.equal(replica.inventoryBalance("coffee"), 0);
});

test("invalid or colliding batches are rejected before journal append", async () => {
  const journal = new MemoryJournal();
  const replica = new PersistentReplica({ journal });
  await replica.applyBatch([operation("o1", 6)]);
  const invalid = { ...operation("o2", 2), payload: { productId: "coffee", quantityDelta: 0 } };
  await assert.rejects(replica.applyBatch([invalid]));
  assert.equal(journal.operations.size, 1);
  assert.equal(processed, 1);
});

test("restore rehydrates the in-memory replica from the durable journal", async () => {
  const journal = new MemoryJournal();
  await journal.appendBatch([operation("o1", 6), operation("o2", 3)]);
  const replica = new PersistentReplica({ journal });
  const result = await replica.restore();
  assert.equal(result.inserted, 2);
  assert.equal(replica.inventoryBalance("coffee"), 9);
});

test("persistent replica refuses unsigned or unverified revocation operations", async () => {
  const journal = new MemoryJournal();
  const replica = new PersistentReplica({ journal });
  const revocation = {
    opId: "rev-1", deviceId: "owner-phone", sequence: 1,
    kind: "device.revocation", createdAt: "2026-12-18T00:00:00.000Z",
    payload: {
      targetDeviceId: "lost-phone", issuerRole: "owner", issuedAt: 1000,
      reason: "Lost device", signature: "A".repeat(88)
    }
  };
  await assert.rejects(replica.applyBatch([revocation]), /Unverified/);
  assert.equal(journal.operations.size, 0);
  let processed = 0;
  const verifiedReplica = new PersistentReplica({ journal, verifyOperation: async () => true, processOperation: async () => { processed++; } });
  const result = await verifiedReplica.applyBatch([revocation]);
  assert.equal(result.inserted, 1);
  assert.equal(journal.operations.size, 1);
});
