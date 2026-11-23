const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const os = require("os");

const { openDatabase } = require("../../server/talent/db/connection");
const { runMigrations, getMigrationsDir } = require("../../server/talent/db/migrator");

test("Migrations - Fresh Database Run", () => {
  const db = openDatabase(":memory:");
  const applied = runMigrations(db);

  assert.ok(Array.isArray(applied));
  assert.ok(applied.length >= 1);
  assert.equal(applied[0].version, 1);
  assert.equal(applied[0].name, "001_init.sql");

  // Verify schema_version table
  const rows = db.prepare("SELECT * FROM schema_version;").all();
  assert.equal(rows.length, applied.length);
  assert.equal(Number(rows[0].version), 1);
});

test("Migrations - Idempotent Second Run Changes Nothing", () => {
  const db = openDatabase(":memory:");
  const run1 = runMigrations(db);
  assert.ok(run1.length >= 1);

  // Second run on same DB
  const run2 = runMigrations(db);
  assert.deepEqual(run2, [], "Second migration run must apply 0 migrations");

  // Total applied versions in DB should remain unchanged
  const rows = db.prepare("SELECT * FROM schema_version;").all();
  assert.equal(rows.length, run1.length);
});

test("Migrations - Error on Invalid Filename Format", () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "migration_invalid_"));
  try {
    fs.writeFileSync(path.join(tempDir, "invalid_filename.sql"), "SELECT 1;");
    const db = openDatabase(":memory:");

    assert.throws(() => {
      runMigrations(db, tempDir);
    }, /Invalid migration filename format/i);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test("Migrations - Error on Duplicate Migration Version", () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "migration_duplicate_"));
  try {
    fs.writeFileSync(path.join(tempDir, "001_first.sql"), "CREATE TABLE t1 (id INT);");
    fs.writeFileSync(path.join(tempDir, "001_second.sql"), "CREATE TABLE t2 (id INT);");
    const db = openDatabase(":memory:");

    assert.throws(() => {
      runMigrations(db, tempDir);
    }, /Duplicate migration version detected/i);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
