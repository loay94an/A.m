import test from "node:test";
import assert from "node:assert/strict";
import { EncryptedOperationJournal } from "../src/encrypted-operation-journal.js";
import { Replica } from "@am/sync";

class MemoryJournalAdapter {
  records = new Map();
  async appendBatchIfAbsent(entries) {
    const staged = new Map(this.records);
    let inserted = 0;
    for (const entry of entries) {
      const prior = staged.get(entry.key);
      if (prior && prior.fingerprint !== entry.fingerprint) throw new Error("Operation ID collision: " + entry.key.slice(8));
      if (!prior) { staged.set(entry.key, structuredClone({ fingerprint: entry.fingerprint, envelope: entry.envelope })); inserted++; }
    }
    this.records = staged;
    return { inserted, duplicates: entries.length - inserted };
  }
  async getEntriesByPrefix(prefix) {
    return [...this.records.entries()].filter(([key]) => key.startsWith(prefix))
      .map(([key, value]) => ({ key, value: structuredClone(value) }));
  }
}
const passphrase = "AM-journal-test-passphrase-2026";
const op = (opId, sequence, quantityDelta) => ({
  opId, deviceId: "device-a", sequence, kind: "inventory.movement",
  createdAt: "2026-12-18T00:00:00.000Z",
  payload: { productId: "rice", quantityDelta }
});

test("encrypted journal appends immutable operations and is idempotent", async () => {
  const adapter = new MemoryJournalAdapter();
  const journal = new EncryptedOperationJournal({ adapter, passphrase });
  const first = op("stock-1", 1, 4);
  assert.deepEqual(await journal.appendBatch([first]), { inserted: 1, duplicates: 0, total: 1 });
  assert.deepEqual(await journal.appendBatch([first]), { inserted: 0, duplicates: 1, total: 1 });
  assert.equal(JSON.stringify([...adapter.records.values()]).includes("rice"), false);
  assert.deepEqual(await journal.loadAll(), [first]);
  const replica = new Replica();
  assert.deepEqual(await journal.restore(replica), { restored: 1, empty: false, total: 1 });
  assert.equal(replica.inventoryBalance("rice"), 4);
});

test("journal rejects operation ID collisions without partial writes", async () => {
  const adapter = new MemoryJournalAdapter();
  const journal = new EncryptedOperationJournal({ adapter, passphrase });
  await journal.appendBatch([op("stock-1", 1, 4)]);
  await assert.rejects(journal.appendBatch([op("stock-2", 2, 3), op("stock-1", 1, 9)]), /collision/);
  assert.equal(await journal.count(), 1);
  await assert.rejects(journal.appendBatch([op("same", 1, 1), op("same", 1, 2)]), /collision/);
});

test("journal rejects tampered encrypted operation metadata and wrong passphrase", async () => {
  const adapter = new MemoryJournalAdapter();
  const journal = new EncryptedOperationJournal({ adapter, passphrase });
  await journal.appendBatch([op("stock-1", 1, 4)]);
  const locked = new EncryptedOperationJournal({ adapter, passphrase: "wrong-journal-passphrase" });
  await assert.rejects(locked.loadAll(), /Unable to decrypt/);
  const record = adapter.records.get("journal:stock-1");
  record.fingerprint = "tampered";
  await assert.rejects(journal.loadAll(), /integrity metadata/);
});
