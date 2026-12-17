function validateId(value, name) {
  if (typeof value !== "string" || !value.trim()) throw new TypeError(name + " is required");
}
function validateTime(value) {
  if (!Number.isSafeInteger(value) || value < 0) throw new TypeError("timestamp must be a non-negative integer");
}

/** Tracks peer acknowledgements and replica freshness; it never deletes operations. */
export class ReplicationTracker {
  #peers = new Map();
  #operationIds = new Set();
  #backupCheckpoints = new Map();

  registerOperation(opId) {
    validateId(opId, "opId");
    this.#operationIds.add(opId);
  }

  registerPeer(peerId, { now = Date.now() } = {}) {
    validateId(peerId, "peerId"); validateTime(now);
    const prior = this.#peers.get(peerId);
    this.#peers.set(peerId, {
      revoked: false,
      lastSeenAt: Math.max(prior?.lastSeenAt ?? 0, now),
      acknowledgements: prior?.acknowledgements ?? new Set()
    });
  }

  acknowledge(peerId, operationIds, { now = Date.now() } = {}) {
    validateId(peerId, "peerId"); validateTime(now);
    if (!Array.isArray(operationIds)) throw new TypeError("operationIds must be an array");
    const peer = this.#peers.get(peerId);
    if (!peer || peer.revoked) throw new Error("Peer is not trusted or has been revoked");
    for (const opId of operationIds) {
      validateId(opId, "opId");
      if (!this.#operationIds.has(opId)) throw new Error("Cannot acknowledge an unknown operation: " + opId);
    }
    for (const opId of operationIds) peer.acknowledgements.add(opId);
    peer.lastSeenAt = Math.max(peer.lastSeenAt, now);
    return { acknowledged: operationIds.length, lastSeenAt: peer.lastSeenAt };
  }

  revokePeer(peerId, { now = Date.now() } = {}) {
    validateId(peerId, "peerId"); validateTime(now);
    const peer = this.#peers.get(peerId);
    if (!peer || peer.revoked) return false;
    peer.revoked = true;
    peer.revokedAt = now;
    return true;
  }

  markBackupCheckpoint(checkpointId, operationIds, { verifiedAt = Date.now() } = {}) {
    validateId(checkpointId, "checkpointId"); validateTime(verifiedAt);
    if (!Array.isArray(operationIds) || operationIds.length === 0) throw new TypeError("A non-empty verified backup checkpoint is required");
    const covered = new Set();
    for (const opId of operationIds) {
      validateId(opId, "opId");
      if (!this.#operationIds.has(opId)) throw new Error("Checkpoint references an unknown operation");
      covered.add(opId);
    }
    this.#backupCheckpoints.set(checkpointId, { verifiedAt, covered });
  }

  copiesOf(opId) {
    validateId(opId, "opId");
    if (!this.#operationIds.has(opId)) throw new Error("Unknown operation");
    let copies = 1;
    for (const peer of this.#peers.values()) if (!peer.revoked && peer.acknowledgements.has(opId)) copies++;
    return copies;
  }

  canCompact(opId, { minimumCopies = 2 } = {}) {
    validateId(opId, "opId");
    if (!Number.isSafeInteger(minimumCopies) || minimumCopies < 2) throw new RangeError("minimumCopies must be at least two");
    const backedUp = [...this.#backupCheckpoints.values()].some((checkpoint) => checkpoint.covered.has(opId));
    return backedUp && this.copiesOf(opId) >= minimumCopies;
  }

  health({ now = Date.now(), staleAfterMs = 24 * 60 * 60 * 1000 } = {}) {
    validateTime(now);
    if (!Number.isSafeInteger(staleAfterMs) || staleAfterMs < 1) throw new RangeError("staleAfterMs must be positive");
    const activePeers = [...this.#peers.entries()].filter(([, peer]) => !peer.revoked);
    const pendingByPeer = {};
    for (const [peerId, peer] of activePeers) {
      pendingByPeer[peerId] = [...this.#operationIds].filter((opId) => !peer.acknowledgements.has(opId)).length;
    }
    const singleCopy = [...this.#operationIds].filter((opId) => this.copiesOf(opId) === 1);
    const stalePeers = activePeers.filter(([, peer]) => now - peer.lastSeenAt > staleAfterMs).map(([peerId]) => peerId);
    return Object.freeze({
      operationCount: this.#operationIds.size,
      activePeerCount: activePeers.length,
      revokedPeerCount: [...this.#peers.values()].filter((peer) => peer.revoked).length,
      operationsWithOnlyLocalCopy: singleCopy.length,
      singleCopyOperationIds: singleCopy,
      stalePeerIds: stalePeers,
      pendingByPeer,
      warnings: [
        ...(singleCopy.length ? ["Some operations exist only on this device"] : []),
        ...(stalePeers.length ? ["Some trusted devices have not synchronized recently"] : []),
        ...(!activePeers.length ? ["No active peer replica is enrolled"] : [])
      ]
    });
  }
}
