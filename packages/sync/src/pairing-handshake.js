const PROTOCOL = "am-pair-handshake-v1";
import { stableStringify } from "@am/domain";
const encoder = new TextEncoder();
const VALID_ROLES = new Set(["owner", "manager", "accountant", "cashier", "inventory", "staff"]);
function listen(target, type, handler) {
  if (typeof target.addEventListener === "function") {
    target.addEventListener(type, handler);
    return () => target.removeEventListener?.(type, handler);
  }
  if (typeof target.on === "function") {
    target.on(type, handler);
    return () => target.off?.(type, handler) ?? target.removeListener?.(type, handler);
  }
  throw new TypeError("Data channel must support event listeners");
}
function randomNonce() {
  if (!globalThis.crypto?.getRandomValues) throw new Error("Secure randomness is required");
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
async function shortAuthenticationCode(inviteId, a, b) {
  const ordered = a.deviceId.localeCompare(b.deviceId) <= 0 ? [a, b] : [b, a];
  const transcript = stableStringify({ inviteId, peers: ordered.map((peer) => ({ deviceId: peer.deviceId, nonce: peer.nonce, publicKeyJwk: peer.publicKeyJwk, assignedPeerRole: peer.assignedPeerRole })) });
  const digest = new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", encoder.encode(transcript)));
  const value = new DataView(digest.buffer).getUint32(0, false) % 1_000_000;
  return String(value).padStart(6, "0");
}
/** Both devices must compare the same six-digit code in person and approve it. */
export class PairingHandshake {
  #channel; #cipher; #deviceId; #expectedPeerDeviceId; #inviteId; #verifyPeer;
  #nonce = randomNonce(); #peerNonce = null; #peerDeviceId = null; #peerPublicKeyJwk = null; #code = null; #identityPublicKeyJwk; #assignedPeerRole; #peerAssignedRole = null;
  #localAccepted = false; #remoteAccepted = false; #verifyStarted = false;
  #started = false; #settled = false; #queue = Promise.resolve(); #timeoutMs = 30_000;
  #timer = null; #resolve; #reject; #promise; #cleanup = [];
  constructor({ channel, cipher, deviceId, expectedPeerDeviceId, inviteId, identityPublicKeyJwk, assignedPeerRole, verifyPeer, timeoutMs = 30_000 }) {
    if (!channel || typeof channel.send !== "function") throw new TypeError("A data channel is required");
    if (!cipher || typeof cipher.encrypt !== "function" || typeof cipher.decrypt !== "function") throw new TypeError("A secure session cipher is required");
    for (const [name, value] of Object.entries({ deviceId, expectedPeerDeviceId, inviteId })) {
      if (typeof value !== "string" || !value.trim()) throw new TypeError(name + " is required");
    }
    if (deviceId === expectedPeerDeviceId) throw new TypeError("A device cannot pair with itself");
    if (!identityPublicKeyJwk || identityPublicKeyJwk.kty !== "EC" || identityPublicKeyJwk.crv !== "P-256" || typeof identityPublicKeyJwk.x !== "string" || typeof identityPublicKeyJwk.y !== "string") throw new TypeError("A P-256 device identity public key is required");
    if (!VALID_ROLES.has(assignedPeerRole)) throw new TypeError("A valid peer role assignment is required");
    if (typeof verifyPeer !== "function") throw new TypeError("A user confirmation callback is required");
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1_000 || timeoutMs > 120_000) throw new RangeError("timeoutMs must be 1-120 seconds");
    this.#channel = channel; this.#cipher = cipher; this.#deviceId = deviceId;
    this.#expectedPeerDeviceId = expectedPeerDeviceId; this.#inviteId = inviteId;
    this.#verifyPeer = verifyPeer; this.#timeoutMs = timeoutMs; this.#identityPublicKeyJwk = Object.freeze({ ...identityPublicKeyJwk }); this.#assignedPeerRole = assignedPeerRole;
    this.#cleanup.push(listen(channel, "message", (event) => {
      const raw = typeof event.data === "string" ? event.data : String(event.data);
      this.#queue = this.#queue.then(() => this.#onMessage(raw)).catch((error) => this.#fail(error));
    }));
    this.#cleanup.push(listen(channel, "close", () => this.#fail(new Error("Pairing channel closed"))));
    this.#cleanup.push(listen(channel, "error", () => this.#fail(new Error("Pairing channel error"))));
  }
  start() {
    if (this.#started) throw new Error("Pairing handshake has already started");
    this.#started = true;
    this.#promise = new Promise((resolve, reject) => { this.#resolve = resolve; this.#reject = reject; });
    this.#timer = setTimeout(() => this.#fail(new Error("Pairing confirmation timed out")), this.#timeoutMs);
    this.#send({ type: "hello", deviceId: this.#deviceId, inviteId: this.#inviteId, nonce: this.#nonce, publicKeyJwk: this.#identityPublicKeyJwk, assignedPeerRole: this.#assignedPeerRole }).catch((error) => this.#fail(error));
    return this.#promise;
  }
  get shortCode() { return this.#code; }
  async #send(message) {
    if (this.#settled) throw new Error("Pairing handshake is closed");
    if (this.#channel.readyState && this.#channel.readyState !== "open") throw new Error("Pairing channel is not open");
    const envelope = await this.#cipher.encrypt(JSON.stringify({ protocol: PROTOCOL, inviteId: this.#inviteId, ...message }));
    this.#channel.send(envelope);
  }
  async #onMessage(raw) {
    if (!this.#started || this.#settled) return;
    let message;
    try { message = JSON.parse(await this.#cipher.decrypt(raw)); }
    catch { throw new Error("Invalid authenticated pairing message"); }
    if (!message || message.protocol !== PROTOCOL) return;
    if (message.inviteId !== this.#inviteId) throw new Error("Pairing invitation mismatch");
    if (message.type === "hello") {
      if (message.deviceId !== this.#expectedPeerDeviceId || typeof message.nonce !== "string" ||
          !/^[A-Za-z0-9_-]{20,24}$/.test(message.nonce) || !message.publicKeyJwk ||
          message.publicKeyJwk.kty !== "EC" || message.publicKeyJwk.crv !== "P-256" ||
          typeof message.publicKeyJwk.x !== "string" || typeof message.publicKeyJwk.y !== "string" || !VALID_ROLES.has(message.assignedPeerRole)) throw new Error("Unexpected peer identity or invalid pairing challenge");
      if (this.#peerDeviceId && (this.#peerDeviceId !== message.deviceId || this.#peerNonce !== message.nonce)) throw new Error("Conflicting peer pairing challenge");
      this.#peerDeviceId = message.deviceId; this.#peerNonce = message.nonce; this.#peerPublicKeyJwk = Object.freeze({ ...message.publicKeyJwk }); this.#peerAssignedRole = message.assignedPeerRole;
      await this.#maybeVerify(); return;
    }
    if (message.type === "accept" || message.type === "reject") {
      if (!this.#peerNonce || message.deviceId !== this.#expectedPeerDeviceId ||
          message.nonce !== this.#peerNonce || message.peerNonce !== this.#nonce || message.code !== this.#code) {
        throw new Error("Pairing confirmation transcript mismatch");
      }
      if (message.type === "reject") throw new Error("The other device rejected pairing");
      this.#remoteAccepted = true; this.#completeIfReady(); return;
    }
    throw new Error("Unsupported pairing handshake message");
  }
  async #maybeVerify() {
    if (this.#verifyStarted || !this.#peerNonce) return;
    this.#verifyStarted = true;
    this.#code = await shortAuthenticationCode(this.#inviteId,
      { deviceId: this.#deviceId, nonce: this.#nonce, publicKeyJwk: this.#identityPublicKeyJwk, assignedPeerRole: this.#assignedPeerRole },
      { deviceId: this.#peerDeviceId, nonce: this.#peerNonce, publicKeyJwk: this.#peerPublicKeyJwk, assignedPeerRole: this.#peerAssignedRole });
    let accepted = false;
    try {
      accepted = await this.#verifyPeer({
        peerDeviceId: this.#peerDeviceId,
        shortAuthenticationCode: this.#code,
        publicKeyJwk: this.#peerPublicKeyJwk,
        peerAssignedRole: this.#peerAssignedRole,
        instruction: "Compare this six-digit code on both physical devices before approving."
      }) === true;
    } catch { accepted = false; }
    if (!accepted) {
      await this.#send({ type: "reject", deviceId: this.#deviceId, nonce: this.#nonce, peerNonce: this.#peerNonce, code: this.#code });
      throw new Error("Local user rejected pairing confirmation");
    }
    this.#localAccepted = true;
    await this.#send({ type: "accept", deviceId: this.#deviceId, nonce: this.#nonce, peerNonce: this.#peerNonce, code: this.#code });
    this.#completeIfReady();
  }
  #completeIfReady() {
    if (this.#settled || !this.#localAccepted || !this.#remoteAccepted) return;
    this.#settled = true; clearTimeout(this.#timer); this.#cleanupListeners();
    this.#resolve(Object.freeze({ localDeviceId: this.#deviceId, peerDeviceId: this.#peerDeviceId,
      inviteId: this.#inviteId, shortAuthenticationCode: this.#code, peerPublicKeyJwk: this.#peerPublicKeyJwk, peerAssignedRole: this.#peerAssignedRole, mutuallyConfirmed: true }));
  }
  #fail(error) {
    if (this.#settled) return;
    this.#settled = true; clearTimeout(this.#timer); this.#cleanupListeners();
    this.#reject?.(error instanceof Error ? error : new Error(String(error)));
  }
  #cleanupListeners() { for (const cleanup of this.#cleanup.splice(0)) cleanup?.(); }
  close() { this.#fail(new Error("Pairing handshake cancelled")); }
}
