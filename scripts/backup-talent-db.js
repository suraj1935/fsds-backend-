/**
 * Backup script for FSDS Talent Intelligence SQLite Database.
 * Uses SQLite's VACUUM INTO command to generate an atomic, consistent copy.
 * Strictly refuses to overwrite any existing file.
 */

const fs = require("fs");
const path = require("path");
const { openDatabase, getDefaultDbPath } = require("../server/talent/db/connection");

function formatTimestamp(d = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  const year = d.getUTCFullYear();
  const month = pad(d.getUTCMonth() + 1);
  const day = pad(d.getUTCDate());
  const hours = pad(d.getUTCHours());
  const mins = pad(d.getUTCMinutes());
  const secs = pad(d.getUTCSeconds());
  return `${year}${month}${day}_${hours}${mins}${secs}`;
}

function backupDatabase({
  dbPath = getDefaultDbPath(),
  backupDir = path.join(path.dirname(getDefaultDbPath()), "backups"),
  timestamp = formatTimestamp(),
  customFilename = null,
} = {}) {
  if (!fs.existsSync(dbPath)) {
    throw new Error(`Source database file does not exist at "${dbPath}".`);
  }

  if (!fs.existsSync(backupDir)) {
    fs.mkdirSync(backupDir, { recursive: true });
  }

  const filename = customFilename || `talent_backup_${timestamp}.sqlite`;
  const targetPath = path.resolve(backupDir, filename);

  if (fs.existsSync(targetPath)) {
    throw new Error(`Backup file already exists at "${targetPath}". Refusing to overwrite.`);
  }

  const db = openDatabase(dbPath);
  try {
    // SQLite VACUUM INTO requires forward slashes; single quotes must be escaped as ''.
    const normalizedTarget = targetPath.replace(/\\/g, "/").replace(/'/g, "''");
    db.exec(`VACUUM INTO '${normalizedTarget}';`);
  } finally {
    db.close();
  }

  if (!fs.existsSync(targetPath)) {
    throw new Error(`Backup execution failed: file was not created at "${targetPath}".`);
  }

  const stats = fs.statSync(targetPath);
  return {
    success: true,
    targetPath,
    fileSizeBytes: stats.size,
  };
}

// CLI execution
if (require.main === module) {
  try {
    const res = backupDatabase();
    console.log(`Backup completed successfully: ${res.targetPath} (${res.fileSizeBytes} bytes)`);
    process.exit(0);
  } catch (err) {
    console.error(`Backup failed: ${err.message}`);
    process.exit(1);
  }
}

module.exports = {
  formatTimestamp,
  backupDatabase,
};
