import test from "node:test";
import assert from "node:assert/strict";
import { createPairingOffer, acceptPairingQr } from "../src/pairing.js";
test("QR offer derives matching directional session ciphers", async () => {
 const offer = await createPairingOffer({ deviceId: "device-a", now: 1_000_000 });
 const accepted = await acceptPairingQr(offer.qrText, { deviceId: "device-b", now: 1_000_001 });
 const envelope = await offer.cipher.encrypt("pairing-confirmation");
 assert.equal(await accepted.cipher.decrypt(envelope), "pairing-confirmation");
 assert.equal(accepted.inviterDeviceId, "device-a"); assert.equal(accepted.localDeviceId, "device-b");
});
test("offer can be claimed once and cannot pair with itself", async () => {
 const offer = await createPairingOffer({ deviceId: "device-a", now: 10_000 });
 offer.claim({ peerDeviceId: "device-b", at: 10_001 }); assert.equal(offer.isClaimed, true);
 assert.throws(() => offer.claim({ peerDeviceId: "device-c", at: 10_002 }), /already been used/);
 await assert.rejects(acceptPairingQr(offer.qrText, { deviceId: "device-a", now: 10_001 }), /cannot pair with itself/);
});
test("expired invitations are rejected", async () => {
 const offer = await createPairingOffer({ deviceId: "device-a", now: 20_000, ttlMs: 10_000 });
 await assert.rejects(acceptPairingQr(offer.qrText, { deviceId: "device-b", now: 30_000 }), /expired/);
 assert.throws(() => offer.claim({ peerDeviceId: "device-b", at: 30_000 }), /expired/);
});
test("malformed and unsupported QR payloads are rejected", async () => {
 await assert.rejects(acceptPairingQr("https://example.com", { deviceId: "device-b" }), /Unsupported/);
 await assert.rejects(acceptPairingQr("am-pair://v1/%%%", { deviceId: "device-b" }), /Invalid|Malformed/);
 const offer = await createPairingOffer({ deviceId: "device-a" });
 const altered = offer.qrText.slice(0, -1) + (offer.qrText.endsWith("A") ? "B" : "A");
 await assert.rejects(acceptPairingQr(altered, { deviceId: "device-b" }));
});
test("invalid device IDs and invitation lifetimes are rejected", async () => {
 await assert.rejects(createPairingOffer({ deviceId: "" }));
 await assert.rejects(createPairingOffer({ deviceId: "device-a", ttlMs: 1_000 }));
 const offer = await createPairingOffer({ deviceId: "device-a" });
 await assert.rejects(acceptPairingQr(offer.qrText, { deviceId: "bad device" }));
});
