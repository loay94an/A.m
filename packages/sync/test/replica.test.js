import test from "node:test";
import assert from "node:assert/strict";
import { createOperation } from "@am/domain";
import { Replica } from "../src/replica.js";

const stock = (opId, quantityDelta) => createOperation({
  opId, deviceId: "device-a", sequence: Number(opId.slice(1)), kind: "inventory.movement",
  payload: { productId: "coffee", quantityDelta }, createdAt: "2026-12-14T00:00:00.000Z"
});

test("replication is idempotent when the same operation arrives more than once", () => {
  const replica = new Replica();
  const op = stock("o1", 12);
  assert.deepEqual(replica.applyBatch([op]), { inserted: 1, duplicates: 0, total: 1 });
  assert.deepEqual(replica.applyBatch([op, op]), { inserted: 0, duplicates: 2, total: 1 });
  assert.equal(replica.inventoryBalance("coffee"), 12);
});

test("independent stock movements merge additively across devices", () => {
  const left = new Replica();
  const right = new Replica();
  const a = stock("o1", 10);
  const b = { ...stock("o2", -3), deviceId: "device-b" };
  left.applyBatch([a, b]);
  right.applyBatch([b, a]);
  assert.equal(left.inventoryBalance("coffee"), 7);
  assert.equal(right.inventoryBalance("coffee"), 7);
});

test("reusing an operation ID with different content is rejected", () => {
  const replica = new Replica();
  replica.applyBatch([stock("o1", 4)]);
  assert.throws(() => replica.applyBatch([stock("o1", 9)]), /collision/);
  assert.equal(replica.inventoryBalance("coffee"), 4);
});

test("a failed batch is atomic and leaves no partial operations", () => {
  const replica = new Replica();
  assert.throws(() => replica.applyBatch([stock("o1", 4), { ...stock("o2", 2), payload: { productId: "coffee", quantityDelta: 0 } }]));
  assert.equal(replica.size, 0);
});

test("ledger postings must balance and account balances are derived from immutable entries", () => {
  const replica = new Replica();
  const posting = createOperation({
    opId: "journal-1", deviceId: "device-a", sequence: 1, kind: "ledger.posting",
    payload: { journalId: "sale-1", currency: "JOD", lines: [
      { accountId: "cash", debitMinor: 2500, creditMinor: 0 },
      { accountId: "sales", debitMinor: 0, creditMinor: 2500 }
    ] }
  });
  replica.applyBatch([posting]);
  assert.equal(replica.accountBalance("cash", "JOD"), 2500);
  assert.equal(replica.accountBalance("sales", "JOD"), -2500);
  assert.throws(() => createOperation({
    opId: "bad", deviceId: "device-a", sequence: 2, kind: "ledger.posting",
    payload: { journalId: "bad", currency: "JOD", lines: [
      { accountId: "cash", debitMinor: 100, creditMinor: 0 },
      { accountId: "sales", debitMinor: 0, creditMinor: 90 }
    ] }
  }), /not balanced/);
});
