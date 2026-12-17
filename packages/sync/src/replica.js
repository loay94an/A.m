import { operationFingerprint, validateOperation } from "@am/domain";

export class Replica {
  #operations = new Map();

  get size() { return this.#operations.size; }

  applyBatch(batch) {
    if (!Array.isArray(batch)) throw new TypeError("Batch must be an array");

    // Validate and detect ID collisions before changing the replica: all-or-nothing.
    const staged = new Map();
    for (const operation of batch) {
      validateOperation(operation);
      const fingerprint = operationFingerprint(operation);
      const existing = staged.get(operation.opId) ?? this.#operations.get(operation.opId);
      if (existing && existing !== fingerprint) {
        throw new Error("Operation ID collision: " + operation.opId);
      }
      staged.set(operation.opId, fingerprint);
    }

    let inserted = 0;
    for (const [opId, fingerprint] of staged) {
      if (!this.#operations.has(opId)) {
        this.#operations.set(opId, fingerprint);
        inserted++;
      }
    }
    return { inserted, duplicates: batch.length - inserted, total: this.#operations.size };
  }

  exportOperations() {
    return [...this.#operations.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([, fingerprint]) => JSON.parse(fingerprint));
  }

  inventoryBalance(productId) {
    return this.exportOperations().reduce((total, op) =>
      op.kind === "inventory.movement" && op.payload.productId === productId
        ? total + op.payload.quantityDelta : total, 0);
  }

  accountBalance(accountId, currency) {
    return this.exportOperations().reduce((total, op) => {
      if (op.kind !== "ledger.posting" || op.payload.currency !== currency) return total;
      return total + op.payload.lines.reduce((sum, line) =>
        line.accountId === accountId ? sum + line.debitMinor - line.creditMinor : sum, 0);
    }, 0);
  }
}
