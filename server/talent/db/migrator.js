/**
 * Numbered SQL Migration Runner.
 * Applies missing migrations in numerical order, each in an atomic transaction.
 * Completely idempotent: running multiple times applies nothing if already up-to-date.
 */

const fs = require("fs");
const path = require("path");

function getMigrationsDir() {
  return path.join(__dirname, "migrations");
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

  // Read applied versions
  const rows = db.prepare("SELECT version FROM schema_version ORDER BY version ASC;").all();
  const appliedVersions = new Set(rows.map((r) => Number(r.version)));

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

  // Check for duplicate versions
  const versionMap = new Set();
  for (const m of files) {
    if (versionMap.has(m.version)) {
      throw new Error(`Duplicate migration version detected: ${m.version} (${m.name})`);
    }
    versionMap.add(m.version);
  }

  const newlyApplied = [];

  for (const migration of files) {
    if (appliedVersions.has(migration.version)) {
      continue;
    }

    const sql = fs.readFileSync(migration.filePath, "utf8");
    const now = new Date().toISOString();

    db.exec("BEGIN IMMEDIATE;");
    try {
      db.exec(sql);
      const stmt = db.prepare(
        "INSERT INTO schema_version (version, name, applied_at) VALUES (?, ?, ?);"
      );
      stmt.run(migration.version, migration.name, now);
      db.exec("COMMIT;");
      newlyApplied.push({ version: migration.version, name: migration.name, appliedAt: now });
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
};
