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
