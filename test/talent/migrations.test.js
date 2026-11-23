const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const os = require("os");

const { openDatabase } = require("../../server/talent/db/connection");
const { runMigrations, getMigrationsDir, sha256 } = require("../../server/talent/db/migrator");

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

test("Migrations - Error on Tampered Migration File Checksum", () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "migration_tamper_"));
  try {
    const file1 = path.join(tempDir, "001_initial.sql");
    fs.writeFileSync(file1, "CREATE TABLE t1 (id INT);");
    const db = openDatabase(":memory:");

    runMigrations(db, tempDir);

    // Modify file content after apply
    fs.writeFileSync(file1, "CREATE TABLE t1 (id INT, modified INT);");

    assert.throws(() => {
      runMigrations(db, tempDir);
    }, /modified after it was applied/i);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test("Migrations - Error on Missing Migration File After Apply", () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "migration_missing_"));
  try {
    const file1 = path.join(tempDir, "001_initial.sql");
    fs.writeFileSync(file1, "CREATE TABLE t1 (id INT);");
    const db = openDatabase(":memory:");

    runMigrations(db, tempDir);

    // Delete applied file
    fs.unlinkSync(file1);

    assert.throws(() => {
      runMigrations(db, tempDir);
    }, /missing from disk/i);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test("Migrations - Error on Version Gap in Applied Migrations", () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "migration_gap_"));
  try {
    fs.writeFileSync(path.join(tempDir, "001_first.sql"), "CREATE TABLE t1 (id INT);");
    fs.writeFileSync(path.join(tempDir, "002_second.sql"), "CREATE TABLE t2 (id INT);");
    fs.writeFileSync(path.join(tempDir, "003_third.sql"), "CREATE TABLE t3 (id INT);");
    const db = openDatabase(":memory:");

    // Manually create schema_version with a gap: versions 1 and 3, missing 2
    db.exec(`
      CREATE TABLE schema_version (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at TEXT NOT NULL,
        checksum TEXT NOT NULL DEFAULT ''
      );
      INSERT INTO schema_version (version, name, applied_at, checksum) VALUES
        (1, '001_first.sql', '2026-01-01T00:00:00Z', ''),
        (3, '003_third.sql', '2026-01-01T00:00:00Z', '');
    `);

    assert.throws(() => {
      runMigrations(db, tempDir);
    }, /Version gap detected/i);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test("Migrations - CRLF and LF Produce Identical Checksums", () => {
  const lfSql = "-- 001 migration\nCREATE TABLE t1 (\n  id INT PRIMARY KEY\n);\n";
  const crlfSql = "-- 001 migration\r\nCREATE TABLE t1 (\r\n  id INT PRIMARY KEY\r\n);\r\n";

  const lfHash = sha256(lfSql);
  const crlfHash = sha256(crlfSql);

  assert.equal(lfHash, crlfHash, "CRLF and LF versions must produce the exact same SHA-256 hash");

  // Also test end-to-end: apply LF migration, then second run with CRLF content on disk does not throw
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "migration_crlf_"));
  try {
    const file1 = path.join(tempDir, "001_crlf_test.sql");
    fs.writeFileSync(file1, lfSql, "utf8");
    const db = openDatabase(":memory:");

    const run1 = runMigrations(db, tempDir);
    assert.equal(run1.length, 1);

    // Overwrite file with CRLF line endings
    fs.writeFileSync(file1, crlfSql, "utf8");

    // Second run should recognize matching checksum and not throw tampered error
    const run2 = runMigrations(db, tempDir);
    assert.deepEqual(run2, [], "Second run with CRLF line endings must succeed idempotently");
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test("File-Based Database - WAL Mode, Foreign Keys, and Data Persistence", () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "talent_filedb_test_"));
  const dbPath = path.join(tempDir, "test_file.sqlite");

  try {
    // 1. Open file database and run migrations
    const db1 = openDatabase(dbPath);
    runMigrations(db1);

    // Check WAL mode
    const jm = db1.prepare("PRAGMA journal_mode;").get();
    assert.equal(jm.journal_mode.toLowerCase(), "wal");

    // Check foreign keys
    const fk = db1.prepare("PRAGMA foreign_keys;").get();
    assert.equal(Number(fk.foreign_keys), 1);

    // Insert a candidate
    const now = new Date().toISOString();
    db1.prepare(`
      INSERT INTO candidates (
        id, name, email, normalized_email, phone, normalized_phone,
        current_title, experience_years, location, status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);
    `).run(
      "cand-persisted-1",
      "Persisted User",
      "persist@example.com",
      "persist@example.com",
      "9876543210",
      "+919876543210",
      "Developer",
      3.0,
      "Bengaluru",
      "active",
      now,
      now
    );

    db1.close();

    // 2. Re-open database from disk and verify persistence
    const db2 = openDatabase(dbPath);
    const row = db2.prepare("SELECT * FROM candidates WHERE id = ?;").get("cand-persisted-1");
    assert.ok(row, "Candidate row must persist across connections");
    assert.equal(row.name, "Persisted User");
    assert.equal(row.normalized_email, "persist@example.com");

    // Check WAL & FK again on re-opened connection
    const jm2 = db2.prepare("PRAGMA journal_mode;").get();
    assert.equal(jm2.journal_mode.toLowerCase(), "wal");
    const fk2 = db2.prepare("PRAGMA foreign_keys;").get();
    assert.equal(Number(fk2.foreign_keys), 1);

    db2.close();
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test("Migrations - 002 Applies Cleanly on File Database at Version 1 with Unchanged 001 Checksum", () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "migration_v1_to_v2_"));
  const tempMigrationsDir = path.join(tempDir, "migrations");
  fs.mkdirSync(tempMigrationsDir, { recursive: true });

  const realMigrationsDir = path.join(__dirname, "..", "..", "server", "talent", "db", "migrations");
  const sql001 = fs.readFileSync(path.join(realMigrationsDir, "001_init.sql"), "utf8");
  const sql002 = fs.readFileSync(path.join(realMigrationsDir, "002_applications.sql"), "utf8");

  // Step 1: Set up migrations dir with ONLY 001
  fs.writeFileSync(path.join(tempMigrationsDir, "001_init.sql"), sql001);

  const dbPath = path.join(tempDir, "talent_upgrade.sqlite");
  const db1 = openDatabase(dbPath);

  const appliedFirst = runMigrations(db1, tempMigrationsDir);
  assert.equal(appliedFirst.length, 1);
  assert.equal(appliedFirst[0].version, 1);

  const v1RowBefore = db1.prepare("SELECT * FROM schema_version WHERE version = 1;").get();
  assert.ok(v1RowBefore);
  const v1ChecksumBefore = v1RowBefore.checksum;
  db1.close();

  // Step 2: Now add 002_applications.sql to migrations dir
  fs.writeFileSync(path.join(tempMigrationsDir, "002_applications.sql"), sql002);

  // Step 3: Re-open DB and run migrations
  const db2 = openDatabase(dbPath);
  const appliedSecond = runMigrations(db2, tempMigrationsDir);
  assert.equal(appliedSecond.length, 1);
  assert.equal(appliedSecond[0].version, 2);

  // Verify version 1 row has unchanged checksum
  const v1RowAfter = db2.prepare("SELECT * FROM schema_version WHERE version = 1;").get();
  assert.equal(v1RowAfter.checksum, v1ChecksumBefore, "001 checksum must remain strictly unchanged after 002 apply");

  // Verify applications table exists and is operational
  const tableCheck = db2.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'applications';").get();
  assert.ok(tableCheck, "applications table must exist after 002 migration");

  // Verify applications unique index on lead_id exists
  const idxCheck = db2.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_applications_lead_id_unique';").get();
  assert.ok(idxCheck, "idx_applications_lead_id_unique index must exist");

  db2.close();
  fs.rmSync(tempDir, { recursive: true, force: true });
});
