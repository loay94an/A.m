const PROTOCOL = "am-peer-v1";
const MAX_BATCH_BYTES = 8 * 1024 * 1024;
const MAX_CONTROL_BYTES = 1024 * 1024;
const CONTROL_TYPES = new Set(["domain-key-rotation", "domain-key-provision"]);

function listen(target, type, handler) {
  if (typeof target.addEventListener === "function") target.addEventListener(type, handler);
  else target.on(type, handler);
}

function makeId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return "batch-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2);
}

export class PeerChannel {
  #channel;
  #replica;
  #deviceId;
  #cipher;
  #receiveQueue = Promise.resolve();
  #maxFrameChars;
  #pendingAcks = new Map();
  #pendingControls = new Map();
  #controlListeners = new Map();
  #incoming = new Map();
  #closed = false;
  #ready = false;
  #readyResolve;
  #readyReject;
  #readyPromise;

  constructor({ channel, replica, deviceId, cipher, maxFrameChars = 12_000 }) {
    if (!channel || typeof channel.send !== "function") throw new TypeError("A data channel is required");
    if (!replica || typeof replica.applyBatch !== "function") throw new TypeError("A replica is required");
    if (typeof deviceId !== "string" || !deviceId.trim()) throw new TypeError("deviceId is required");
    if (!cipher || typeof cipher.encrypt !== "function" || typeof cipher.decrypt !== "function") throw new TypeError("An authenticated session cipher is required");
    if (!Number.isSafeInteger(maxFrameChars) || maxFrameChars < 256) throw new TypeError("maxFrameChars must be at least 256");
    this.#channel = channel;
    this.#replica = replica;
    this.#deviceId = deviceId;
    this.#cipher = cipher;
    this.#maxFrameChars = maxFrameChars;
    this.#readyPromise = new Promise((resolve, reject) => { this.#readyResolve = resolve; this.#readyReject = reject; });
    this.#readyPromise.catch(() => {});
    listen(channel, "message", (event) => {
      const raw = typeof event.data === "string" ? event.data : String(event.data);
      this.#receiveQueue = this.#receiveQueue.then(() => this.#onMessage(raw)).catch((error) => this.close(error));
    });
    listen(channel, "close", () => this.close(new Error("Peer channel closed")));
    listen(channel, "error", () => this.close(new Error("Peer channel error")));
  }

  async announce() {
    if (this.#ready) return;
    await this.#send({ protocol: PROTOCOL, type: "hello", deviceId: this.#deviceId });
    await this.#readyPromise;
  }

  async sendBatch(operations) {
    if (!Array.isArray(operations) || operations.length === 0) throw new TypeError("A non-empty operations batch is required");
    const json = JSON.stringify(operations);
    if (new TextEncoder().encode(json).byteLength > MAX_BATCH_BYTES) throw new RangeError("Batch exceeds the 8 MiB transport limit");
    if (!this.#ready) throw new Error("Peer channel handshake is not complete");
    if (!this.#ready) throw new Error("Peer channel handshake is not complete");
    const batchId = makeId();
    const chunkCount = Math.ceil(json.length / this.#maxFrameChars);
    const ack = new Promise((resolve, reject) => this.#pendingAcks.set(batchId, { resolve, reject }));
    try {
      for (let index = 0; index < chunkCount; index++) {
        await this.#send({
          protocol: PROTOCOL, type: "batch-part", batchId, index, chunkCount,
          data: json.slice(index * this.#maxFrameChars, (index + 1) * this.#maxFrameChars)
        });
      }
      const result = await ack;
      if (result && typeof result.error === "string") throw new Error(result.error);
      return result;
    } finally {
      this.#pendingAcks.delete(batchId);
    }
  }

  onControl(type, callback) {
    if (!CONTROL_TYPES.has(type)) throw new TypeError("Unsupported control message type");
    if (typeof callback !== "function") throw new TypeError("Control handler must be a function");
    const listeners = this.#controlListeners.get(type) ?? new Set(); listeners.add(callback); this.#controlListeners.set(type, listeners);
    return () => listeners.delete(callback);
  }
  async sendControl(type, payload) {
    if (!CONTROL_TYPES.has(type)) throw new TypeError("Unsupported control message type");
    if (!this.#ready) throw new Error("Peer channel handshake is not complete");
    const encoded = JSON.stringify(payload);
    if (new TextEncoder().encode(encoded).byteLength > MAX_CONTROL_BYTES) throw new RangeError("Control payload exceeds the 1 MiB limit");
    const controlId = makeId();
    const ack = new Promise((resolve, reject) => this.#pendingControls.set(controlId, { resolve, reject }));
    try { await this.#send({ protocol: PROTOCOL, type: "control", controlId, controlType: type, payload }); return await ack; }
    finally { this.#pendingControls.delete(controlId); }
  }
  close(reason = new Error("Peer channel closed")) {
    if (this.#closed) return;
    this.#closed = true;
    this.#readyReject?.(reason);
    for (const pending of this.#pendingAcks.values()) pending.reject(reason);
    for (const pending of this.#pendingControls.values()) pending.reject(reason);
    this.#pendingAcks.clear();
    this.#pendingControls.clear();
    this.#incoming.clear();
  }

  async #send(message) {
    if (this.#closed) throw new Error("Peer channel is closed");
    if (this.#channel.readyState && this.#channel.readyState !== "open") throw new Error("Peer data channel is not open");
    const serialized = await this.#cipher.encrypt(JSON.stringify(message));
    if (this.#channel.bufferedAmount > 256 * 1024) {
      await new Promise((resolve, reject) => {
        const onLow = () => { cleanup(); resolve(); };
        const onClose = () => { cleanup(); reject(new Error("Peer channel closed while waiting for buffer")); };
        const cleanup = () => {
          this.#channel.removeEventListener?.("bufferedamountlow", onLow);
          this.#channel.removeEventListener?.("close", onClose);
        };
        this.#channel.bufferedAmountLowThreshold = 64 * 1024;
        this.#channel.addEventListener?.("bufferedamountlow", onLow, { once: true });
        this.#channel.addEventListener?.("close", onClose, { once: true });
        if (this.#channel.bufferedAmount <= 64 * 1024) onLow();
      });
    }
    this.#channel.send(serialized);
  }

  async #onMessage(raw) {
    const plaintext = await this.#cipher.decrypt(raw);
    let message;
    try { message = JSON.parse(plaintext); } catch { throw new Error("Invalid decrypted protocol message"); }
    if (!message || message.protocol !== PROTOCOL || typeof message.type !== "string") return;
    if (message.type === "hello") {
      if (typeof message.deviceId !== "string" || !message.deviceId) return;
      void this.#send({ protocol: PROTOCOL, type: "hello-ack", deviceId: this.#deviceId }).catch((error) => this.close(error));
      return;
    }
    if (message.type === "hello-ack") {
      if (message.deviceId === this.#deviceId) return;
      this.#ready = true; this.#readyResolve?.(); return;
    }
    if (message.type === "control-ack" && typeof message.controlId === "string") {
      const pending = this.#pendingControls.get(message.controlId);
      if (pending) { if (typeof message.error === "string") pending.reject(new Error(message.error)); else pending.resolve(message.result); }
      return;
    }
    if (message.type === "control" && typeof message.controlId === "string" && CONTROL_TYPES.has(message.controlType)) {
      try {
        const handlers = [...(this.#controlListeners.get(message.controlType) ?? [])];
        if (!handlers.length) throw new Error("No handler registered for control message");
        let result; for (const handler of handlers) result = await handler(message.payload);
        await this.#send({ protocol: PROTOCOL, type: "control-ack", controlId: message.controlId, result });
      } catch (error) {
        await this.#send({ protocol: PROTOCOL, type: "control-ack", controlId: message.controlId, error: error instanceof Error ? error.message : "Control message rejected" });
      }
      return;
    }
    if (message.type === "ack" && typeof message.batchId === "string") {
      this.#pendingAcks.get(message.batchId)?.resolve(message.result);
      return;
    }
    if (message.type !== "batch-part" || typeof message.batchId !== "string" ||
        !Number.isSafeInteger(message.index) || !Number.isSafeInteger(message.chunkCount) ||
        message.chunkCount < 1 || message.chunkCount > 10_000 ||
        message.index < 0 || message.index >= message.chunkCount ||
        typeof message.data !== "string") return;

    let transfer = this.#incoming.get(message.batchId);
    if (!transfer) {
      transfer = { chunkCount: message.chunkCount, parts: new Array(message.chunkCount), received: 0, chars: 0 };
      this.#incoming.set(message.batchId, transfer);
    }
    if (transfer.chunkCount !== message.chunkCount) {
      this.#incoming.delete(message.batchId);
      return;
    }
    if (transfer.parts[message.index] === undefined) {
      transfer.parts[message.index] = message.data;
      transfer.received++;
      transfer.chars += message.data.length;
    }
    if (transfer.chars > MAX_BATCH_BYTES) {
      this.#incoming.delete(message.batchId);
      return;
    }
    if (transfer.received !== transfer.chunkCount) return;

    this.#incoming.delete(message.batchId);
    try {
      const operations = JSON.parse(transfer.parts.join(""));
      const result = await this.#replica.applyBatch(operations);
      void this.#send({ protocol: PROTOCOL, type: "ack", batchId: message.batchId, result }).catch(() => {});
    } catch (error) {
      void this.#send({
        protocol: PROTOCOL, type: "ack", batchId: message.batchId,
        result: { error: error instanceof Error ? error.message : "Batch rejected" }
      }).catch(() => {});
    }
  }
}

export const PEER_PROTOCOL_VERSION = PROTOCOL;
