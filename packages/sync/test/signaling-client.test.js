import test from "node:test";
import assert from "node:assert/strict";
import { SignalingClient } from "../src/signaling-client.js";
class FakeWebSocket {
  static last;
  readyState = 0;
  sent = [];
  constructor(url) { this.url = url; FakeWebSocket.last = this; }
  send(value) { this.sent.push(JSON.parse(value)); }
  open() { this.readyState = 1; this.onopen?.(); }
  receive(message) { this.onmessage?.({ data: JSON.stringify(message) }); }
  close() { this.readyState = 3; this.onclose?.(); }
}
test("signaling client joins an ephemeral room and relays only signaling messages", async () => {
  const client = new SignalingClient({
    url: "wss://signal.example.test", roomId: "abcdefghijklmnopqrstuvwx",
    deviceId: "device-a", WebSocketImpl: FakeWebSocket
  });
  const joined = client.connect();
  const socket = FakeWebSocket.last;
  socket.open();
  assert.deepEqual(socket.sent[0], { type: "join", roomId: "abcdefghijklmnopqrstuvwx", deviceId: "device-a" });
  socket.receive({ type: "joined", peerCount: 1 });
  await joined;
  client.send("offer", { sdp: "test" });
  assert.equal(socket.sent[1].type, "offer");
  assert.throws(() => client.send("business-data", {}), /Unsupported/);
  client.close();
});
