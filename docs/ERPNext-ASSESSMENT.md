# ERPNext Assessment for AM

## What the upstream project provides

ERPNext is a broad open-source ERP built on the Frappe Framework. The upstream README describes accounting, order management, stock, purchasing/sales, asset management, projects, and other business workflows. The codebase includes dedicated areas such as accounting, stock, buying, selling, accounts, setup, and tests.

The project README describes Frappe as the full-stack Python/JavaScript framework providing authentication, database abstraction, and REST APIs. Production/self-hosted setup is based on Frappe Bench and supported deployment methods such as Docker; it is not a standalone Android package.

## Fit for AM

| Requirement | ERPNext fit | AM decision |
|---|---|---|
| Accounting and financial reports | Strong | Study workflows and accounting rules; validate localization |
| Inventory, warehouses, stock movements | Strong | Reuse concepts and mappings |
| Sales, invoices, POS | Strong | Evaluate POS flows and offline limitations |
| Purchasing and landed costs | Available in ERPNext workflows | Map into AM cost accounting |
| Multiple users and roles | Server-side framework capability | Rebuild/enforce permissions in AM clients and replication |
| Offline-first operation on every phone | Not provided as a multi-master local database | Build AM local database and sync engine |
| Full encrypted replica on each device | Not provided | Build AM key and replica architecture |
| Peer-to-peer sync without persistent cloud storage | Not provided | Build separate AM transport/rendezvous |
| Android APK | Not provided as a native offline app | Build a separate Android client |

## Version and deployment caution

The imported submodule currently pins ERPNext's develop branch commit 178577346e9ddae8ac18025dcc656febf8aeac91. The inspected pyproject.toml at that upstream revision declares Python >=3.14 and a Frappe dependency range >=17.0.0-dev,<18.0.0. This is a development-track dependency declaration, not a production compatibility recommendation.

Before any attempt to run ERPNext, choose a supported stable ERPNext/Frappe release pair and follow that release's installation requirements. Do not base a production deployment on the moving develop branch.

## Recommendation

Do not attempt to turn the entire ERPNext server into an APK or replicate its internal MariaDB database among phones. Build AM as a local-first product with a versioned domain model, immutable accounting/stock operations, encrypted per-device replicas, and a peer replication layer. Use ERPNext as a functional and accounting reference, and evaluate selective integrations only after the AM domain model is stable.

## References

- ERPNext upstream: https://github.com/frappe/erpnext
- ERPNext documentation: https://docs.frappe.io/erpnext
- Frappe Framework: https://github.com/frappe/frappe
- Frappe Docker: https://github.com/frappe/frappe_docker
