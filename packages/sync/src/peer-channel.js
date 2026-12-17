const PROTOCOL = "am-peer-v1";
const MAX_BATCH_BYTES = 8 *  1024 * 1024;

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

  close(reason = new Error("Peer channel closed")) {
    if (this.#closed) return;
    this.#closed = true;
    this.#readyReject?.(reason);
    for (const pending of this.#pendingAcks.values()) pending.reject(reason);
    this.#pendingAcks.clear();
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
