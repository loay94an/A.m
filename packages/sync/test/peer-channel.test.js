import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PeerChannel } from "../src/peer-channel.js";
import { Replica } from "../src/replica.js";
import { createOperation } from "@am/domain";

class FakeDataChannel extends EventEmitter {
  readyState = "open";
  bufferedAmount = 0;
  peer;
  send(data) { queueMicrotask(() => this.peer.emit("message", { data })); }
  addEventListener(type, fn) { this.on(type, fn); }
  removeEventListener(type, fn) { this.off(type, fn); }
}

function pair() {
  const a = new FakeDataChannel();
  const b = new FakeDataChannel();
  a.peer = b;
  b.peer = a;
  return [a, b];
}

const movement = (opId, quantityDelta) => createOperation({
  opId, deviceId: "device-a", sequence: Number(opId.slice(1)),
  kind: "inventory.movement", payload: { productId: "rice", quantityDelta },
  createdAt: "2026-12-18T00:00:00.000Z"
});

test("peer transport transfers a batch and acknowledges only after replica apply", async () => {
  const [a, b] = pair();
  const left = new PeerChannel({ channel: a, replica: new Replica(), deviceId: "left" });
  const rightReplica = new Replica();
  const right = new PeerChannel({ channel: b, replica: rightReplica, deviceId: "right" });
  await left.announce();
  const result = await left.sendBatch([movement("o1", 7)]);
  assert.equal(result.inserted, 1);
  assert.equal(rightReplica.inventoryBalance("rice"), 7);
  left.close();
  right.close();
});

test("large batches are split into frames and reassembled", async () => {
  const [a, b] = pair();
  const left = new PeerChannel({ channel: a, replica: new Replica(), deviceId: "left", maxFrameChars: 256 });
  const replica = new Replica();
  const right = new PeerChannel({ channel: b, replica, deviceId: "right", maxFrameChars: 256 });
  const batch = Array.from({ length: 40 }, (_, i) => movement("o" + (i + 1), 1));
  const result = await left.sendBatch(batch);
  assert.equal(result.inserted, 40);
  assert.equal(replica.inventoryBalance("rice"), 40);
  left.close();
  right.close();
});

test("invalid operations are rejected without partially applying a received batch", async () => {
  const [a, b] = pair();
  const left = new PeerChannel({ channel: a, replica: new Replica(), deviceId: "left" });
  const rightReplica = new Replica();
  const right = new PeerChannel({ channel: b, replica: rightReplica, deviceId: "right" });
  const valid = movement("o1", 5);
  const invalid = { ...movement("o2", 1), payload: { productId: "rice", quantityDelta: 0 } };
  const result = await left.sendBatch([valid, invalid]);
  assert.match(result.error, /quantityDelta/);
  assert.equal(rightReplica.size, 0);
  left.close();
  right.close();
});

test("transport rejects oversized batches", async () => {
  const [a, b] = pair();
  const left = new PeerChannel({ channel: a, replica: new Replica(), deviceId: "left" });
  const huge = [{ data: "x".repeat(8 * 1024 * 1024) }];
  await assert.rejects(left.sendBatch(huge), /8 MiB/);
  left.close();
  b.readyState = "closed";
});
