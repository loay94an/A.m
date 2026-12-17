import { SignalingClient } from "@am/sync/signaling-client";
import { PeerConnectionSession } from "@am/sync/peer-connection-session";
import { PairingHandshake } from "@am/sync/pairing-handshake";
import { PeerChannel } from "@am/sync/peer-channel";
import { assertOperationAccess, filterOperationsForRole } from "@am/domain/authorization";
import { verifyDeviceRevocation, domainsForDeviceRole, importRevokedDeviceDomainKeys } from "@am/devices/revocation";
import { loadPendingRotations, acknowledgePendingRotation } from "./pending-rotations.js";

function waitForPeerId(session, timeoutMs = 15_000) {
  if (session.remotePeerId) return Promise.resolve(session.remotePeerId);
  return new Promise((resolve, reject) => {
    let unsubscribe = () => {};
    const timer = setTimeout(() => { unsubscribe(); reject(new Error("لم يظهر الجهاز الآخر في غرفة الاقتران.")); }, timeoutMs);
    unsubscribe = session.on("peer-joined", (message) => { clearTimeout(timer); unsubscribe(); resolve(message.deviceId); });
  });
}

export async function connectPairedDevice({
  vault, invitation, initiator, remoteRole, signalingUrl, iceServers = [],
  confirmPeer = (message) => globalThis.confirm(message), onState = () => {}
}) {
  if (!vault?.identity || !vault?.replica || !vault?.registry || !vault?.keyring) throw new TypeError("The local encrypted vault is required");
  if (typeof signalingUrl !== "string" || !/^wss?:\/\//.test(signalingUrl)) throw new TypeError("أدخل عنوان خادم الإشارة أولاً.");
  if (initiator && vault.role !== "owner") throw new Error("إنشاء دعوات الأجهزة متاح للمالك فقط حالياً.");
  if (initiator && !["manager", "accountant", "cashier", "inventory", "staff"].includes(remoteRole)) throw new TypeError("الدور الممنوح للجهاز غير صالح.");
  const roomId = invitation.inviteId;
  const signalingClient = new SignalingClient({ url: signalingUrl, roomId, deviceId: vault.deviceId });
  let session; let completed = false; let rejectCompletion; let timeout;
  const completion = new Promise((resolve, reject) => {
    rejectCompletion = reject;
    session = new PeerConnectionSession({
      signalingClient, initiator, iceServers, onState,
      onDataChannel: (dataChannel) => {
        (async () => {
          const peerDeviceId = initiator ? await waitForPeerId(session) : invitation.inviterDeviceId;
          const assignedPeerRole = initiator ? remoteRole : "owner";
          const handshake = new PairingHandshake({
            channel: dataChannel, cipher: invitation.cipher, deviceId: vault.deviceId,
            expectedPeerDeviceId: peerDeviceId, inviteId: roomId,
            identityPublicKeyJwk: vault.identity.publicKeyJwk, assignedPeerRole,
            verifyPeer: async (info) => {
              const detail = initiator ? "سيُمنح الجهاز الآخر دور: " + remoteRole
                : "الدور الذي منحه المالك لهذا الجهاز: " + info.peerAssignedRole;
              return confirmPeer("تحقق أن الجهاز المقابل هو " + info.peerDeviceId +
                "\nرمز التأكيد (6 أرقام): " + info.shortAuthenticationCode +
                "\n" + detail + "\nوافق فقط بعد مقارنة الرمز على الجهازين.");
            }
          });
          const result = await handshake.start();
          if (initiator && invitation.claim) invitation.claim({ peerDeviceId: result.peerDeviceId });
          const localRole = initiator ? vault.role : result.peerAssignedRole;
          const peerRole = initiator ? remoteRole : "owner";
          const known = await vault.registry.list();
          const existing = known.find((device) => device.deviceId === result.peerDeviceId && !device.revokedAt);
          if (existing) {
            if (JSON.stringify(existing.publicKeyJwk) !== JSON.stringify(result.peerPublicKeyJwk)) throw new Error("تغير مفتاح هوية الجهاز المسجل. ألغِ الجهاز القديم قبل إعادة الاقتران.");
            if (existing.role !== peerRole) throw new Error("الجهاز مسجل بدور مختلف؛ ألغِ تسجيله أولاً ثم أعد الاقتران.");
            await vault.registry.touch(existing.deviceId);
          } else {
            await vault.registry.register({
              deviceId: result.peerDeviceId, displayName: result.peerDeviceId, role: peerRole,
              inviteId: roomId, publicKeyJwk: result.peerPublicKeyJwk, mutuallyConfirmed: true
            });
          }
          if (!initiator) {
            await vault.adapter.put("am-local-role", localRole);
            vault.role = localRole;
          }
          const scopedReplica = {
            applyBatch: async (operations) => {
              for (const operation of operations) assertOperationAccess(localRole, operation);
              return vault.replica.applyBatch(operations);
            }
          };
          const peerChannel = new PeerChannel({ channel: dataChannel, replica: scopedReplica, deviceId: vault.deviceId, cipher: invitation.cipher });
          peerChannel.onControl("domain-key-provision", async (payload) => {
            if (peerRole !== "owner" || !payload || payload.provisionId !== roomId || payload.assignedRole !== localRole || !Array.isArray(payload.domainKeys)) {
              throw new Error("Domain-key provisioning message is not authorized");
            }
            const expected = domainsForDeviceRole(localRole).sort();
            const actual = payload.domainKeys.map((item) => item.domain).sort();
            if (actual.length !== expected.length || actual.some((domain, index) => domain !== expected[index])) {
              throw new Error("Provisioned domain keys do not match this device's assigned role");
            }
            const imported = [];
            for (const item of payload.domainKeys) imported.push(await vault.keyring.importKey({ ...item, makeCurrent: true, rotationId: "pairing:" + roomId }));
            return { provisioned: imported.length };
          });
          peerChannel.onControl("domain-key-rotation", async (payload) => {
            if (peerRole !== "owner" || !payload || typeof payload.rotationId !== "string" || typeof payload.targetDeviceId !== "string" || !Array.isArray(payload.rotationKeys)) {
              throw new Error("Domain-key rotation control message is not authorized");
            }
            const operations = vault.replica.exportOperations();
            const revocation = operations.find((operation) => operation.kind === "device.revocation" && operation.opId === payload.rotationId && operation.payload.targetDeviceId === payload.targetDeviceId);
            if (!revocation || revocation.deviceId !== result.peerDeviceId) throw new Error("No matching owner-signed revocation exists");
            const records = await vault.registry.list();
            const issuer = records.find((device) => device.deviceId === result.peerDeviceId && !device.revokedAt);
            const target = records.find((device) => device.deviceId === payload.targetDeviceId && device.revokedAt);
            if (!issuer || issuer.role !== "owner" || !target) throw new Error("Revocation issuer or target is not trusted");
            if (!await verifyDeviceRevocation(revocation, { issuerDeviceId: issuer.deviceId, issuerRole: issuer.role, issuerPublicKeyJwk: issuer.publicKeyJwk })) {
              throw new Error("Revocation signature is invalid");
            }
            const expectedDomains = domainsForDeviceRole(target.role).filter((domain) => domainsForDeviceRole(localRole).includes(domain));
            const imported = await importRevokedDeviceDomainKeys({ rotationId: payload.rotationId, rotationKeys: payload.rotationKeys, keyring: vault.keyring, expectedDomains });
            return { imported: imported.length };
          });
          await peerChannel.announce();
          if (initiator) {
            const domainKeys = [];
            for (const domain of domainsForDeviceRole(peerRole)) domainKeys.push(await vault.keyring.exportKey(domain));
            await peerChannel.sendControl("domain-key-provision", { provisionId: roomId, assignedRole: peerRole, domainKeys });
          }
          const outbound = filterOperationsForRole(peerRole, vault.replica.exportOperations());
          for (let index = 0; index < outbound.length; index += 100) await peerChannel.sendBatch(outbound.slice(index, index + 100));
          await deliverPendingRotations({ vault, peerChannel, peerDeviceId: result.peerDeviceId, peerRole });
          completed = true; clearTimeout(timeout); onState("connected");
          resolve({ session, peerChannel, peerDeviceId: result.peerDeviceId, localRole, peerRole });
        })().catch((error) => { session?.close(error.message); rejectCompletion(error); });
      }
    });
  });
  timeout = setTimeout(() => {
    if (!completed) { session?.close("Pairing timed out"); rejectCompletion(new Error("انتهت مهلة الاقتران. تحقق من الشبكة وخادم الإشارة.")); }
  }, 90_000);
  session.on("error", (error) => { if (!completed) rejectCompletion(error); });
  session.on("close", (reason) => { if (!completed) rejectCompletion(new Error(String(reason))); });
  try { await session.start(); return await completion; }
  catch (error) { clearTimeout(timeout); session.close(error.message); throw error; }
}

export async function deliverPendingRotations({ vault, peerChannel, peerDeviceId, peerRole }) {
  if (!vault?.adapter || !vault?.passphrase || !peerChannel || typeof peerChannel.sendControl !== "function") return 0;
  const trusted = (await vault.registry.list()).find((device) => device.deviceId === peerDeviceId && !device.revokedAt);
  if (!trusted) return 0;
  const pending = await loadPendingRotations({ adapter: vault.adapter, passphrase: vault.passphrase });
  let delivered = 0; const allowedDomains = new Set(domainsForDeviceRole(peerRole));
  for (const rotation of pending) {
    if (!rotation.pendingDeviceIds.includes(peerDeviceId) || rotation.targetDeviceId === peerDeviceId) continue;
    const rotationKeys = rotation.rotationKeys.filter((item) => allowedDomains.has(item.domain));
    await peerChannel.sendControl("domain-key-rotation", { rotationId: rotation.rotationId, targetDeviceId: rotation.targetDeviceId, rotationKeys });
    await acknowledgePendingRotation({ adapter: vault.adapter, passphrase: vault.passphrase, rotationId: rotation.rotationId, peerDeviceId });
    delivered++;
  }
  return delivered;
}
