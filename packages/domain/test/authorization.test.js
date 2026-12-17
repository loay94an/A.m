import test from "node:test";
import assert from "node:assert/strict";
import { hasPermission, assertPermission, permissionsForRole } from "../src/authorization.js";
test("AM role permissions are least-privilege by default", () => {
  assert.equal(hasPermission("cashier", "sales.create"), true);
  assert.equal(hasPermission("cashier", "ledger.post"), false);
  assert.equal(hasPermission("inventory", "inventory.adjust"), true);
  assert.equal(hasPermission("inventory", "finance.view"), false);
  assert.equal(hasPermission("accountant", "finance.view"), true);
  assert.equal(hasPermission("staff", "devices.manage"), false);
  assert.equal(hasPermission("owner", "anything.at.all"), true);
});
test("unknown roles and malformed permissions fail closed", () => {
  assert.equal(hasPermission("superuser", "sales.create"), false);
  assert.equal(hasPermission("cashier", ""), false);
  assert.throws(() => assertPermission("cashier", "ledger.post"), { code: "AM_PERMISSION_DENIED" });
  assert.throws(() => permissionsForRole("unknown"), /Unknown/);
});

import { canAccessOperation, filterOperationsForRole, assertOperationAccess } from "../src/authorization.js";
test("operation replication is filtered by the receiving device role", () => {
  const stock = { kind: "inventory.movement" };
  const ledger = { kind: "ledger.posting" };
  const revoke = { kind: "device.revocation" };
  assert.equal(canAccessOperation("cashier", stock), true);
  assert.equal(canAccessOperation("cashier", ledger), false);
  assert.equal(canAccessOperation("accountant", ledger), true);
  assert.equal(canAccessOperation("staff", revoke), true);
  assert.deepEqual(filterOperationsForRole("cashier", [stock, ledger, revoke]), [stock, revoke]);
  assert.throws(() => assertOperationAccess("cashier", ledger), { code: "AM_OPERATION_ACCESS_DENIED" });
});
