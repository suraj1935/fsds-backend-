const test = require("node:test");
const assert = require("node:assert/strict");

const { openDatabase } = require("../../server/talent/db/connection");
const { runMigrations } = require("../../server/talent/db/migrator");

test("AuditLog Triggers - Enforce Append-Only Immutability", () => {
  const db = openDatabase(":memory:");
  runMigrations(db);

  const entryId = "audit-immutable-test";
  const now = new Date().toISOString();

  // 1. Initial Insert (Permitted)
  db.prepare(`
    INSERT INTO audit_log (id, entity_type, entity_id, action, changes, actor, timestamp)
    VALUES (?, ?, ?, ?, ?, ?, ?);
  `).run(entryId, "Candidate", "cand-123", "create", JSON.stringify({ name: "Initial" }), "system", now);

  const row = db.prepare("SELECT * FROM audit_log WHERE id = ?;").get(entryId);
  assert.ok(row);
  assert.equal(row.action, "create");

  // 2. Direct UPDATE Attempt (Blocked by Trigger)
  assert.throws(() => {
    db.prepare("UPDATE audit_log SET action = 'tampered' WHERE id = ?;").run(entryId);
  }, /AuditLog is append-only: updates are strictly forbidden/i);

  // Verify row was NOT mutated
  const afterUpdateAttempt = db.prepare("SELECT * FROM audit_log WHERE id = ?;").get(entryId);
  assert.equal(afterUpdateAttempt.action, "create");

  // 3. Direct DELETE Attempt (Blocked by Trigger)
  assert.throws(() => {
    db.prepare("DELETE FROM audit_log WHERE id = ?;").run(entryId);
  }, /AuditLog is append-only: deletions are strictly forbidden/i);

  // Verify row was NOT deleted
  const afterDeleteAttempt = db.prepare("SELECT * FROM audit_log WHERE id = ?;").get(entryId);
  assert.ok(afterDeleteAttempt);
  assert.equal(afterDeleteAttempt.id, entryId);
});
