export class PeerConnectionSession {
  #signal;
  #peer;
  #initiator;
  #onDataChannel;
  #listeners = new Map();
  #unsubscribers = [];
  #pendingCandidates = [];
  #remoteDescriptionReady = false;
  #closed = false;
  #started = false;
  #dataChannel = null;
  #remotePeerId = null;

  constructor({ signalingClient, initiator, iceServers = [], onDataChannel, onState, RTCPeerConnectionImpl = globalThis.RTCPeerConnection }) {
    if (!signalingClient || typeof signalingClient.connect !== "function" || typeof signalingClient.send !== "function" || typeof signalingClient.on !== "function") {
      throw new TypeError("A compatible signaling client is required");
    }
    if (typeof initiator !== "boolean") throw new TypeError("initiator must be a boolean");
    if (typeof RTCPeerConnectionImpl !== "function") throw new Error("RTCPeerConnection is not available");
    if (!Array.isArray(iceServers)) throw new TypeError("iceServers must be an array");
    this.#signal = signalingClient;
    this.#initiator = initiator;
    this.#onDataChannel = onDataChannel;
    this.onState = onState;
    this.RTCPeerConnectionImpl = RTCPeerConnectionImpl;
    this.iceServers = iceServers;
  }

  get dataChannel() { return this.#dataChannel; }
  get remotePeerId() { return this.#remotePeerId; }

  on(type, callback) {
    if (typeof callback !== "function") throw new TypeError("Listener must be a function");
    const set = this.#listeners.get(type) ?? new Set();
    set.add(callback); this.#listeners.set(type, set);
    return () => set.delete(callback);
  }

  #emit(type, value) {
    for (const callback of this.#listeners.get(type) ?? []) callback(value);
  }

  async start() {
    if (this.#started) throw new Error("Peer connection session already started");
    this.#started = true;
    this.#unsubscribers.push(
      this.#signal.on("peer-joined", (message) => {
        this.#remotePeerId = message.deviceId;
        this.#emit("peer-joined", message);
      }),
      this.#signal.on("offer", (message) => this.#handleOffer(message.payload).catch((error) => this.#fail(error))),
      this.#signal.on("answer", (message) => this.#handleAnswer(message.payload).catch((error) => this.#fail(error))),
      this.#signal.on("ice", (message) => this.#handleIce(message.payload).catch((error) => this.#fail(error))),
      this.#signal.on("bye", () => this.close("Peer ended the session")),
      this.#signal.on("peer-left", () => this.close("Peer disconnected")),
      this.#signal.on("expired", () => this.close("Pairing room expired")),
      this.#signal.on("error", (error) => this.#fail(error))
    );
    this.#peer = new this.RTCPeerConnectionImpl({ iceServers: this.iceServers });
    this.#peer.onicecandidate = (event) => {
      if (event.candidate && !this.#closed) {
        try { this.#signal.send("ice", event.candidate.toJSON?.() ?? event.candidate); }
        catch (error) { this.#fail(error); }
      }
    };
    this.#peer.onconnectionstatechange = () => {
      const state = this.#peer.connectionState;
      this.onState?.(state);
      this.#emit("state", state);
      if (state === "failed" || state === "closed") this.#fail(new Error("WebRTC connection " + state));
    };
    this.#peer.ondatachannel = (event) => this.#attachDataChannel(event.channel);
    await this.#signal.connect();
    if (this.#initiator) {
      this.#attachDataChannel(this.#peer.createDataChannel("am-sync", { ordered: true }));
      const offer = await this.#peer.createOffer();
      await this.#peer.setLocalDescription(offer);
      this.#signal.send("offer", this.#peer.localDescription);
    }
    return this;
  }

  async #handleOffer(offer) {
    if (this.#initiator) throw new Error("Initiator received an unexpected offer");
    if (!offer || offer.type !== "offer") throw new TypeError("Invalid WebRTC offer");
    await this.#peer.setRemoteDescription(offer);
    this.#remoteDescriptionReady = true;
    await this.#flushCandidates();
    const answer = await this.#peer.createAnswer();
    await this.#peer.setLocalDescription(answer);
    this.#signal.send("answer", this.#peer.localDescription);
  }

  async #handleAnswer(answer) {
    if (!this.#initiator || !answer || answer.type !== "answer") throw new TypeError("Unexpected or invalid WebRTC answer");
    await this.#peer.setRemoteDescription(answer);
    this.#remoteDescriptionReady = true;
    await this.#flushCandidates();
  }

  async #handleIce(candidate) {
    if (!candidate) return;
    if (!this.#remoteDescriptionReady) this.#pendingCandidates.push(candidate);
    else await this.#peer.addIceCandidate(candidate);
  }

  async #flushCandidates() {
    const pending = this.#pendingCandidates.splice(0);
    for (const candidate of pending) await this.#peer.addIceCandidate(candidate);
  }

  #attachDataChannel(channel) {
    if (this.#dataChannel) {
      channel.close();
      return;
    }
    this.#dataChannel = channel;
    channel.onopen = () => {
      this.#emit("data-open", channel);
      this.#onDataChannel?.(channel);
    };
    channel.onclose = () => this.#emit("data-close", channel);
    channel.onerror = (error) => this.#fail(error instanceof Error ? error : new Error("Data channel error"));
  }

  #fail(error) {
    if (this.#closed) return;
    this.#emit("error", error instanceof Error ? error : new Error(String(error)));
    this.close(error instanceof Error ? error.message : String(error));
  }

  close(reason = "Session closed") {
    if (this.#closed) return;
    this.#closed = true;
    try { this.#signal.send("bye", { reason }); } catch {}
    for (const unsubscribe of this.#unsubscribers) unsubscribe?.();
    this.#unsubscribers = [];
    this.#dataChannel?.close();
    this.#peer?.close();
    this.#signal.close?.();
    this.#emit("close", reason);
  }
}
