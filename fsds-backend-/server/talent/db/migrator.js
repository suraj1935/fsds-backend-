/**
 * Numbered SQL Migration Runner.
 * Applies missing migrations in numerical order, each in an atomic transaction.
 * Completely idempotent: running multiple times applies nothing if already up-to-date.
 *
 * Integrity guarantees:
 *  - Each migration file's SHA-256 is recorded on first apply.
 *  - On subsequent runs, the stored checksum is compared against the file on disk.
 *    If the file is missing or its content has changed, an error is thrown.
 *  - Applied version numbers must be contiguous (no gaps allowed).
 */

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

function getMigrationsDir() {
  return path.join(__dirname, "migrations");
}

/** Compute SHA-256 hex digest of a string, normalising CRLF to LF. */
function sha256(content) {
  const normalised = typeof content === "string" ? content.replace(/\r\n/g, "\n") : content;
  return crypto.createHash("sha256").update(normalised).digest("hex");
}

/**
 * Bootstrap: add the `checksum` column to schema_version if it doesn't exist yet.
 * This is a one-time, idempotent ALTER TABLE so existing databases are upgraded safely.
 */
function ensureChecksumColumn(db) {
  const cols = db.prepare("PRAGMA table_info(schema_version);").all();
  const hasChecksum = cols.some((c) => c.name === "checksum");
  if (!hasChecksum) {
    db.exec("ALTER TABLE schema_version ADD COLUMN checksum TEXT NOT NULL DEFAULT '';");
  }
}

function runMigrations(db, migrationsDir = getMigrationsDir()) {
  // Ensure schema_version table exists
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_version (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);

  // Bootstrap checksum column (idempotent ALTER TABLE if missing).
  ensureChecksumColumn(db);

  // Read applied versions and checksums
  const rows = db.prepare("SELECT version, name, checksum FROM schema_version ORDER BY version ASC;").all();
  const appliedMap = new Map(rows.map((r) => [Number(r.version), { name: r.name, checksum: r.checksum || "" }]));

  // Read all .sql files in migrations directory
  if (!fs.existsSync(migrationsDir)) {
    return [];
  }

  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith(".sql"))
    .map((filename) => {
      const match = /^(\d+)_(.+)\.sql$/.exec(filename);
      if (!match) {
        throw new Error(`Invalid migration filename format: "${filename}". Must match "001_name.sql".`);
      }
      return {
        version: Number(match[1]),
        name: filename,
        filePath: path.join(migrationsDir, filename),
      };
    })
    .sort((a, b) => a.version - b.version);

  // Check for duplicate versions among files on disk
  const versionSet = new Set();
  for (const m of files) {
    if (versionSet.has(m.version)) {
      throw new Error(`Duplicate migration version detected: ${m.version} (${m.name})`);
    }
    versionSet.add(m.version);
  }

  // Check integrity of already-applied migrations: file must exist and checksum must match.
  for (const [version, applied] of appliedMap) {
    // Find the corresponding file on disk
    const fileEntry = files.find((f) => f.version === version);
    if (!fileEntry) {
      throw new Error(
        `Applied migration version ${version} ("${applied.name}") is missing from disk. ` +
        `Never delete migration files after they have been applied.`
      );
    }
    if (!fs.existsSync(fileEntry.filePath)) {
      throw new Error(
        `Applied migration file "${fileEntry.filePath}" no longer exists on disk.`
      );
    }
    const content = fs.readFileSync(fileEntry.filePath, "utf8");
    const currentChecksum = sha256(content);
    if (applied.checksum && applied.checksum !== currentChecksum) {
      throw new Error(
        `Migration ${fileEntry.name} has been modified after it was applied. ` +
        `Stored checksum: ${applied.checksum}. Current checksum: ${currentChecksum}.`
      );
    }
  }

  // Check for version gaps in applied set.
  // Applied versions must be a contiguous prefix: [1, 2, 3, ...N] with no gaps.
  const appliedVersions = [...appliedMap.keys()].sort((a, b) => a - b);
  for (let i = 0; i < appliedVersions.length; i++) {
    if (appliedVersions[i] !== i + 1) {
      throw new Error(
        `Version gap detected in applied migrations. Expected version ${i + 1} but found ${appliedVersions[i]}.`
      );
    }
  }

  const newlyApplied = [];

  for (const migration of files) {
    if (appliedMap.has(migration.version)) {
      continue;
    }

    const content = fs.readFileSync(migration.filePath, "utf8");
    const checksum = sha256(content);
    const now = new Date().toISOString();

    db.exec("BEGIN IMMEDIATE;");
    try {
      db.exec(content);
      const stmt = db.prepare(
        "INSERT INTO schema_version (version, name, applied_at, checksum) VALUES (?, ?, ?, ?);"
      );
      stmt.run(migration.version, migration.name, now, checksum);
      db.exec("COMMIT;");
      newlyApplied.push({ version: migration.version, name: migration.name, appliedAt: now, checksum });
    } catch (err) {
      try {
        db.exec("ROLLBACK;");
      } catch {
        /* ignore rollback error */
      }
      throw new Error(`Migration ${migration.name} failed: ${err.message}`);
    }
  }

  return newlyApplied;
}

module.exports = {
  getMigrationsDir,
  runMigrations,
  sha256,
};
