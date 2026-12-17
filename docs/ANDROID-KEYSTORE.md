# Android Keystore integration

AM now includes a small Capacitor plugin that creates a non-exportable AES-256-GCM key in Android Keystore. The client uses it to wrap the local vault passphrase and stores only the encrypted envelope in IndexedDB. On later Android launches, the app can restore the passphrase through the Keystore plugin without asking the user to type it again.

## Security properties

- The AES key is generated and retained by Android Keystore; JavaScript never receives the raw key.
- Each encryption uses a fresh randomized GCM IV and an authenticated 128-bit tag.
- The wrapped passphrase is stored as ciphertext in the local IndexedDB vault.
- Web/PWA builds do not call the native plugin and continue to require the user's passphrase.
- The user can still enter the passphrase manually if native restoration is unavailable.

## Important limitations

- The plugin does not currently require biometric or device-credential authentication for each decrypt; access follows the Android app/device security boundary.
- Hardware-backed storage depends on device support and is not guaranteed on every handset.
- This plugin has not yet been compiled in a generated Android platform project or tested on a physical device.
- The app still uses its existing passphrase-based encrypted journal/keyring. This integration protects the passphrase at rest on Android; it is not a complete migration of all cryptographic operations into native code.
