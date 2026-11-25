#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { isInsideRealDir } = require("./talent-demo");
const { runImportLocal } = require("./talent-import-local");
const { ExtractorQueue } = require("../server/talent/extraction/extractorQueue");

const REPO_ROOT = path.resolve(__dirname, "..");
const DEFAULT_SOURCE_DIR = path.join(REPO_ROOT, "local-samples", "real-resumes");
const DEFAULT_DB_PATH = path.join(REPO_ROOT, "data", "real", "talent-real.db");
const DEFAULT_MANAGED_DIR = path.join(REPO_ROOT, "data", "real", "managed");
const SUPPORTED_EXTS = new Set([".pdf", ".docx", ".doc", ".txt", ".rtf"]);

function isFakeLookingEmail(email) {
  const lower = String(email || "").toLowerCase();
  return (
    lower.endsWith("@example.com") ||
    lower.endsWith("@example.org") ||
    lower.endsWith("@example.net") ||
    /@test\./i.test(lower) ||
    /^(?:sample|test|demo|fake)\d*@/i.test(lower)
  );
}

function isFakeLookingPhone(phone) {
  const digits = String(phone || "").replace(/\D/g, "");
  if (digits.length < 7) return true;
  if (/00000/.test(digits)) return true;
  if (/^(\d)\1+$/.test(digits)) return true;
  if (digits.includes("123456")) return true;
  return false;
}

async function precheckRealResumes(sourceDir) {
  if (!fs.existsSync(sourceDir)) {
    return { ok: false, error: `Source folder not found: ${sourceDir}` };
  }
  const entries = fs.readdirSync(sourceDir, { withFileTypes: true });
  const files = entries
    .filter((e) => e.isFile() && SUPPORTED_EXTS.has(path.extname(e.name).toLowerCase()))
    .map((e) => path.join(sourceDir, e.name));

  let readableCount = 0;
  let realContactCount = 0;
  const queue = new ExtractorQueue({ concurrency: 1 });

  for (const filePath of files) {
    let text = "";
    try {
      const ext = path.extname(filePath).toLowerCase();
      if (ext === ".txt") {
        text = fs.readFileSync(filePath, "utf8");
      } else if (ext === ".pdf" || ext === ".docx" || ext === ".doc") {
        const mimeType =
          ext === ".pdf"
            ? "application/pdf"
            : ext === ".docx"
            ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
            : "application/msword";
        const res = await queue.runTask({
          filePath,
          mimeType,
          originalName: path.basename(filePath),
        });
        text = res && res.text ? res.text : "";
      }
    } catch {
      text = "";
    }

    if (text && text.trim().length > 0) {
      readableCount++;
      const emails = text.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g) || [];
      const phones = text.match(/(?:\+?\d{1,3}[\s.-]?)?\(?\d{2,5}\)?[\s.-]?\d{3,5}[\s.-]?\d{3,6}/g) || [];
      const hasRealEmail = emails.some((e) => !isFakeLookingEmail(e));
      const hasRealPhone = phones.some((p) => !isFakeLookingPhone(p));
      if (hasRealEmail || hasRealPhone) {
        realContactCount++;
      }
    }
  }

  return {
    ok: true,
    totalFiles: files.length,
    readableCount,
    realContactCount,
  };
}

function parseArgs(argv) {
  let dir = DEFAULT_SOURCE_DIR;
  let dbPath = DEFAULT_DB_PATH;
  let managedDir = DEFAULT_MANAGED_DIR;
  let yes = false;

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--yes") yes = true;
    else if (a.startsWith("--dir=")) dir = a.slice(6);
    else if (a === "--dir" && i + 1 < argv.length) dir = argv[++i];
    else if (a.startsWith("--db=")) dbPath = a.slice(5);
    else if (a === "--db" && i + 1 < argv.length) dbPath = argv[++i];
    else if (a.startsWith("--managed-dir=")) managedDir = a.slice(14);
    else if (a === "--managed-dir" && i + 1 < argv.length) managedDir = argv[++i];
  }
  return { dir, dbPath, managedDir, yes };
}

async function runRealImportCli(options = {}) {
  const logger = options.logger || console;
  const dir = path.resolve(options.dir || DEFAULT_SOURCE_DIR);
  const dbPath = path.resolve(options.dbPath || DEFAULT_DB_PATH);
  const managedDir = path.resolve(options.managedDir || DEFAULT_MANAGED_DIR);
  const yes = Boolean(options.yes);

  if (!isInsideRealDir(dbPath)) {
    const msg = `Refused: real resume import database "${dbPath}" must be inside data/real/.`;
    logger.error(msg);
    return { ok: false, error: msg };
  }

  const check = await precheckRealResumes(dir);
  if (!check.ok) {
    logger.error(check.error);
    return check;
  }

  logger.log(`Pre-check on "${dir}":`);
  logger.log(`  Files found: ${check.totalFiles}`);
  logger.log(`  Readable files: ${check.readableCount}`);
  logger.log(`  Files with real-looking email or phone: ${check.realContactCount}`);

  if (check.realContactCount > 0) {
    logger.log(
      "WARNING: Real-looking email addresses or phone numbers were detected in the files. Keep data/real/ local and never share it outside the team."
    );
  }

  if (!yes) {
    logger.log("Dry run complete (no files imported). Pass --yes to confirm import into data/real/talent-real.db.");
    return { ok: true, dryRun: true, precheck: check };
  }

  const importRes = await runImportLocal(
    {
      folder: dir,
      dbPath,
      managedDir,
      commit: true,
      createDb: true,
    },
    { logger }
  );
  return { ok: true, dryRun: false, precheck: check, importRes };
}

if (require.main === module) {
  runRealImportCli(parseArgs(process.argv.slice(2)))
    .then((res) => {
      if (!res.ok) process.exit(1);
    })
    .catch((err) => {
      console.error(err && err.message ? err.message : String(err));
      process.exit(1);
    });
}

module.exports = {
  isFakeLookingEmail,
  isFakeLookingPhone,
  precheckRealResumes,
  runRealImportCli,
};
