# AM device revocation and domain-key rotation

A signed device revocation includes both the target device ID and its assigned role. A peer that never saw the original enrollment can therefore verify the owner-signed revocation and store a local revocation tombstone without inventing a public identity key for the revoked device.

When the owner revokes a device:

1. The revocation operation is signed by the owner's pinned P-256 identity key and appended to the operation journal.
2. Domain keys for every data domain accessible to the revoked role are rotated locally.
3. The new key bundle is encrypted at rest with the local vault passphrase and recorded with the IDs of trusted devices that still need delivery.
4. Connected trusted devices receive the revocation operation first, then a control-channel message carrying only the rotated keys their own role is allowed to access.
5. Offline trusted devices remain in the encrypted pending-delivery list. Their bundles are delivered after a later authenticated pairing/session and acknowledged by the peer.
6. If the revoked device is the currently connected peer, its data channel and WebRTC session are closed immediately.

Newly paired devices in join mode start with an empty domain keyring. The owner provisions only the domains granted by the role, over the encrypted and mutually confirmed DataChannel. Role assignment and domain scope are checked before import.

## Limits

- Pending delivery requires each remaining device to reconnect; there is no guaranteed background delivery while an app is force-stopped or offline.
- The current UI supports one active peer session at a time, so trusted peers receive pending bundles sequentially.
- This is still a prototype. Real-device security review, crash-recovery testing, Android Keystore integration, and multi-device concurrency tests are required before production.
- A user who previously exported or copied old plaintext/key material cannot be made to forget it by revocation.
