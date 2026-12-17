# AM domain key rotation and replica health

## Domain-separated encryption
AM now has a keyring primitive with separate AES-256-GCM keys for sales, inventory, finance, payroll, and purchasing. Each encrypted record carries a domain name and key version as authenticated additional data. Rotating a domain creates a new current key while retaining old versions so existing records remain readable.

A newly enrolled or re-enrolled device should receive only the domain keys its role is permitted to use. Key exports are raw key material and must only be sent over a mutually confirmed, end-to-end encrypted peer channel. Never log or persist exported raw keys outside the encrypted keyring.

## Revocation and rotation
When a device is revoked, the owner workflow must publish a revocation event to all reachable peers, reject new sessions from that device, and rotate every domain key the device was allowed to access. Offline devices cannot receive the revocation until they reconnect. A revoked device may retain old keys and data it already received; rotation only protects future data encrypted with new keys.

The current keyring is a cryptographic primitive. It does not yet automate role-based key distribution, signed revocation events, or synchronization of keyring versions between peers.

## Replica health and retention
ReplicationTracker counts an operation as replicated only after an active peer acknowledges it. It reports operations with only a local copy, stale peers, and per-peer pending counts. Compaction eligibility requires both the configured number of independent replicas and a verified backup checkpoint.

The tracker never deletes operations. Its state is currently in memory; production must persist encrypted acknowledgement and checkpoint metadata and test recovery after process death. A second peer copy is not automatically an independent backup if both devices can be lost together.
