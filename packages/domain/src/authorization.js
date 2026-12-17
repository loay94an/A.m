const ROLE_PERMISSIONS = Object.freeze({
  owner: ["*"],
  manager: ["sales.*", "inventory.*", "purchasing.*", "reports.*", "staff.view", "devices.view", "devices.manage"],
  accountant: ["finance.*", "ledger.*", "reports.financial", "sales.view", "purchasing.view"],
  cashier: ["sales.create", "sales.view.own", "payments.receive", "cash.shift.open", "cash.shift.close", "inventory.view"],
  inventory: ["inventory.view", "inventory.count", "inventory.adjust", "purchasing.receive"],
  staff: ["profile.view", "profile.edit.own"]
});
export const AM_ROLES = Object.freeze(Object.keys(ROLE_PERMISSIONS));
function matches(grant, permission) {
  if (grant === "*") return true;
  if (grant.endsWith(".*")) return permission.startsWith(grant.slice(0, -1));
  return grant === permission;
}
export function hasPermission(role, permission) {
  if (!AM_ROLES.includes(role) || typeof permission !== "string" || !permission.trim()) return false;
  return ROLE_PERMISSIONS[role].some((grant) => matches(grant, permission));
}
export function assertPermission(role, permission) {
  if (!hasPermission(role, permission)) {
    const error = new Error("Permission denied: " + permission);
    error.code = "AM_PERMISSION_DENIED";
    throw error;
  }
}
export function permissionsForRole(role) {
  if (!AM_ROLES.includes(role)) throw new TypeError("Unknown AM role");
  return [...ROLE_PERMISSIONS[role]];
}
export function authorizeOperation({ role, permission, operation }) {
  assertPermission(role, permission);
  if (!operation || typeof operation !== "object") throw new TypeError("A business operation is required");
  return operation;
}

const OPERATION_ROLES = Object.freeze({
  "inventory.movement": ["owner", "manager", "cashier", "inventory"],
  "ledger.posting": ["owner", "accountant"],
  "device.revocation": ["owner", "manager", "accountant", "cashier", "inventory", "staff"]
});
export function canAccessOperation(role, operation) {
  if (!AM_ROLES.includes(role) || !operation || typeof operation.kind !== "string") return false;
  if (role === "owner") return true;
  return (OPERATION_ROLES[operation.kind] ?? []).includes(role);
}
export function assertOperationAccess(role, operation) {
  if (!canAccessOperation(role, operation)) {
    const error = new Error("Role cannot receive operation kind: " + operation?.kind);
    error.code = "AM_OPERATION_ACCESS_DENIED";
    throw error;
  }
}
export function filterOperationsForRole(role, operations) {
  if (!AM_ROLES.includes(role) || !Array.isArray(operations)) throw new TypeError("A valid role and operation list are required");
  return operations.filter((operation) => canAccessOperation(role, operation));
}
