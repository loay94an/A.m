import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PeerChannel } from "../src/peer-channel.js";
import { PeerSessionCipher } from "../src/session-cipher.js";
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

async function ciphers() {
  const secret = globalThis.crypto.getRandomValues(new Uint8Array(32));
  const sessionId = globalThis.crypto.getRandomValues(new Uint8Array(16));
  return Promise.all([
    PeerSessionCipher.create({ pairingSecret: secret, sessionId, role: "initiator" }),
    PeerSessionCipher.create({ pairingSecret: secret, sessionId, role: "responder" })
  ]);
}

const movement = (opId, quantityDelta) => createOperation({
  opId, deviceId: "device-a", sequence: Number(opId.slice(1)),
  kind: "inventory.movement", payload: { productId: "rice", quantityDelta },
  createdAt: "2026-12-18T00:00:00.000Z"
});

test("session cipher encrypts in both directions and rejects tampering", async () => {
  const [a, b] = await ciphers();
  const encrypted = await a.encrypt("private business data");
  assert.notEqual(encrypted, "private business data");
  assert.equal(await b.decrypt(encrypted), "private business data");
  const tampered = await a.encrypt("altered");
  const broken = JSON.parse(tampered);
  broken.ciphertext = broken.ciphertext.slice(0, -4) + "AAAA";
  await assert.rejects(b.decrypt(JSON.stringify(broken)));
});

test("concurrent encrypt and decrypt calls preserve sequence order", async () => {
  const [a, b] = await ciphers();
  const envelopes = await Promise.all([
    a.encrypt("first"), a.encrypt("second"), a.encrypt("third")
  ]);
  const plaintexts = await Promise.all(envelopes.map((envelope) => b.decrypt(envelope)));
  assert.deepEqual(plaintexts, ["first", "second", "third"]);
});

test("session cipher rejects replayed and out-of-order envelopes", async () => {
  const [a, b] = await ciphers();
  const first = await a.encrypt("first");
  const second = await a.encrypt("second");
  assert.equal(await b.decrypt(first), "first");
  await assert.rejects(b.decrypt(first), /replayed/);
  assert.equal(await b.decrypt(second), "second");
});

test("different pairing secrets cannot decrypt each other's messages", async () => {
  const secretA = globalThis.crypto.getRandomValues(new Uint8Array(32));
  const secretB = globalThis.crypto.getRandomValues(new Uint8Array(32));
  const sessionId = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const a = await PeerSessionCipher.create({ pairingSecret: secretA, sessionId, role: "initiator" });
  const b = await PeerSessionCipher.create({ pairingSecret: secretB, sessionId, role: "responder" });
  await assert.rejects(b.decrypt(await a.encrypt("secret")));
});

test("peer transport transfers batches only through encrypted session envelopes", async () => {
  const [a, b] = pair();
  const [cipherA, cipherB] = await ciphers();
  const left = new PeerChannel({ channel: a, replica: new Replica(), deviceId: "left", cipher: cipherA });
  const rightReplica = new Replica();
  const right = new PeerChannel({ channel: b, replica: rightReplica, deviceId: "right", cipher: cipherB });
  await Promise.all([left.announce(), right.announce()]);
  const result = await left.sendBatch([movement("o1", 7)]);
  assert.equal(result.inserted, 1);
  assert.equal(rightReplica.inventoryBalance("rice"), 7);
  left.close();
  right.close();
});

test("large batches are split, encrypted, reassembled, and applied atomically", async () => {
  const [a, b] = pair();
  const [cipherA, cipherB] = await ciphers();
  const left = new PeerChannel({ channel: a, replica: new Replica(), deviceId: "left", cipher: cipherA, maxFrameChars: 256 });
  const replica = new Replica();
  const right = new PeerChannel({ channel: b, replica, deviceId: "right", cipher: cipherB, maxFrameChars: 256 });
  const batch = Array.from({ length: 40 }, (_, i) => movement("o" + (i + 1), 1));
  await Promise.all([left.announce(), right.announce()]);
  const result = await left.sendBatch(batch);
  assert.equal(result.inserted, 40);
  assert.equal(replica.inventoryBalance("rice"), 40);
  left.close();
  right.close();
});

test("invalid operations reject the sender without partially applying a received batch", async () => {
  const [a, b] = pair();
  const [cipherA, cipherB] = await ciphers();
  const left = new PeerChannel({ channel: a, replica: new Replica(), deviceId: "left", cipher: cipherA });
  const rightReplica = new Replica();
  const right = new PeerChannel({ channel: b, replica: rightReplica, deviceId: "right", cipher: cipherB });
  const valid = movement("o1", 5);
  const invalid = { ...movement("o2", 1), payload: { productId: "rice", quantityDelta: 0 } };
  await Promise.all([left.announce(), right.announce()]);
  await assert.rejects(left.sendBatch([valid, invalid]), /quantityDelta/);
  assert.equal(rightReplica.size, 0);
  left.close();
  right.close();
});

test("transport rejects oversized batches", async () => {
  const [a, b] = pair();
  const [cipherA] = await ciphers();
  const left = new PeerChannel({ channel: a, replica: new Replica(), deviceId: "left", cipher: cipherA });
  const huge = [{ data: "x".repeat(8 * 1024 * 1024) }];
  await assert.rejects(left.sendBatch(huge), /8 MiB/);
  left.close();
  b.readyState = "closed";
});

test("encrypted control messages are processed and acknowledged", async () => {
  const [a, b] = pair(); const [cipherA, cipherB] = await ciphers();
  const left = new PeerChannel({ channel: a, replica: new Replica(), deviceId: "left", cipher: cipherA });
  const right = new PeerChannel({ channel: b, replica: new Replica(), deviceId: "right", cipher: cipherB });
  let received = null;
  right.onControl("domain-key-rotation", async (payload) => { received = payload; return { imported: payload.rotationKeys.length }; });
  await Promise.all([left.announce(), right.announce()]);
  const payload = { rotationId: "revoke-1", rotationKeys: [{ domain: "sales", keyId: "v2", rawKey: "secret-key" }] };
  const result = await left.sendControl("domain-key-rotation", payload);
  assert.deepEqual(received, payload);
  assert.deepEqual(result, { imported: 1 });
  left.close(); right.close();
});
test("control message failures are returned to the sender", async () => {
  const [a, b] = pair(); const [cipherA, cipherB] = await ciphers();
  const left = new PeerChannel({ channel: a, replica: new Replica(), deviceId: "left", cipher: cipherA });
  const right = new PeerChannel({ channel: b, replica: new Replica(), deviceId: "right", cipher: cipherB });
  right.onControl("domain-key-rotation", async () => { throw new Error("rotation refused"); });
  await Promise.all([left.announce(), right.announce()]);
  await assert.rejects(left.sendControl("domain-key-rotation", { rotationId: "revoke-2", rotationKeys: [] }), /rotation refused/);
  left.close(); right.close();
});
