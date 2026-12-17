const ALLOWED_TYPES = new Set(["offer", "answer", "ice", "bye"]);
function send(socket, message) {
  if (socket.readyState === undefined || socket.readyState === 1) socket.send(JSON.stringify(message));
}
function validateRoomId(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{20,40}$/.test(value)) throw new TypeError("Invalid invitation room ID");
}
function validateDeviceId(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9._-]{1,64}$/.test(value)) throw new TypeError("Invalid device ID");
}
export class EphemeralSignalingHub {
  constructor({ ttlMs = 120_000, maxPayloadBytes = 65_536, now = () => Date.now() } = {}) {
    if (!Number.isSafeInteger(ttlMs) || ttlMs < 10_000 || ttlMs > 180_000) throw new RangeError("Invalid room lifetime");
    this.ttlMs = ttlMs; this.maxPayloadBytes = maxPayloadBytes; this.now = now; this.rooms = new Map(); this.membership = new WeakMap();
  }
  join(socket, { roomId, deviceId }) {
    validateRoomId(roomId); validateDeviceId(deviceId);
    this.pruneExpired();
    let room = this.rooms.get(roomId);
    if (!room) {
      room = { expiresAt: this.now() + this.ttlMs, peers: new Map() };
      this.rooms.set(roomId, room);
    }
    if (room.expiresAt <= this.now()) throw new Error("Pairing room expired");
    if (room.peers.size >= 2) throw new Error("Pairing room is full");
    if (room.peers.has(deviceId)) throw new Error("Device already joined this pairing room");
    if (this.membership.has(socket)) throw new Error("Socket already joined a pairing room");
    room.peers.set(deviceId, socket);
    this.membership.set(socket, { roomId, deviceId });
    send(socket, { type: "joined", roomId, deviceId, peerCount: room.peers.size, expiresAt: room.expiresAt });
    for (const [peerId, peerSocket] of room.peers) {
      if (peerId !== deviceId) send(peerSocket, { type: "peer-joined", deviceId });
    }
    return { peerCount: room.peers.size, expiresAt: room.expiresAt };
  }
  relay(socket, { type, payload }) {
    const member = this.membership.get(socket);
    if (!member) throw new Error("Join a pairing room before signaling");
    if (!ALLOWED_TYPES.has(type)) throw new TypeError("Unsupported signaling message");
    const encoded = JSON.stringify(payload);
    if (new TextEncoder().encode(encoded).byteLength > this.maxPayloadBytes) throw new RangeError("Signaling payload is too large");
    const room = this.rooms.get(member.roomId);
    if (!room || room.expiresAt <= this.now()) throw new Error("Pairing room expired");
    let delivered = 0;
    for (const [peerId, peerSocket] of room.peers) {
      if (peerId !== member.deviceId) {
        send(peerSocket, { type, roomId: member.roomId, fromDeviceId: member.deviceId, payload });
        delivered++;
      }
    }
    return { delivered };
  }
  leave(socket) {
    const member = this.membership.get(socket);
    if (!member) return false;
    this.membership.delete(socket);
    const room = this.rooms.get(member.roomId);
    if (!room) return false;
    room.peers.delete(member.deviceId);
    for (const peer of room.peers.values()) send(peer, { type: "peer-left", deviceId: member.deviceId });
    if (room.peers.size === 0) this.rooms.delete(member.roomId);
    return true;
  }
  pruneExpired() {
    const now = this.now();
    for (const [roomId, room] of this.rooms) {
      if (room.expiresAt <= now) {
        for (const socket of room.peers.values()) {
          this.membership.delete(socket);
          send(socket, { type: "expired", roomId });
        }
        this.rooms.delete(roomId);
      }
    }
  }
  get roomCount() { return this.rooms.size; }
}
