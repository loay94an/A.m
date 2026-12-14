# AM — Technical Stack Decision (Proposal)

Status: proposed baseline for implementation; validate with a small device-to-device prototype before committing to production dependencies.

## Product delivery model

Use one shared TypeScript application codebase with two delivery targets:
- Installable web app (PWA) for desktop and mobile browsers.
- Android application packaged with Capacitor, using native plugins for secure storage, encrypted SQLite, background work, and peer connectivity where browser APIs are insufficient.

This keeps the screens, Arabic RTL layout, business rules, validation, and most workflows shared. It does not mean the web browser and Android share the same physical database engine; each target uses a storage adapter behind the same domain/repository interfaces.

## Proposed components

| Layer | Proposed technology | Responsibility |
|---|---|---|
| UI and workflows | TypeScript + React | Shared screens, forms, reports, role-aware navigation |
| Web delivery | PWA + IndexedDB | Browser installation and local web data |
| Android delivery | Capacitor Android | APK, native lifecycle and device integration |
| Android local storage | SQLite with SQLCipher or a maintained encrypted SQLite solution | Encrypted durable local replica |
| Web local storage | IndexedDB with application-level authenticated encryption | Encrypted local replica in supported browsers |
| Key protection | Android Keystore; WebCrypto and user/device-bound key wrapping on web | Protect data-encryption keys |
| Peer transport | WebRTC DataChannels | Direct device-to-device change replication |
| Connection setup | Small signaling/rendezvous service | Exchange connection metadata only; no business-data database |
| NAT fallback | TURN relay carrying end-to-end encrypted packets | Forward traffic when direct P2P is unavailable |
| Shared domain | Versioned TypeScript schemas and operation contracts | Consistent validation and sync behavior across targets |

## Why this approach

- One app identity and one user experience across Android and web.
- Shared business rules reduce divergence between cashier, inventory, and accounting screens.
- Local storage is abstracted, allowing Android to use encrypted SQLite and browsers to use IndexedDB.
- WebRTC supports direct peer connections without making a cloud database the source of truth.
- The signaling service can remain stateless with respect to business records.

## Constraints to prototype early

1. WebRTC connectivity between Android devices on different mobile networks, Wi-Fi networks, and restrictive NATs.
2. Whether TURN is required for reliable remote connections and how to operate it without retaining payloads.
3. Android background restrictions: sync is best-effort while the app is backgrounded or force-stopped; WorkManager can retry but cannot guarantee instant synchronization.
4. Browser PWA background execution is also best-effort; a browser may suspend a tab or service worker.
5. IndexedDB encryption and key recovery must be reviewed carefully; browser storage can be cleared by the user or evicted by the browser.
6. SQLCipher/SQLite encryption and Capacitor plugin compatibility must be tested on the target Android versions and ARM devices.
7. Large replicas and attachments need chunked, resumable transfer with integrity verification.
8. A signaling-only service cannot queue updates for a device that was offline; a reachable peer or a user-managed encrypted backup is required for recovery.

## Security requirements

- Never send plaintext business records through signaling endpoints.
- Encrypt replication payloads end-to-end before sending them over WebRTC or TURN.
- Pair devices using short-lived, one-time codes or QR codes and verify device identity.
- Store only wrapped keys in platform secure storage; do not hardcode secrets in the app or repository.
- Separate encryption keys by business-data domain so role restrictions can be enforced cryptographically where appropriate.
- Treat client-side role checks as insufficient by themselves; validate every replicated operation against signed permissions and revocation state.
- Explain that previously exported or decrypted information cannot be remotely clawed back from a device.

## Initial repository layout

The implementation should be introduced incrementally, without replacing upstream ERPNext:

- apps/client — shared React/TypeScript UI and workflows
- apps/android — Capacitor Android wrapper and native plugins
- apps/signaling — minimal WebSocket/WebRTC signaling service, no business-data persistence
- packages/domain — business entities, validation, and versioned event contracts
- packages/storage — common repository interfaces and platform adapters
- packages/sync — operation log, peer protocol, acknowledgements, conflict handling
- packages/security — device identity, key wrapping, encryption, and authorization contracts
- docs — architecture decisions, threat model, data dictionary, and test plans

Do not generate an APK or call the system production-ready until encrypted local storage, two-device sync, offline transaction replay, and recovery tests pass.

## Decision gate

Before implementing the complete app, build a narrow proof of concept: enroll two Android devices, create a test record on one while offline, reconnect them over WebRTC, replicate it exactly once to the other, then restore a third device from a peer. Verify payload encryption and behavior when one device is revoked. If this cannot be made reliable, revisit the transport/topology before adding accounting features.
