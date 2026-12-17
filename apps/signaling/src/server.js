import { WebSocketServer } from "ws";
import { EphemeralSignalingHub } from "./hub.js";

const port = Number(process.env.PORT ?? 8787);
const maxMessages = 30;
const rateWindowMs = 10_000;
const hub = new EphemeralSignalingHub();
const wss = new WebSocketServer({ port, maxPayload: 65_536, perMessageDeflate: false });
const rates = new WeakMap();

wss.on("connection", (socket) => {
  rates.set(socket, { start: Date.now(), count: 0 });
  socket.on("message", (buffer) => {
    const rate = rates.get(socket);
    const now = Date.now();
    if (now - rate.start > rateWindowMs) { rate.start = now; rate.count = 0; }
    if (++rate.count > maxMessages) {
      socket.send(JSON.stringify({ type: "error", message: "Rate limit exceeded" }));
      socket.close(1008, "Rate limit exceeded");
      return;
    }
    try {
      const message = JSON.parse(buffer.toString("utf8"));
      if (message.type === "join") hub.join(socket, message);
      else hub.relay(socket, message);
    } catch (error) {
      socket.send(JSON.stringify({ type: "error", message: error instanceof Error ? error.message : "Invalid signaling message" }));
    }
  });
  socket.on("close", () => hub.leave(socket));
  socket.on("error", () => hub.leave(socket));
});

const cleanup = setInterval(() => hub.pruneExpired(), 5_000);
cleanup.unref();
console.log("AM ephemeral signaling listening on port " + port);
