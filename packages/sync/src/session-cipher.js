const VERSION = 1;
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const subtle = () => {
  if (!globalThis.crypto?.subtle) throw new Error("WebCrypto is required for secure peer sessions");
  return globalThis.crypto.subtle;
};

function bytes(value) {
  if (value instanceof Uint8Array) return value;
  if (typeof value === "string") return encoder.encode(value);
  throw new TypeError("Expected bytes or a string");
}

function toBase64(value) {
  let binary = "";
  for (const byte of value) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function fromBase64(value) {
  if (typeof value !== "string" || value.length > 12_000_000) throw new TypeError("Invalid encrypted payload");
  const binary = atob(value);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

function makeNonce(prefix, sequence) {
  const nonce = new Uint8Array(12);
  nonce.set(prefix, 0);
  const view = new DataView(nonce.buffer);
  view.setBigUint64(4, sequence, false);
  return nonce;
}

export class PeerSessionCipher {
  #sendKey;
  #receiveKey;
  #sendPrefix;
  #receivePrefix;
  #sendSequence = 0n;
  #receiveSequence = 0n;
  #sendQueue = Promise.resolve();
  #receiveQueue = Promise.resolve();

  constructor({ sendKey, receiveKey, sendPrefix, receivePrefix }) {
    this.#sendKey = sendKey;
    this.#receiveKey = receiveKey;
    this.#sendPrefix = sendPrefix;
    this.#receivePrefix = receivePrefix;
  }

  static async create({ pairingSecret, sessionId, role }) {
    const secret = bytes(pairingSecret);
    const salt = bytes(sessionId);
    if (secret.byteLength !== 32) throw new TypeError("Pairing secret must be 32 random bytes");
    if (salt.byteLength !== 16) throw new TypeError("Session ID must be 16 random bytes");
    if (role !== "initiator" && role !== "responder") throw new TypeError("Role must be initiator or responder");

    const material = await subtle().importKey("raw", secret, "HKDF", false, ["deriveBits"]);
    const bits = new Uint8Array(await subtle().deriveBits({
      name: "HKDF", hash: "SHA-256", salt, info: encoder.encode("AM-P2P-session-v1")
    }, material, 576));
    const keyA = await subtle().importKey("raw", bits.slice(0, 32), "AES-GCM", false, ["encrypt", "decrypt"]);
    const keyB = await subtle().importKey("raw", bits.slice(32, 64), "AES-GCM", false, ["encrypt", "decrypt"]);
    const prefixA = bits.slice(64, 68);
    const prefixB = bits.slice(68, 72);
    const initiator = role === "initiator";
    return new PeerSessionCipher({
      sendKey: initiator ? keyA : keyB,
      receiveKey: initiator ? keyB : keyA,
      sendPrefix: initiator ? prefixA : prefixB,
      receivePrefix: initiator ? prefixB : prefixA
    });
  }

  encrypt(plaintext) {
    const task = this.#sendQueue.then(() => this.#encryptNext(plaintext));
    this.#sendQueue = task.catch(() => {});
    return task;
  }

  async #encryptNext(plaintext) {
    if (this.#sendSequence > 0xffffffffffffffffn) throw new RangeError("Session send sequence exhausted");
    const sequence = this.#sendSequence;
    const ciphertext = await subtle().encrypt({
      name: "AES-GCM", iv: makeNonce(this.#sendPrefix, sequence),
      additionalData: encoder.encode("AM-P2P-envelope-v1")
    }, this.#sendKey, encoder.encode(plaintext));
    this.#sendSequence++;
    return JSON.stringify({ version: VERSION, sequence: sequence.toString(), ciphertext: toBase64(new Uint8Array(ciphertext)) });
  }

  decrypt(envelopeText) {
    const task = this.#receiveQueue.then(() => this.#decryptNext(envelopeText));
    this.#receiveQueue = task.catch(() => {});
    return task;
  }

  async #decryptNext(envelopeText) {
    let envelope;
    try { envelope = JSON.parse(envelopeText); } catch { throw new Error("Malformed secure envelope"); }
    if (!envelope || envelope.version !== VERSION || !/^(0|[1-9][0-9]*)$/.test(envelope.sequence)) {
      throw new Error("Unsupported or malformed secure envelope");
    }
    const sequence = BigInt(envelope.sequence);
    if (sequence !== this.#receiveSequence) throw new Error("Unexpected or replayed secure message sequence");
    const plaintext = await subtle().decrypt({
      name: "AES-GCM", iv: makeNonce(this.#receivePrefix, sequence),
      additionalData: encoder.encode("AM-P2P-envelope-v1")
    }, this.#receiveKey, fromBase64(envelope.ciphertext));
    this.#receiveSequence++;
    return decoder.decode(plaintext);
  }
}
