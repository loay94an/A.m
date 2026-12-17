import { decryptJson, encryptJson } from "@am/security";
const INDEX_KEY = "am-pending-key-rotation-ids";
const recordKey = (rotationId) => "am-pending-key-rotation:" + rotationId;
export async function savePendingRotation({ adapter, passphrase, rotationId, targetDeviceId, targetRole, rotationKeys, pendingDeviceIds }) {
  if (!adapter || typeof adapter.get !== "function" || typeof adapter.put !== "function") throw new TypeError("A local storage adapter is required");
  if (typeof passphrase !== "string" || passphrase.length < 12) throw new TypeError("A strong passphrase is required");
  if (typeof rotationId !== "string" || !rotationId.trim() || !Array.isArray(rotationKeys) || !Array.isArray(pendingDeviceIds)) throw new TypeError("Invalid pending rotation");
  const uniquePeers = [...new Set(pendingDeviceIds.filter((id) => typeof id === "string" && id !== targetDeviceId))];
  if (uniquePeers.length === 0) return { saved: false, pendingPeers: 0 };
  const envelope = await encryptJson({ schemaVersion: 1, rotationId, targetDeviceId, targetRole, rotationKeys, pendingDeviceIds: uniquePeers, savedAt: Date.now() }, passphrase);
  await adapter.put(recordKey(rotationId), envelope);
  const index = await adapter.get(INDEX_KEY) ?? [];
  if (!Array.isArray(index)) throw new TypeError("Invalid pending rotation index");
  await adapter.put(INDEX_KEY, [...new Set([...index, rotationId])]);
  return { saved: true, pendingPeers: uniquePeers.length };
}
export async function loadPendingRotations({ adapter, passphrase }) {
  const index = await adapter.get(INDEX_KEY) ?? [];
  if (!Array.isArray(index)) throw new TypeError("Invalid pending rotation index");
  const records = [];
  for (const rotationId of index) {
    const envelope = await adapter.get(recordKey(rotationId));
    if (!envelope) continue;
    const record = await decryptJson(envelope, passphrase);
    if (record?.schemaVersion === 1 && record.rotationId === rotationId && Array.isArray(record.pendingDeviceIds)) records.push(record);
  }
  return records;
}
export async function acknowledgePendingRotation({ adapter, passphrase, rotationId, peerDeviceId }) {
  if (typeof peerDeviceId !== "string" || !peerDeviceId) throw new TypeError("peerDeviceId is required");
  const envelope = await adapter.get(recordKey(rotationId));
  if (!envelope) return { acknowledged: false, pendingPeers: 0 };
  const record = await decryptJson(envelope, passphrase);
  if (!record || record.rotationId !== rotationId || !Array.isArray(record.pendingDeviceIds)) throw new TypeError("Invalid pending rotation record");
  record.pendingDeviceIds = record.pendingDeviceIds.filter((id) => id !== peerDeviceId);
  if (record.pendingDeviceIds.length === 0) {
    await adapter.delete?.(recordKey(rotationId));
    const index = (await adapter.get(INDEX_KEY) ?? []).filter((id) => id !== rotationId);
    await adapter.put(INDEX_KEY, index);
    return { acknowledged: true, pendingPeers: 0 };
  }
  await adapter.put(recordKey(rotationId), await encryptJson(record, passphrase));
  return { acknowledged: true, pendingPeers: record.pendingDeviceIds.length };
}
