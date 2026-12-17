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
export async function applyDeviceRevocation({ operation, issuerDevice, registry, keyring }) {
  const verified = await verifyDeviceRevocation(operation, {
    issuerDeviceId: issuerDevice?.deviceId, issuerRole: issuerDevice?.role, issuerPublicKeyJwk: issuerDevice?.publicKeyJwk
  });
  if (!verified) throw new Error("Device revocation signature or issuer authority is invalid");
  if (!registry || typeof registry.list !== "function" || typeof registry.revoke !== "function") throw new TypeError("A trusted-device registry is required");
  if (!keyring || typeof keyring.rotate !== "function") throw new TypeError("A domain keyring is required");
  const target = (await registry.list()).find((item) => item.deviceId === operation.payload.targetDeviceId);
  if (!target) throw new Error("Revoked device is not present in the local registry");
  const rotatedDomains = [];
  for (const domain of roleDomains(target.role)) {
    await keyring.rotate(domain, { rotationId: operation.opId });
    rotatedDomains.push(domain);
  }
  const changed = await registry.revoke(target.deviceId, operation.payload.issuedAt);
  return Object.freeze({ targetDeviceId: target.deviceId, alreadyRevoked: !changed, rotatedDomains, revocationOperationId: operation.opId });
}
