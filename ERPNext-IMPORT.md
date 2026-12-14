# ERPNext source integration for AM

This repository tracks the upstream ERPNext source as a Git submodule at `erpnext/`.

- Upstream: https://github.com/frappe/erpnext
- Tracked upstream branch: `develop`
- Pinned upstream commit: `178577346e9ddae8ac18025dcc656febf8aeac91`
- ERPNext license: GNU GPL v3. Keep the upstream license, copyright notices, and attribution when modifying or redistributing the source.

## Clone

```bash
git clone --recurse-submodules https://github.com/loay94an/A.m.git
```

If the repository was cloned without submodules:

```bash
git submodule update --init --recursive
```

## Important architecture note

ERPNext is a Frappe server application, not a self-contained Android app or an offline-first multi-master mobile database. The submodule imports the upstream source for evaluation and adaptation; it does not by itself implement AM branding, Android packaging, peer-to-peer replication, local encrypted full-device databases, or conflict-safe offline synchronization. Those require a separate AM integration layer and testing.
