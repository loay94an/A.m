import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PeerSessionCipher } from "../src/session-cipher.js";
import { PairingHandshake } from "../src/pairing-handshake.js";
class FakeDataChannel extends EventEmitter {
  readyState = "open"; peer;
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
async function publicKey() {
  const pair = await globalThis.crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  return globalThis.crypto.subtle.exportKey("jwk", pair.publicKey);
}
test("pairing binds identity public keys into the short code and requires both approvals", async () => {
  const a = new FakeDataChannel(); const b = new FakeDataChannel(); a.peer = b; b.peer = a;
  const [cipherA, cipherB] = await makeCiphers();
  const [keyA, keyB] = await Promise.all([publicKey(), publicKey()]);
  const seenA = []; const seenB = [];
  const left = new PairingHandshake({ channel: a, cipher: cipherA, deviceId: "device-a", expectedPeerDeviceId: "device-b", inviteId: "invite-abcdefghijklmnop", identityPublicKeyJwk: keyA, verifyPeer: async (info) => { seenA.push(info); return true; } });
  const right = new PairingHandshake({ channel: b, cipher: cipherB, deviceId: "device-b", expectedPeerDeviceId: "device-a", inviteId: "invite-abcdefghijklmnop", identityPublicKeyJwk: keyB, verifyPeer: async (info) => { seenB.push(info); return true; } });
  const [resultA, resultB] = await Promise.all([left.start(), right.start()]);
  assert.equal(resultA.mutuallyConfirmed, true);
  assert.equal(resultA.shortAuthenticationCode, resultB.shortAuthenticationCode);
  assert.deepEqual(resultA.peerPublicKeyJwk, keyB);
  assert.deepEqual(resultB.peerPublicKeyJwk, keyA);
  assert.deepEqual(seenA[0].publicKeyJwk, keyB);
  assert.deepEqual(seenB[0].publicKeyJwk, keyA);
});
test("pairing fails when one device rejects user confirmation", async () => {
  const a = new FakeDataChannel(); const b = new FakeDataChannel(); a.peer = b; b.peer = a;
  const [cipherA, cipherB] = await makeCiphers();
  const [keyA, keyB] = await Promise.all([publicKey(), publicKey()]);
  const left = new PairingHandshake({ channel: a, cipher: cipherA, deviceId: "device-a", expectedPeerDeviceId: "device-b", inviteId: "invite-abcdefghijklmnop", identityPublicKeyJwk: keyA, verifyPeer: async () => false });
  const right = new PairingHandshake({ channel: b, cipher: cipherB, deviceId: "device-b", expectedPeerDeviceId: "device-a", inviteId: "invite-abcdefghijklmnop", identityPublicKeyJwk: keyB, verifyPeer: async () => true });
  await assert.rejects(Promise.all([left.start(), right.start()]), /rejected|closed/);
});
