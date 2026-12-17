import test from "node:test";
import assert from "node:assert/strict";
import { PeerConnectionSession } from "../src/peer-connection-session.js";

class FakeSignal {
  listeners = new Map(); sent = []; joined = false;
  on(type, callback) {
    const set = this.listeners.get(type) ?? new Set(); set.add(callback); this.listeners.set(type, set);
    return () => set.delete(callback);
  }
  async connect() { this.joined = true; return { peerCount: 1 }; }
  send(type, payload) { if (!this.joined) throw new Error("not joined"); this.sent.push({ type, payload }); }
  emit(type, message) { for (const callback of this.listeners.get(type) ?? []) callback(message); }
  close() { this.joined = false; }
}
class FakeDataChannel {
  readyState = "connecting"; onopen = null; onclose = null; onerror = null;
  close() { this.readyState = "closed"; this.onclose?.(); }
  open() { this.readyState = "open"; this.onopen?.(); }
}
class FakeRTCPeerConnection {
  static last;
  connectionState = "new";
  localDescription = null;
  onicecandidate = null; onconnectionstatechange = null; ondatachannel = null;
  candidates = []; closed = false;
  constructor(config) { this.config = config; FakeRTCPeerConnection.last = this; }
  createDataChannel(label, options) { this.created = { label, options }; this.channel = new FakeDataChannel(); return this.channel; }
  async createOffer() { return { type: "offer", sdp: "offer-sdp" }; }
  async createAnswer() { return { type: "answer", sdp: "answer-sdp" }; }
  async setLocalDescription(value) { this.localDescription = value; }
  async setRemoteDescription(value) { this.remoteDescription = value; }
  async addIceCandidate(value) { this.candidates.push(value); }
  close() { this.closed = true; this.connectionState = "closed"; }
}
test("initiator creates an ordered data channel and sends an SDP offer", async () => {
  const signal = new FakeSignal(); const opened = [];
  const session = new PeerConnectionSession({
    signalingClient: signal, initiator: true, iceServers: [{ urls: "stun:example.test" }],
    RTCPeerConnectionImpl: FakeRTCPeerConnection, onDataChannel: (channel) => opened.push(channel)
  });
  await session.start();
  assert.equal(FakeRTCPeerConnection.last.created.label, "am-sync");
  assert.equal(signal.sent[0].type, "offer");
  FakeRTCPeerConnection.last.channel.open();
  assert.equal(opened.length, 1);
  session.close();
  assert.equal(FakeRTCPeerConnection.last.closed, true);
});
test("responder applies an offer, queues early ICE, and returns an answer", async () => {
  const signal = new FakeSignal();
  const session = new PeerConnectionSession({ signalingClient: signal, initiator: false, RTCPeerConnectionImpl: FakeRTCPeerConnection });
  await session.start();
  signal.emit("ice", { payload: { candidate: "early" } });
  signal.emit("offer", { payload: { type: "offer", sdp: "remote-offer" } });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(FakeRTCPeerConnection.last.remoteDescription.sdp, "remote-offer");
  assert.equal(FakeRTCPeerConnection.last.candidates.length, 1);
  assert.equal(signal.sent.at(-1).type, "answer");
  session.close();
});
test("session captures the remote peer ID from ephemeral signaling", async () => {
  const signal = new FakeSignal();
  const session = new PeerConnectionSession({ signalingClient: signal, initiator: true, RTCPeerConnectionImpl: FakeRTCPeerConnection });
  await session.start();
  signal.emit("peer-joined", { deviceId: "device-b" });
  assert.equal(session.remotePeerId, "device-b");
  session.close();
});
