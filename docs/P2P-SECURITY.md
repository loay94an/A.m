# AM P2P secure session layer

Peer transport now requires a `PeerSessionCipher`; plaintext protocol frames are rejected by construction.

## Provisioning contract

Both authorized devices must receive the same 32-byte cryptographically random pairing secret and the same fresh 16-byte session ID through a trusted out-of-band pairing flow (for example, a short-lived QR code shown in person). The initiator/responder roles must be assigned consistently. Never derive this secret from a short PIN or a human password.

## Cryptography

- HKDF-SHA-256 derives separate directional AES-256-GCM keys and nonce prefixes from the pairing secret and session ID.
- AES-GCM authenticates every envelope and binds a fixed protocol context as additional authenticated data.
- Directional monotonically increasing sequence numbers are checked strictly; replayed and out-of-order envelopes are rejected.
- Receive processing is serialized to preserve sequence order.

## Important remaining security work

This layer provides confidentiality and integrity only to parties that already possess the same strong pairing secret. It does not yet implement QR provisioning, device identity certificates, server-side signaling authorization, revocation, key rotation, session resumption, or secure persistent storage of the pairing secret. Compromise of the pairing secret compromises that session. The app must not display or log secrets. Physical-device and adversarial protocol testing remain required before production use.
