import { validateOperation } from "@am/domain";
import { verifyDeviceSignature } from "./device-identity.js";
function roleDomains(role) {
  return ({
    owner: ["sales", "inventory", "finance", "payroll", "purchasing"],
    manager: ["sales", "inventory", "purchasing"],
    accountant: ["sales", "finance", "purchasing"],
    cashier: ["sales"],
    inventory: ["inventory", "purchasing"],
    staff: []
  })[role] ?? [];
}
export async function createDeviceRevocation({ opId, sequence, targetDeviceId, issuedAt = Date.now(), reason = "Device access revoked", identity }) {
  if (!identity || typeof identity.sign !== "function" || !identity.deviceId) throw new TypeError("An owner device identity is required");
  if (typeof targetDeviceId !== "string" || !/^[A-Za-z0-9._-]{1,64}$/.test(targetDeviceId) || targetDeviceId === identity.deviceId) throw new TypeError("Invalid target device ID");
  if (!Number.isSafeInteger(issuedAt) || issuedAt < 0) throw new TypeError("issuedAt must be a valid timestamp");
  const unsigned = {
    opId, deviceId: identity.deviceId, sequence, kind: "device.revocation",
    createdAt: new Date(issuedAt).toISOString(),
    payload: { targetDeviceId, issuerRole: "owner", issuedAt, reason }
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
  const domains = roleDomains(targetRole);
  const rotationKeys = [];
  for (const domain of domains) {
    const keyId = await keyring.rotate(domain, { rotationId });
    rotationKeys.push(await keyring.exportKey(domain, keyId));
  }
  return Object.freeze(rotationKeys);
}
/** A trusted peer imports the issuer's exact keys; peers must never generate independent replacements. */
export async function importRevokedDeviceDomainKeys({ rotationId, rotationKeys, keyring }) {
  if (!keyring || typeof keyring.importKey !== "function") throw new TypeError("A domain keyring is required");
  if (typeof rotationId !== "string" || !rotationId.trim() || !Array.isArray(rotationKeys)) throw new TypeError("A rotation ID and key bundle are required");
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
  if (!registry || typeof registry.list !== "function" || typeof registry.revoke !== "function") throw new TypeError("A trusted-device registry is required");
  const target = (await registry.list()).find((item) => item.deviceId === operation.payload.targetDeviceId);
  if (!target) throw new Error("Revoked device is not present in the local registry");
  const changed = await registry.revoke(target.deviceId, operation.payload.issuedAt);
  return Object.freeze({
    targetDeviceId: target.deviceId,
    targetRole: target.role,
    alreadyRevoked: !changed,
    domainsRequiringRotation: roleDomains(target.role),
    revocationOperationId: operation.opId
  });
}
