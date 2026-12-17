import { SignalingClient } from "@am/sync/signaling-client";
import { PeerConnectionSession } from "@am/sync/peer-connection-session";
import { PairingHandshake } from "@am/sync/pairing-handshake";
import { PeerChannel } from "@am/sync/peer-channel";
import { assertOperationAccess, filterOperationsForRole } from "@am/domain/authorization";

function waitForPeerId(session, timeoutMs = 15_000) {
  if (session.remotePeerId) return Promise.resolve(session.remotePeerId);
  return new Promise((resolve, reject) => {
    let unsubscribe = () => {};
    const timer = setTimeout(() => { unsubscribe(); reject(new Error("لم يظهر الجهاز الآخر في غرفة الاقتران.")); }, timeoutMs);
    unsubscribe = session.on("peer-joined", (message) => {
      clearTimeout(timer); unsubscribe(); resolve(message.deviceId);
    });
  });
}

export async function connectPairedDevice({
  vault, invitation, initiator, remoteRole, signalingUrl, iceServers = [],
  confirmPeer = (message) => globalThis.confirm(message),
  onState = () => {}
}) {
  if (!vault?.identity || !vault?.replica || !vault?.registry) throw new TypeError("The local encrypted vault is required");
  if (typeof signalingUrl !== "string" || !/^wss?:\/\//.test(signalingUrl)) throw new TypeError("أدخل عنوان خادم الإشارة أولاً.");
  if (initiator && !["manager", "accountant", "cashier", "inventory", "staff"].includes(remoteRole)) throw new TypeError("الدور الممنوح للجهاز غير صالح.");
  const roomId = invitation.inviteId;
  const signalingClient = new SignalingClient({ url: signalingUrl, roomId, deviceId: vault.deviceId });
  let session;
  let completed = false;
  let rejectCompletion;
  let timeout;
  const completion = new Promise((resolve, reject) => {
    rejectCompletion = reject;
    session = new PeerConnectionSession({
      signalingClient, initiator, iceServers, onState,
      onDataChannel: (dataChannel) => {
        (async () => {
          const peerDeviceId = initiator ? await waitForPeerId(session) : invitation.inviterDeviceId;
          const assignedPeerRole = initiator ? remoteRole : "owner";
          const handshake = new PairingHandshake({
            channel: dataChannel, cipher: invitation.cipher,
            deviceId: vault.deviceId, expectedPeerDeviceId: peerDeviceId,
            inviteId: roomId, identityPublicKeyJwk: vault.identity.publicKeyJwk,
            assignedPeerRole,
            verifyPeer: async (info) => {
              const detail = initiator
                ? "سيُمنح الجهاز الآخر دور: " + remoteRole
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
            if (JSON.stringify(existing.publicKeyJwk) !== JSON.stringify(result.peerPublicKeyJwk)) {
              throw new Error("تغير مفتاح هوية الجهاز المسجل. ألغِ الجهاز القديم قبل إعادة الاقتران.");
            }
            if (existing.role !== peerRole) throw new Error("الجهاز مسجل بدور مختلف؛ ألغِ تسجيله أولاً ثم أعد الاقتران.");
            await vault.registry.touch(existing.deviceId);
          } else {
            await vault.registry.register({
              deviceId: result.peerDeviceId, displayName: result.peerDeviceId,
              role: peerRole, inviteId: roomId,
              publicKeyJwk: result.peerPublicKeyJwk, mutuallyConfirmed: true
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
          const peerChannel = new PeerChannel({
            channel: dataChannel, replica: scopedReplica,
            deviceId: vault.deviceId, cipher: invitation.cipher
          });
          await peerChannel.announce();
          const outbound = filterOperationsForRole(peerRole, vault.replica.exportOperations());
          for (let index = 0; index < outbound.length; index += 100) {
            await peerChannel.sendBatch(outbound.slice(index, index + 100));
          }
          completed = true;
          clearTimeout(timeout);
          onState("connected");
          resolve({ session, peerChannel, peerDeviceId: result.peerDeviceId, localRole, peerRole });
        })().catch((error) => {
          session?.close(error.message);
          rejectCompletion(error);
        });
      }
    });
  });
  timeout = setTimeout(() => {
    if (!completed) {
      session?.close("Pairing timed out");
      rejectCompletion(new Error("انتهت مهلة الاقتران. تحقق من الشبكة وخادم الإشارة."));
    }
  }, 90_000);
  session.on("error", (error) => { if (!completed) rejectCompletion(error); });
  session.on("close", (reason) => { if (!completed) rejectCompletion(new Error(String(reason))); });
  try {
    await session.start();
    return await completion;
  } catch (error) {
    clearTimeout(timeout);
    session.close(error.message);
    throw error;
  }
}
