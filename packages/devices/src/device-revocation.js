import { validateOperation } from "@am/domain";
import { verifyDeviceSignature } from "./device-identity.js";
export function domainsForDeviceRole(role) {
  return ({
    owner: ["sales", "inventory", "finance", "payroll", "purchasing"],
    manager: ["sales", "inventory", "purchasing"],
    accountant: ["sales", "finance", "purchasing"],
    cashier: ["sales"],
    inventory: ["inventory", "purchasing"],
    staff: []
  })[role] ?? [];
}
export async function createDeviceRevocation({ opId, sequence, targetDeviceId, targetRole, issuedAt = Date.now(), reason = "Device access revoked", identity }) {
  if (!identity || typeof identity.sign !== "function" || !identity.deviceId) throw new TypeError("An owner device identity is required");
  if (typeof targetDeviceId !== "string" || !/^[A-Za-z0-9._-]{1,64}$/.test(targetDeviceId) || targetDeviceId === identity.deviceId) throw new TypeError("Invalid target device ID");
  if (!["owner", "manager", "accountant", "cashier", "inventory", "staff"].includes(targetRole)) throw new TypeError("A valid target device role is required");
  if (!Number.isSafeInteger(issuedAt) || issuedAt < 0) throw new TypeError("issuedAt must be a valid timestamp");
  const unsigned = {
    opId, deviceId: identity.deviceId, sequence, kind: "device.revocation",
    createdAt: new Date(issuedAt).toISOString(),
    payload: { targetDeviceId, targetRole, issuerRole: "owner", issuedAt, reason }
  };
  const signature = await identity.sign(unsigned);
  return validateOperation({ ...unsigned, payload: { ...unsigned.payload, signature } });
}
export async function verifyDeviceRevocation(operation, { issuerDeviceId, issuerRole, issuerPublicKeyJwk } = {}) {
  try {
    validateOperation(operation);
    if (operation.kind !== "device.revocation" || issuerRole !== "owner" || issuerDeviceId !== operation.deviceId || operation.payload.issuerRole !== "owner") return false;
    const { signature, ...payload } = operation.payload;
    return verifyDeviceSignature({ ...operation, payload }, signature, issuerPublicKeyJwk);
  } catch { return false; }
}
/** The issuer alone rotates the keys, then sends the bundle only to still-trusted peers. */
export async function rotateRevokedDeviceDomains({ targetRole, keyring, rotationId }) {
  if (!keyring || typeof keyring.rotate !== "function" || typeof keyring.exportKey !== "function") throw new TypeError("A domain keyring is required");
  if (typeof rotationId !== "string" || !rotationId.trim()) throw new TypeError("rotationId is required");
  const domains = domainsForDeviceRole(targetRole);
  const rotationKeys = [];
  for (const domain of domains) {
    const keyId = await keyring.rotate(domain, { rotationId });
    rotationKeys.push(await keyring.exportKey(domain, keyId));
  }
  return Object.freeze(rotationKeys);
}
/** A trusted peer imports the issuer's exact keys; peers must never generate independent replacements. */
export async function importRevokedDeviceDomainKeys({ rotationId, rotationKeys, keyring, expectedDomains }) {
  if (!keyring || typeof keyring.importKey !== "function") throw new TypeError("A domain keyring is required");
  if (typeof rotationId !== "string" || !rotationId.trim() || !Array.isArray(rotationKeys)) throw new TypeError("A rotation ID and key bundle are required");
  if (expectedDomains !== undefined) {
    if (!Array.isArray(expectedDomains)) throw new TypeError("expectedDomains must be an array");
    const actual = rotationKeys.map((item) => item.domain).sort(); const expected = [...expectedDomains].sort();
    if (actual.length !== expected.length || actual.some((domain, index) => domain !== expected[index])) throw new Error("Domain key bundle does not match the authorized role scope");
  }
  const imported = [];
  for (const item of rotationKeys) {
    imported.push(await keyring.importKey({ ...item, makeCurrent: true, rotationId }));
  }
  return Object.freeze(imported);
}
/** Applies the signed revocation locally. Key rotation is coordinated separately by the issuer. */
export async function applyDeviceRevocation({ operation, issuerDevice, registry }) {
  const verified = await verifyDeviceRevocation(operation, {
    issuerDeviceId: issuerDevice?.deviceId, issuerRole: issuerDevice?.role, issuerPublicKeyJwk: issuerDevice?.publicKeyJwk
  });
  if (!verified) throw new Error("Device revocation signature or issuer authority is invalid");
  if (!registry || typeof registry.list !== "function" || typeof registry.revokeOrRecord !== "function") throw new TypeError("A trusted-device registry is required");
  const target = (await registry.list()).find((item) => item.deviceId === operation.payload.targetDeviceId);
  if (target && target.role !== operation.payload.targetRole) throw new Error("Signed revocation role does not match the local device record");
  const result = await registry.revokeOrRecord({ deviceId: operation.payload.targetDeviceId, role: operation.payload.targetRole, now: operation.payload.issuedAt });
  return Object.freeze({
    targetDeviceId: operation.payload.targetDeviceId,
    targetRole: operation.payload.targetRole,
    alreadyRevoked: !result.changed,
    domainsRequiringRotation: domainsForDeviceRole(operation.payload.targetRole),
    revocationOperationId: operation.opId
  });
}
