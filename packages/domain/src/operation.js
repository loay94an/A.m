const KINDS = new Set(["inventory.movement", "ledger.posting", "device.revocation"]);

export function stableStringify(value) {
  if (Array.isArray(value)) return "[" + value.map(stableStringify).join(",") + "]";
  if (value && typeof value === "object") {
    return "{" + Object.keys(value).sort().map((key) =>
      JSON.stringify(key) + ":" + stableStringify(value[key])
    ).join(",") + "}";
  }
  return JSON.stringify(value);
}

export function validateOperation(operation) {
  if (!operation || typeof operation !== "object" || Array.isArray(operation)) {
    throw new TypeError("Operation must be an object");
  }
  for (const key of ["opId", "deviceId", "kind", "createdAt"]) {
    if (typeof operation[key] !== "string" || operation[key].trim() === "") {
      throw new TypeError(key + " must be a non-empty string");
    }
  }
  if (!Number.isSafeInteger(operation.sequence) || operation.sequence < 1) {
    throw new TypeError("sequence must be a positive safe integer");
  }
  if (!KINDS.has(operation.kind)) throw new TypeError("Unsupported operation kind");
  const p = operation.payload;
  if (!p || typeof p !== "object" || Array.isArray(p)) throw new TypeError("payload must be an object");

  if (operation.kind === "inventory.movement") {
    if (typeof p.productId !== "string" || !p.productId.trim()) throw new TypeError("productId is required");
    if (!Number.isSafeInteger(p.quantityDelta) || p.quantityDelta === 0) {
      throw new TypeError("quantityDelta must be a non-zero safe integer");
    }
  }

  if (operation.kind === "device.revocation") {
    if (typeof p.targetDeviceId !== "string" || !/^[A-Za-z0-9._-]{1,64}$/.test(p.targetDeviceId)) throw new TypeError("targetDeviceId is required");
    if (p.targetDeviceId === operation.deviceId) throw new TypeError("A device cannot revoke itself");
    if (p.issuerRole !== "owner") throw new TypeError("Only an owner may issue a device revocation");
    if (!["owner", "manager", "accountant", "cashier", "inventory", "staff"].includes(p.targetRole)) throw new TypeError("A valid target device role is required");
    if (!Number.isSafeInteger(p.issuedAt) || p.issuedAt < 0) throw new TypeError("issuedAt must be a valid timestamp");
    if (typeof p.reason !== "string" || !p.reason.trim() || p.reason.length > 200) throw new TypeError("A revocation reason (1-200 characters) is required");
    if (typeof p.signature !== "string" || !/^[A-Za-z0-9+/]{80,100}={0,2}$/.test(p.signature)) throw new TypeError("A valid device revocation signature is required");
  }

  if (operation.kind === "ledger.posting") {
    if (typeof p.journalId !== "string" || !p.journalId.trim()) throw new TypeError("journalId is required");
    if (typeof p.currency !== "string" || !/^[A-Z]{3}$/.test(p.currency)) throw new TypeError("currency must be an ISO-style 3-letter code");
    if (!Array.isArray(p.lines) || p.lines.length < 2) throw new TypeError("A journal needs at least two lines");
    let debits = 0;
    let credits = 0;
    for (const line of p.lines) {
      if (!line || typeof line.accountId !== "string" || !line.accountId.trim()) throw new TypeError("Each journal line needs an accountId");
      if (!Number.isSafeInteger(line.debitMinor) || line.debitMinor < 0) throw new TypeError("debitMinor must be a non-negative integer");
      if (!Number.isSafeInteger(line.creditMinor) || line.creditMinor < 0) throw new TypeError("creditMinor must be a non-negative integer");
      if ((line.debitMinor === 0) === (line.creditMinor === 0)) throw new TypeError("Each line must contain either a debit or a credit");
      debits += line.debitMinor;
      credits += line.creditMinor;
    }
    if (!Number.isSafeInteger(debits) || !Number.isSafeInteger(credits) || debits !== credits || debits === 0) {
      throw new TypeError("Journal is not balanced");
    }
  }
  return operation;
}

export function operationFingerprint(operation) {
  validateOperation(operation);
  return stableStringify(operation);
}

export function createOperation({ opId, deviceId, sequence, kind, payload, createdAt = new Date().toISOString() }) {
  return validateOperation({ opId, deviceId, sequence, kind, payload, createdAt });
}
