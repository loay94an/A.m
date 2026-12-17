import { decryptJson, encryptJson } from "@am/security";
import { operationFingerprint, validateOperation } from "@am/domain";

const PREFIX = "journal:";
const encoder = new TextEncoder();

async function fingerprint(value) {
  const digest = new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", encoder.encode(value)));
  let binary = "";
  for (const byte of digest) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

/**
 * Append-only encrypted operation journal. The adapter must atomically insert
 * records by unique operation key and reject a key with a different fingerprint.
 */
export class EncryptedOperationJournal {
  constructor({ adapter, passphrase }) {
    if (!adapter || typeof adapter.appendBatchIfAbsent !== "function" ||
        typeof adapter.getEntriesByPrefix !== "function") {
      throw new TypeError("Journal adapter must support atomic append and prefix reads");
    }
    if (typeof passphrase !== "string" || passphrase.length < 12) throw new TypeError("A strong local passphrase is required");
    this.adapter = adapter;
    this.passphrase = passphrase;
  }

  async appendBatch(operations) {
    if (!Array.isArray(operations) || operations.length === 0) throw new TypeError("A non-empty operation batch is required");
    const staged = new Map();
    for (const operation of operations) {
      validateOperation(operation);
      const canonical = operationFingerprint(operation);
      const prior = staged.get(operation.opId);
      if (prior && prior.canonical !== canonical) throw new Error("Operation ID collision: " + operation.opId);
      staged.set(operation.opId, { operation, canonical });
    }
    const entries = [];
    for (const [opId, item] of staged) {
      entries.push({
        key: PREFIX + opId,
        fingerprint: await fingerprint(item.canonical),
        envelope: await encryptJson(item.operation, this.passphrase)
      });
    }
    const result = await this.adapter.appendBatchIfAbsent(entries);
    return { ...result, total: (await this.adapter.getEntriesByPrefix(PREFIX)).length };
  }

  async loadAll() {
    const entries = await this.adapter.getEntriesByPrefix(PREFIX);
    const operations = [];
    for (const entry of entries) {
      const opId = entry.key.slice(PREFIX.length);
      const operation = await decryptJson(entry.value.envelope, this.passphrase);
      validateOperation(operation);
      if (operation.opId !== opId) throw new Error("Journal key does not match encrypted operation ID");
      const actualFingerprint = await fingerprint(operationFingerprint(operation));
      if (actualFingerprint !== entry.value.fingerprint) throw new Error("Encrypted journal integrity metadata mismatch");
      operations.push(operation);
    }
    operations.sort((a, b) => a.deviceId.localeCompare(b.deviceId) || a.sequence - b.sequence || a.opId.localeCompare(b.opId));
    return operations;
  }

  async restore(replica) {
    if (!replica || typeof replica.applyBatch !== "function") throw new TypeError("A compatible replica is required");
    const operations = await this.loadAll();
    if (operations.length === 0) return { restored: 0, empty: true };
    const result = replica.applyBatch(operations);
    return { restored: result.inserted, empty: false, total: result.total };
  }

  async count() {
    return (await this.adapter.getEntriesByPrefix(PREFIX)).length;
  }
}
