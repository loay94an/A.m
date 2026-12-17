# Signed device revocation and identity pinning

## Device identity
Each device creates an ECDSA P-256 identity key pair. The private JWK is stored only inside an AES-256-GCM encrypted local record; the in-memory signing key is imported as non-extractable. The public JWK is exchanged inside the encrypted pairing handshake and included in the six-digit short-authentication-string transcript. Users compare the code in person before pinning the peer public key in the encrypted trusted-device registry.

This is application-level identity pinning, not hardware-backed attestation.

## Signed revocation
A device revocation is an immutable domain operation signed with the owner's ECDSA identity key. A receiving device verifies the signature against the pinned public key and confirms that the issuer's trusted role is owner. PersistentReplica refuses to acknowledge a revocation unless both signature verification and a revocation processor succeed.

The processor revokes the target device locally. The owner device then rotates the affected domain keys exactly once and distributes the resulting key bundle only to still-trusted peers over their authenticated encrypted sessions. Receiving peers import the issuer's exact keys; they must never generate independent replacement keys, or replicas would diverge.

## Distribution and limits
The application must not send revocation events or new domain keys to the revoked device. Offline devices cannot receive revocation until reconnecting. The revocation processor must be idempotent and re-run from the durable journal during recovery.

Old keys may remain on a lost device and previously decrypted data cannot be recalled. This module does not provide Android Keystore-backed identity keys, biometric authorization, hardware attestation, a production owner approval UI, or physical-device tests.
