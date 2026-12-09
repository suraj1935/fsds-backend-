/**
 * Database connection factory for FSDS Talent Intelligence.
 * Uses Node.js native `node:sqlite` (DatabaseSync).
 */

const fs = require("fs");
const path = require("path");
const { DatabaseSync } = require("node:sqlite");

function getDefaultDbPath() {
  const rootDir = path.resolve(__dirname, "../../..");
  return path.join(rootDir, "data", "talent", "talent.sqlite");
}

function openDatabase(dbPath = getDefaultDbPath()) {
  const isMemory = dbPath === ":memory:";
  if (!isMemory) {
    const dir = path.dirname(dbPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  const db = new DatabaseSync(dbPath);

  // Enable foreign keys
  db.exec("PRAGMA foreign_keys = ON;");

  // WAL mode for file databases (gives concurrent reads and atomic writes)
  if (!isMemory) {
    db.exec("PRAGMA journal_mode = WAL;");
  }

  return db;
}

module.exports = {
  getDefaultDbPath,
  openDatabase,
};
