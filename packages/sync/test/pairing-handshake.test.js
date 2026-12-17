import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PeerSessionCipher } from "../src/session-cipher.js";
import { PairingHandshake } from "../src/pairing-handshake.js";

class FakeDataChannel extends EventEmitter {
  readyState = "open";
  peer;
  send(data) { queueMicrotask(() => this.peer.emit("message", { data })); }
  addEventListener(type, fn) { this.on(type, fn); }
  removeEventListener(type, fn) { this.off(type, fn); }
}
async function makeCiphers() {
  const secret = globalThis.crypto.getRandomValues(new Uint8Array(32));
  const sessionId = globalThis.crypto.getRandomValues(new Uint8Array(16));
  return Promise.all([
    PeerSessionCipher.create({ pairingSecret: secret, sessionId, role: "initiator" }),
    PeerSessionCipher.create({ pairingSecret: secret, sessionId, role: "responder" })
  ]);
}
test("pairing requires matching short codes and approval on both devices", async () => {
  const a = new FakeDataChannel(); const b = new FakeDataChannel(); a.peer = b; b.peer = a;
  const [cipherA, cipherB] = await makeCiphers();
  const seenA = []; const seenB = [];
  const left = new PairingHandshake({
    channel: a, cipher: cipherA, deviceId: "device-a", expectedPeerDeviceId: "device-b", inviteId: "invite-abcdefghijklmnop",
    verifyPeer: async (info) => { seenA.push(info); return true; }
  });
  const right = new PairingHandshake({
    channel: b, cipher: cipherB, deviceId: "device-b", expectedPeerDeviceId: "device-a", inviteId: "invite-abcdefghijklmnop",
    verifyPeer: async (info) => { seenB.push(info); return true; }
  });
  const [resultA, resultB] = await Promise.all([left.start(), right.start()]);
  assert.equal(resultA.mutuallyConfirmed, true);
  assert.equal(resultB.mutuallyConfirmed, true);
  assert.equal(resultA.shortAuthenticationCode, resultB.shortAuthenticationCode);
  assert.equal(seenA[0].shortAuthenticationCode, seenB[0].shortAuthenticationCode);
});
test("pairing fails when one device rejects user confirmation", async () => {
  const a = new FakeDataChannel(); const b = new FakeDataChannel(); a.peer = b; b.peer = a;
  const [cipherA, cipherB] = await makeCiphers();
  const left = new PairingHandshake({
    channel: a, cipher: cipherA, deviceId: "device-a", expectedPeerDeviceId: "device-b", inviteId: "invite-abcdefghijklmnop",
    verifyPeer: async () => false
  });
  const right = new PairingHandshake({
    channel: b, cipher: cipherB, deviceId: "device-b", expectedPeerDeviceId: "device-a", inviteId: "invite-abcdefghijklmnop",
    verifyPeer: async () => true
  });
  await assert.rejects(Promise.all([left.start(), right.start()]), /rejected|closed/);
});
