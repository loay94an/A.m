# AM encrypted local storage — prototype

## What is implemented

- AES-256-GCM authenticated encryption for serialized operation snapshots.
- PBKDF2-SHA-256 key derivation with a fresh 128-bit salt and 310,000 iterations per snapshot.
- A fresh 96-bit nonce for every encryption.
- IndexedDB adapter for browsers and the PWA prototype.
- Storage abstraction that restores a snapshot through the append-only replica.

The passphrase is not written to IndexedDB. Only the encrypted envelope, KDF parameters, salt, nonce, and ciphertext are stored.

## Important limitations

This is a security prototype, not a completed production key-management design. A user who forgets the passphrase cannot recover the snapshot. The current adapter writes one encrypted snapshot record; it is not yet a crash-safe append-only journal and does not coordinate concurrent writers across tabs or devices. Production Android should use a reviewed native encrypted database / Android Keystore integration rather than assuming browser IndexedDB security applies to a native database.

The WebCrypto API and IndexedDB are required. This prototype does not encrypt data while it is in application memory, screenshots, exports, or after a user has unlocked it. It does not yet implement per-role or per-domain keys, key rotation, device revocation, or peer-to-peer transport.

## Verification

Node.js tests cover encryption/decryption, tamper or wrong-passphrase rejection, encrypted-at-rest payload shape, and restoring operations into a fresh replica. Browser IndexedDB integration and Android device testing remain separate validation gates.
