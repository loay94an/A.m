# Signed device revocation and identity pinning

## Device identity
Each device creates an ECDSA P-256 identity key pair. The private JWK is stored only inside an AES-256-GCM encrypted local record; the in-memory signing key is imported as non-extractable. The public JWK is exchanged inside the encrypted pairing handshake and is included in the six-digit short-authentication-string transcript. Users must compare the code in person before pinning the peer public key in the encrypted trusted-device registry.

The first-pairing public key is trusted only after the user verifies the displayed code. Future operations and revocation events can then be checked against that pinned public key. This is application-level identity pinning, not hardware-backed attestation.

## Signed revocation
A device revocation is an immutable domain operation signed with the owner's ECDSA identity key. A receiving device must verify:
- The operation signature against the pinned public key for the issuing device.
- The issuer's locally trusted role is owner.
- The signed operation issuer ID matches the pinned identity record.

PersistentReplica refuses to journal a device.revocation operation unless a verifier callback approves it. After verification, the receiving device revokes the target locally and rotates every domain key previously assigned to that target role. Rotation IDs are recorded so replaying the same revocation does not create repeated key versions.

## Distribution and limits
The signed revocation operation is replicated over the existing encrypted peer transport. A peer that is offline cannot be revoked until it reconnects. The revoking device must distribute the new domain keys only to still-trusted peers over authenticated encrypted sessions. Old keys may remain on a lost device and previously decrypted data cannot be recalled.

This module does not provide Android Keystore-backed identity keys, biometric authorization, hardware attestation, a production owner approval UI, or physical-device tests. Those remain release requirements.
