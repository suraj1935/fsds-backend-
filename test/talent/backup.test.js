const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const os = require("os");

const { openDatabase } = require("../../server/talent/db/connection");
const { runMigrations } = require("../../server/talent/db/migrator");
const { backupDatabase } = require("../../scripts/backup-talent-db");

test("Database Backup - VACUUM INTO to Isolated Temp Folder", () => {
  const tempBase = fs.mkdtempSync(path.join(os.tmpdir(), "talent_backup_test_"));
  const sourceDbPath = path.join(tempBase, "source.sqlite");
  const backupDir = path.join(tempBase, "backups");

  try {
    // 1. Create and populate source database
    const db = openDatabase(sourceDbPath);
    runMigrations(db);

    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO candidates (
        id, name, email, normalized_email, phone, normalized_phone,
        current_title, experience_years, location, status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);
    `).run(
      "cand-backup-test",
      "Backup Verification User",
      "backup@example.com",
      "backup@example.com",
      "9876543210",
      "+919876543210",
      "Engineer",
      4.0,
      "Bengaluru",
      "active",
      now,
      now
    );
    db.close();

    // 2. Perform backup
    const backupResult = backupDatabase({
      dbPath: sourceDbPath,
      backupDir,
      customFilename: "snapshot_1.sqlite",
    });

    assert.equal(backupResult.success, true);
    assert.ok(fs.existsSync(backupResult.targetPath));
    assert.ok(backupResult.fileSizeBytes > 0);

    // 3. Verify backup database integrity and content
    const backupDb = openDatabase(backupResult.targetPath);
    const row = backupDb.prepare("SELECT * FROM candidates WHERE id = ?;").get("cand-backup-test");
    assert.ok(row);
    assert.equal(row.name, "Backup Verification User");
    backupDb.close();

    // 4. Refuse overwrite test: running with identical target must fail
    assert.throws(() => {
      backupDatabase({
        dbPath: sourceDbPath,
        backupDir,
        customFilename: "snapshot_1.sqlite", // Already exists!
      });
    }, /Refusing to overwrite/i);
  } finally {
    fs.rmSync(tempBase, { recursive: true, force: true });
  }
});

test("Database Backup - VACUUM INTO with Apostrophe in Target Path", () => {
  const tempBase = fs.mkdtempSync(path.join(os.tmpdir(), "talent's_backup_test_"));
  const sourceDbPath = path.join(tempBase, "source.sqlite");
  const backupDir = path.join(tempBase, "user's backups");

  try {
    const db = openDatabase(sourceDbPath);
    runMigrations(db);

    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO candidates (
        id, name, email, normalized_email, phone, normalized_phone,
        current_title, experience_years, location, status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);
    `).run(
      "cand-apostrophe-test",
      "O'Connor Candidate",
      "oconnor@example.com",
      "oconnor@example.com",
      "9876543210",
      "+919876543210",
      "Architect",
      6.0,
      "Bengaluru",
      "active",
      now,
      now
    );
    db.close();

    const backupResult = backupDatabase({
      dbPath: sourceDbPath,
      backupDir,
      customFilename: "candidate's_snapshot.sqlite",
    });

    assert.equal(backupResult.success, true);
    assert.ok(fs.existsSync(backupResult.targetPath));
    assert.ok(backupResult.fileSizeBytes > 0);

    const backupDb = openDatabase(backupResult.targetPath);
    const row = backupDb.prepare("SELECT * FROM candidates WHERE id = ?;").get("cand-apostrophe-test");
    assert.ok(row);
    assert.equal(row.name, "O'Connor Candidate");
    backupDb.close();
  } finally {
    fs.rmSync(tempBase, { recursive: true, force: true });
  }
});
