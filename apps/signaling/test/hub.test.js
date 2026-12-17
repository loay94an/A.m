import test from "node:test";
import assert from "node:assert/strict";
import { EphemeralSignalingHub } from "../src/hub.js";
class FakeSocket {
  readyState = 1;
  messages = [];
  send(value) { this.messages.push(JSON.parse(value)); }
}
const roomId = "abcdefghijklmnopqrstuvwx";
test("signaling relays only ephemeral offer, answer, and ICE between two devices", () => {
  const hub = new EphemeralSignalingHub();
  const a = new FakeSocket(); const b = new FakeSocket();
  hub.join(a, { roomId, deviceId: "device-a" });
  hub.join(b, { roomId, deviceId: "device-b" });
  assert.equal(a.messages.at(-1).type, "peer-joined");
  hub.relay(a, { type: "offer", payload: { sdp: "offer-data" } });
  assert.equal(b.messages.at(-1).type, "offer");
  assert.equal(a.messages.some((message) => message.type === "offer"), false);
  assert.throws(() => hub.relay(a, { type: "business-record", payload: {} }), /Unsupported/);
  hub.leave(a);
  assert.equal(b.messages.at(-1).type, "peer-left");
  assert.equal(hub.roomCount, 1);
});
test("rooms expire, are limited to two peers, and reject duplicate identities", () => {
  let now = 1000;
  const hub = new EphemeralSignalingHub({ ttlMs: 10_000, now: () => now });
  const a = new FakeSocket(); const b = new FakeSocket(); const c = new FakeSocket();
  hub.join(a, { roomId, deviceId: "device-a" });
  assert.throws(() => hub.join(c, { roomId, deviceId: "device-a" }), /already joined/);
  hub.join(b, { roomId, deviceId: "device-b" });
  assert.throws(() => hub.join(c, { roomId, deviceId: "device-c" }), /full/);
  now = 12_000; hub.pruneExpired();
  assert.equal(hub.roomCount, 0);
  assert.equal(a.messages.at(-1).type, "expired");
});
test("invalid room identifiers and oversized signaling messages are rejected", () => {
  const hub = new EphemeralSignalingHub({ maxPayloadBytes: 10 });
  const a = new FakeSocket();
  assert.throws(() => hub.join(a, { roomId: "short", deviceId: "device-a" }));
  hub.join(a, { roomId, deviceId: "device-a" });
  assert.throws(() => hub.relay(a, { type: "offer", payload: { sdp: "x".repeat(100) } }), /too large/);
});
