# AM secure device enrollment and trust registry

## Mutual confirmation
Each device derives a directional session cipher from the short-lived QR secret and session ID. Both peers exchange fresh random challenges inside the authenticated encrypted channel. Each side validates the expected peer device identifier, computes a six-digit short authentication string from the invitation ID, both device IDs, and both nonces, and asks the local user to compare the displayed code with the other physical device. A device is accepted only after local approval and receipt of remote approval for the same transcript.

The UI must display the peer device identifier and six-digit code, and must not pre-approve. If codes differ, either user declines, the channel closes, or the handshake times out, pairing fails. This mitigates QR-photo races and active interception when users actually compare the code in person. It is not a replacement for device certificates or a defense against compromised endpoints.

## Trusted device registry
The registry stores device ID, display name, assigned role, trusted/last-seen/revoked timestamps, and consumed invitation IDs in an AES-256-GCM encrypted local record. It requires atomic compare-and-swap semantics so concurrent enrollments cannot consume the same invitation. Pairing secrets and business records are never stored in this registry.

The caller may register a device only after the pairing handshake resolves with mutuallyConfirmed=true. A revocation blocks future authorization on the device performing the mutation. Production must replicate a signed revocation event to every reachable peer, rotate affected domain keys, and reject future sessions from the revoked device. Local registry revocation alone cannot remotely revoke an offline device.

## Adapter contract
The registry expects get(key) to read { revision, encrypted } or null, and compareAndSwap(key, expectedRevision, nextValue) to atomically write only if the stored revision still matches. The IndexedDB adapter implements compare-and-swap in a single read-write transaction. Tests use an atomic in-memory adapter.

## Important limits
No system can erase information already decrypted, photographed, copied, or exported by a device. The registry does not itself transport revocation events, rotate keys, or guarantee background synchronization. Physical two-device and adversarial tests remain a release gate.
