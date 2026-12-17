import test from "node:test";
import assert from "node:assert/strict";
import { ReplicationTracker } from "../src/replication-tracker.js";

test("replica health counts only active peers that acknowledged each operation", () => {
  const tracker = new ReplicationTracker();
  tracker.registerOperation("op-1");
  tracker.registerOperation("op-2");
  tracker.registerPeer("phone-b", { now: 100 });
  tracker.acknowledge("phone-b", ["op-1"], { now: 200 });
  assert.equal(tracker.copiesOf("op-1"), 2);
  assert.equal(tracker.copiesOf("op-2"), 1);
  const health = tracker.health({ now: 300, staleAfterMs: 1000 });
  assert.equal(health.operationsWithOnlyLocalCopy, 1);
  assert.deepEqual(health.pendingByPeer, { "phone-b": 1 });
  assert.equal(health.warnings.length, 1);
});

test("compaction requires a second copy and a verified backup checkpoint", () => {
  const tracker = new ReplicationTracker();
  tracker.registerOperation("op-1");
  tracker.registerPeer("phone-b");
  assert.equal(tracker.canCompact("op-1"), false);
  tracker.acknowledge("phone-b", ["op-1"]);
  assert.equal(tracker.canCompact("op-1"), false);
  tracker.markBackupCheckpoint("backup-1", ["op-1"]);
  assert.equal(tracker.canCompact("op-1"), true);
});

test("revoked peers no longer count as trusted replicas or accept acknowledgements", () => {
  const tracker = new ReplicationTracker();
  tracker.registerOperation("op-1");
  tracker.registerPeer("phone-b");
  tracker.acknowledge("phone-b", ["op-1"]);
  assert.equal(tracker.copiesOf("op-1"), 2);
  assert.equal(tracker.revokePeer("phone-b"), true);
  assert.equal(tracker.copiesOf("op-1"), 1);
  assert.throws(() => tracker.acknowledge("phone-b", ["op-1"]), /revoked/);
  assert.equal(tracker.health().revokedPeerCount, 1);
});
