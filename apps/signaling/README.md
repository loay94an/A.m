# AM ephemeral signaling service

Run with npm --workspace @am/signaling run start. The service relays only WebRTC offer, answer, ICE, and bye messages between at most two devices in a short-lived room identified by the random invitation ID.

- Rooms expire automatically and live only in process memory.
- No business records, operation batches, credentials, or backups are accepted or stored.
- The service enforces a small message limit and basic per-connection rate limit.
- Deploy behind HTTPS/WSS. Do not expose an unencrypted public WebSocket endpoint.
- The random invitation ID is a short-lived room capability. Users must still compare the six-digit pairing code on both physical devices.

The service is a signaling prototype. It does not provide TURN relay credentials, persistent room recovery, distributed rate limiting, abuse monitoring, or production hosting configuration.
