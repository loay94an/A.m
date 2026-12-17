import { Replica } from "./replica.js";

/**
 * Serializes writes, validates against a shadow replica, persists encrypted
 * operations first, and only then updates the live replica. Peer ACKs therefore
 * follow durable journal commit when used as PeerChannel's replica.
 */
export class PersistentReplica {
  #replica;
  #journal;
  #queue = Promise.resolve();
  #verifyOperation;
  #processOperation;

  constructor({ replica = new Replica(), journal, verifyOperation, processOperation }) {
    if (!replica || typeof replica.applyBatch !== "function" || typeof replica.exportOperations !== "function") {
      throw new TypeError("A compatible in-memory replica is required");
    }
    if (!journal || typeof journal.appendBatch !== "function" || typeof journal.loadAll !== "function") {
      throw new TypeError("An encrypted operation journal is required");
    }
    this.#replica = replica;
    this.#journal = journal;
    this.#verifyOperation = verifyOperation;
    this.#processOperation = processOperation;
  }

  get size() { return this.#replica.size; }

  applyBatch(operations) {
    const task = this.#queue.then(async () => {
      const candidate = new Replica();
      candidate.applyBatch(this.#replica.exportOperations());
      candidate.applyBatch(operations);
      for (const operation of operations) {
        if (operation.kind === "device.revocation") {
          if (typeof this.#verifyOperation !== "function" || await this.#verifyOperation(operation) !== true) throw new Error("Unverified device revocation operation");
          if (typeof this.#processOperation !== "function") throw new Error("Device revocation processor is required");
        }
      }
      await this.#journal.appendBatch(operations);
      for (const operation of operations) if (operation.kind === "device.revocation") await this.#processOperation(operation);
      return this.#replica.applyBatch(operations);
    });
    this.#queue = task.catch(() => {});
    return task;
  }

  async restore() {
    const operations = await this.#journal.loadAll();
    const candidate = new Replica();
    candidate.applyBatch(operations);
    for (const operation of operations) {
      if (operation.kind === "device.revocation") {
        if (typeof this.#verifyOperation !== "function" || await this.#verifyOperation(operation) !== true || typeof this.#processOperation !== "function") throw new Error("Unverified or unprocessed device revocation in journal");
        await this.#processOperation(operation);
      }
    }
    return this.#replica.applyBatch(operations);
  }

  exportOperations() { return this.#replica.exportOperations(); }
  inventoryBalance(productId) { return this.#replica.inventoryBalance(productId); }
  accountBalance(accountId, currency) { return this.#replica.accountBalance(accountId, currency); }
}
