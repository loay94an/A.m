# AM — Target Architecture

## Product goal

AM is one application for Android and the web. Users sign in with individual accounts and receive role-based screens and permissions (owner/manager, cashier, inventory clerk, accountant, and configurable staff roles).

The product must:
- Work offline for day-to-day operations.
- Keep a complete encrypted local replica of the business dataset on every enrolled device.
- Synchronize changes between all authorized devices when a network path is available.
- Avoid a permanent cloud database or cloud file store.
- Allow a replacement device to recover from another enrolled device.
- Keep an audit trail and prevent duplicate financial and stock transactions.

## Topology

AM uses peer-to-peer replication. Each enrolled device stores an encrypted local database replica, an append-only operation/change log with globally unique operation IDs, a replication cursor and peer/device identity, and encrypted attachments and backup metadata when attachments are enabled.

The website is a rendezvous/signaling service only. It helps peers discover one another and establish authenticated connections; it must not persist business records. WebRTC data channels can carry end-to-end encrypted replication payloads. A TURN relay may forward encrypted packets when direct connectivity fails. The relay can temporarily handle traffic but must not decrypt or retain business data.

A strict no-cloud-storage design has an important consequence: if no enrolled peer is online and reachable, a new or replacement device cannot download the latest data. Devices must overlap online or connect over the same local network to exchange changes. A signaling-only website cannot provide store-and-forward synchronization while every peer is offline.

## Local-first write and replication model

- Commit each business action to the local database first, in one local transaction.
- Assign each action a UUID/ULID operation ID, device ID, actor ID, logical timestamp, and schema version.
- Queue the committed operation for replication; retry safely until acknowledged by peers.
- Make replication idempotent: receiving the same operation more than once has no additional effect.
- Track per-peer acknowledgements and retain operations until the configured durability policy is met.
- Use domain-aware conflict rules. Never resolve invoice numbering, payments, stock movements, or accounting postings with blind last-write-wins.
- Prefer immutable financial/stock ledger entries and compensating transactions over editing or deleting posted entries.
- Generate human-readable invoice numbers without relying on a single offline counter. Use device/site prefixes or a centrally allocated range with explicit collision protection.
- Provide a sync health screen: last successful peer sync, pending operations, peer availability, and unresolved conflicts.

## Privacy and authorization

A complete replica on each device does not mean every user can read every record.

Use envelope encryption with separated data-domain keys (for example, sales, payroll, purchasing, and finance). Device enrollment provisions only the keys needed by that device's authorized role. The app enforces permissions locally for usability and verifies authorization for every operation during replication. Sensitive fields should be encrypted separately where practical.

Important limitation: revoking a user's access prevents future authorized access and key distribution, but cannot guarantee deletion of information that the user/device already decrypted, copied, photographed, or exported. Device revocation must rotate relevant keys and reject future replication from the revoked device.

## Recovery and backups

- Every enrolled device is a replica, not automatically a guaranteed backup.
- Show replica freshness and warn when only one current copy exists.
- Support encrypted manual export to removable storage and a user-selected second device.
- Test restore from a damaged/lost device regularly.
- Do not delete acknowledged operations until the configured number of independent replicas has confirmed receipt and a backup checkpoint exists.
- A new device must be enrolled by an authorized administrator and restored from a trusted peer using a secure pairing flow.

## Technology direction

- Android: native Kotlin app with an encrypted local database (SQLite/SQLCipher or an equivalent maintained solution), background sync worker, and secure key storage using Android Keystore.
- Web: installable PWA with IndexedDB or a suitable encrypted local store; browser background execution is best-effort and must not be treated as guaranteed.
- Peer transport: WebRTC data channels with authenticated pairing and end-to-end encryption; local-network discovery/transfer can be added as a fallback.
- Rendezvous: minimal signaling service with no business-data persistence. TURN is a packet relay, not a database.
- Shared domain: versioned business entities and immutable event/ledger contracts shared by Android and web clients.

Android and browser databases are not automatically byte-compatible or safely replicated merely because both use SQLite-like storage. Replication must operate on versioned domain operations, not copy database files between devices.

## ERPNext relationship

ERPNext is a full Frappe server-side ERP, not a mobile offline-first multi-master database. Its MariaDB-backed document model and server workflows cannot simply be embedded into each phone and replicated by copying database rows.

AM should therefore implement its own local-first client and replication/domain layer. ERPNext is currently imported as an upstream Git submodule for study and selective reuse/integration. Before shipping a derivative of ERPNext code, review GPL-3.0 obligations and preserve upstream notices. Any future ERPNext integration should be an optional import/export or controlled adapter, not an assumption that ERPNext itself supplies peer replication.

## Delivery gates

1. Architecture and data model review.
2. Authentication, device enrollment, role permissions, and key management.
3. Local database and offline transaction flows.
4. Peer discovery, authenticated transport, idempotent replication.
5. Conflict-safe sales, payment, stock, and accounting ledgers.
6. Restore/recovery and backup verification.
7. Arabic RTL UI and responsive Android/PWA clients.
8. Automated tests including airplane-mode, simultaneous sales, duplicate delivery, device loss, revocation, and schema upgrades.

No production release should be called complete until multi-device and restore tests pass.
