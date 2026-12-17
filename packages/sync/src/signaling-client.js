const SIGNAL_TYPES = new Set(["offer", "answer", "ice", "bye"]);
export class SignalingClient {
  #socket = null;
  #listeners = new Map();
  #joined = false;
  #resolveJoin = null;
  #rejectJoin = null;
  constructor({ url, roomId, deviceId, WebSocketImpl = globalThis.WebSocket }) {
    if (typeof url !== "string" || !/^wss?:\/\//.test(url)) throw new TypeError("A WebSocket signaling URL is required");
    if (typeof roomId !== "string" || !/^[A-Za-z0-9_-]{20,40}$/.test(roomId)) throw new TypeError("Invalid pairing room ID");
    if (typeof deviceId !== "string" || !deviceId.trim()) throw new TypeError("deviceId is required");
    if (typeof WebSocketImpl !== "function") throw new Error("WebSocket is not available");
    this.url = url; this.roomId = roomId; this.deviceId = deviceId; this.WebSocketImpl = WebSocketImpl;
  }
  connect() {
    if (this.#socket) throw new Error("Signaling client already started");
    return new Promise((resolve, reject) => {
      this.#resolveJoin = resolve; this.#rejectJoin = reject;
      const socket = new this.WebSocketImpl(this.url);
      this.#socket = socket;
      socket.onopen = () => socket.send(JSON.stringify({ type: "join", roomId: this.roomId, deviceId: this.deviceId }));
      socket.onmessage = (event) => {
        let message;
        try { message = JSON.parse(typeof event.data === "string" ? event.data : String(event.data)); }
        catch { this.#emit("error", new Error("Invalid signaling response")); return; }
        if (message.type === "joined") {
          this.#joined = true; this.#resolveJoin?.(message); this.#resolveJoin = null; return;
        }
        if (message.type === "error") {
          const error = new Error(message.message || "Signaling server rejected the request");
          this.#rejectJoin?.(error); this.#rejectJoin = null; this.#emit("error", error); return;
        }
        this.#emit(message.type, message);
      };
      socket.onerror = () => {
        const error = new Error("Signaling connection failed");
        this.#rejectJoin?.(error); this.#rejectJoin = null; this.#emit("error", error);
      };
      socket.onclose = () => {
        this.#joined = false; this.#emit("close", {});
      };
    });
  }
  on(type, callback) {
    if (typeof callback !== "function") throw new TypeError("Listener must be a function");
    const listeners = this.#listeners.get(type) ?? new Set();
    listeners.add(callback); this.#listeners.set(type, listeners);
    return () => listeners.delete(callback);
  }
  #emit(type, value) {
    for (const listener of this.#listeners.get(type) ?? []) listener(value);
  }
  send(type, payload) {
    if (!SIGNAL_TYPES.has(type)) throw new TypeError("Unsupported signaling message");
    if (!this.#joined || !this.#socket || this.#socket.readyState !== 1) throw new Error("Signaling connection is not joined");
    this.#socket.send(JSON.stringify({ type, payload }));
  }
  close() {
    this.#joined = false;
    this.#socket?.close();
    this.#socket = null;
  }
}
