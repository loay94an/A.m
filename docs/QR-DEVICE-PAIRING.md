# AM QR device pairing — prototype

## Flow
1. The inviting device creates a cryptographically random 32-byte pairing secret, a random 16-byte session ID, and an 18-byte invitation ID.
2. It displays a short-lived AM QR payload. The payload contains the secret and is therefore a bearer credential.
3. The scanning device validates the scheme, version, device identifier, key lengths, and expiry, then derives the responder-side AES-256-GCM session keys.
4. The inviting device can claim the invitation once for the intended peer. The offer object rejects a second claim and expires after at most 120 seconds.

## Security rules
- Do not screenshot, log, analytics-track, copy to clipboard, or persist the QR text or pairing secret.
- Display the QR only while the user is actively pairing and hide it immediately after confirmation or expiry.
- Never replace the 32-byte random secret with a PIN or human password.
- A QR is a bearer credential: anyone who photographs it before expiry can attempt to join. The UI must show peer identity and require explicit confirmation on both devices before enabling sync.
- This package provides local invitation validation and key derivation only. It does not provide QR image rendering, camera scanning, signaling, authenticated device identity, durable replay prevention across app restarts, revocation, or device storage.
- The one-use claim is in-memory. Production must persist invitation consumption atomically and bind it to an authenticated peer session before marking a device trusted.
- No business records are included in the QR. Do not add a signaling URL or business data to this payload.

## Current implementation boundary
The offer's claim() method is a local one-time guard, not proof that the remote device has been authenticated. The application must complete a mutually authenticated confirmation handshake before adding the remote device to its trusted-device list.
