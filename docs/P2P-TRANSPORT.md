# AM P2P transport prototype

The `@am/sync/peer-channel` package provides a transport adapter for an already-negotiated WebRTC RTCDataChannel.

## Protocol

- Versioned envelope: `am-peer-v1`.
- `hello` / `hello-ack` identify the protocol participant for diagnostics only.
- Operations are serialized as a batch, split into bounded text frames, reassembled, and passed once to `Replica.applyBatch`.
- The receiver acknowledges only after atomic replica application; validation failures return an error acknowledgement.
- Duplicate frame indices are ignored. Incomplete transfers are not applied.
- Batches are limited to 8 MiB. Sender waits for acknowledgement and applies basic RTCDataChannel bufferedAmount backpressure.

## Security and scope limitations

WebRTC data channels use DTLS for in-transit confidentiality and integrity between the negotiated endpoints. This prototype does **not** authenticate the human/device identity behind a peer connection, establish a trusted key exchange, or provide application-level end-to-end encryption independent of WebRTC. The hello message is not authentication. Do not expose this transport to untrusted peers or treat it as production-ready.

No signaling server, TURN deployment, reconnection/resume, persistent transfer journal, replay-window across sessions, or multi-device conflict policy is implemented here. The transport assumes signaling and authenticated peer authorization will be provided by a later layer. Mock-channel tests do not prove connectivity across NATs or on physical Android devices.
