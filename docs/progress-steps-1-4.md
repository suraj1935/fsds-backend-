# FSDS Talent Intelligence Foundation, Progress Report, Steps 1 to 4

**Project**: First Soft Digital Solutions (FSDS) Website & Talent Intelligence Architecture  
**Branch**: `talent-foundation`  
**Date**: November 23, 2026  
**Status**: Steps 1 to 4 Completed, Ready for Step 5  

---

## 1. Overview

The FSDS Talent Intelligence and Candidate Matching Architecture (Version 1.0) foundation has completed Steps 1 through 4. The project operates on the dedicated git branch `talent-foundation` within the existing FSDS website codebase.

All foundational layers—from operational rules, architecture design, and domain modeling to a zero-dependency SQLite repository layer—are in place. 29 automated tests run via Node's native test runner (`node --test --test-reporter=spec`) and pass with 100% success in under 350ms. No external npm packages have been added, the `.env` file has never been exposed or modified, and no operations have touched the real data folder or production lead files.

### Git Commits on `talent-foundation`
```
716e9b8 - 716e9b85c18408a280e227d825c9ea081b212f71 - docs: progress report steps 1-4 (2026-11-23 14:08:28 +0530)
1b68c4c - 1b68c4c831489e0eaf55a2e4ed7454f3bdcb6917 - feat(talent): database backup script, spec test runner, and storage documentation (2026-11-23 14:04:13 +0530)
d0fe706 - d0fe7067ca5e2666a1efa1f820c3889b59e97b79 - feat(talent): ITalentRepository with SQLite and in-memory implementations (2026-11-23 14:04:03 +0530)
0bf7ec6 - 0bf7ec6f090fee1344a84788822f7244f758c647 - feat(talent): sqlite connection, migrations, runner, and audit log triggers (2026-11-23 14:03:53 +0530)
04395b5 - 04395b54040d17c404f843ea57925fa47371240e - fix(talent): safer phone normalisation, flexible contact and experience, review reason rule (2026-11-23 13:52:07 +0530)
1ece530 - 1ece5309fe94951a4d6b6aa104b4335171dab437 - docs: progress report steps 1 to 3 (2026-11-23 13:45:47 +0530)
3ab752c - 3ab752c93c1d3fa2d81ec054f838687c3ba07404 - feat(talent): add domain schemas, entity validators, normalizers, and tests (2026-11-23 13:32:36 +0530)
cb4d825 - cb4d825e3eef58f50c8c7443274f7c3b52e131a0 - chore: staging port 3039 (2026-11-23 13:30:01 +0530)
807af4e - 807af4e9bab71f479580a97fef2f485a9660a0a7 - docs: add AGENTS.md, architecture doc, and agent skills (2026-11-23 13:23:44 +0530)
664d599 - 664d599f68fbcc2c6cf08e970ed3dc2799cf9071 - chore: baseline import of FSDS website project (2026-11-23 13:20:39 +0530)
```

---

## 2. Step-by-Step Breakdown (Steps 1 to 4)

### Step 1: Git and Environment Setup
- **What was built**: Initialized git repository in `fsds-website (2)/fsds-website`. Upgraded `engines.node` to `">=22.13"` in `package.json` to guarantee native `node:sqlite` runtime availability. Configured `.gitignore` to protect `.env`, `leads/`, `data/talent/`, and `*.sqlite*` while keeping site content tracked (`data/openings.json`, `data/conversation.json`, etc.).
- **Files Modified**: `.gitignore`, `package.json`.
- **Key Decisions**: Scoped database ignores strictly to `data/talent/` and `*.sqlite*` instead of ignoring the whole `data/` folder.

### Step 2: System Architecture Documentation and Skills
- **What was built**: Established core project guidelines, privacy boundaries, entity relationships, and autonomous agent skills.
- **Files Created**:
  - `AGENTS.md`: Stack definition, privacy constraints (no PII logging, no external API calls for resume text), human-in-the-loop governance.
  - `docs/architecture.md`: Visual ER diagrams and end-to-end data flow from intake to recruiter review.
  - `.agents/skills/add-data-entity/SKILL.md`: Guide for adding new domain entities.
  - `.agents/skills/extract-resume-text/SKILL.md`: Guide for text extraction and scanned PDF detection.
- **Key Decisions**: Explicitly decoupled resume extraction and job opening analysis into separate modules producing standard JSON profiles (`CandidateProfile_v1.0` and `JobRequirementProfile_v1.0`).

### Staging Port Change (Steering Request)
- **What was built**: Reconfigured server default port to 3039 to avoid collisions with other active local servers.
- **Files Modified**: `config.js`, `.env.example`, `README.md`, `Dockerfile`, `package.json`.
- **Key Decisions**: Added cross-platform npm script `"start:stage"` that sets `process.env.PORT = '3039'` before loading server scripts. Verified live HTTP 200 response on `/health` and `/admin`.

### Step 3: Domain Models, Schemas, Normalizers & Post-Review Fixes
- **What was built**: Built strict India-first phone and email normalizers, versioned JSON schemas, entity validators for all 7 entities plus `AuditLogEntry`, and neutral URN schema identifiers.
- **Files Created/Modified**:
  - `server/talent/utils/normalizers.js`: `normalizeEmail` and strict `normalizePhone`.
  - `server/talent/schemas/candidateProfileSchema.js`: Versioned `CandidateProfile_v1.0` schema.
  - `server/talent/schemas/jobRequirementProfileSchema.js`: Versioned `JobRequirementProfile_v1.0` schema.
  - `server/talent/schemas/entitiesSchema.js`: Validators for all 7 entities + `AuditLogEntry`.
  - `test/talent/schemas.test.js`: Table-driven tests for normalizers, flexible contacts, experience bounds, review reasons, and schema required-field agreement.
- **Key Decisions**: Refined `normalizePhone` to never guess; relaxed candidate contact to accept email-only, phone-only, or both; allowed experience bounds to be `null` (unknown) or `0` (no experience); enforced review reasons only for `reject` and `hold`.

### Step 4: Storage & Repository Layer
- **What was built**: Implemented the storage engine using Node's built-in `node:sqlite` (`DatabaseSync`). Created a migration runner with atomic versioning, DDL for all 7 entities + `AuditLog`, database triggers enforcing append-only audit logging, an abstract `ITalentRepository` interface, two full implementations (`SqliteTalentRepository` and `InMemoryTalentRepository`), an atomic multi-row `saveIntakeApplication` transaction method, and an online database backup script (`scripts/backup-talent-db.js`).
- **Files Created/Modified**:
  - `server/talent/db/connection.js`: Connection factory with WAL journal mode and foreign keys enabled.
  - `server/talent/db/migrations/001_init.sql`: DDL for 7 tables, audit log, partial unique indexes, and triggers.
  - `server/talent/db/migrator.js`: Numbered migration runner with transaction isolation and idempotence.
  - `server/talent/repository/ITalentRepository.js`: Repository interface.
  - `server/talent/repository/sqliteTalentRepository.js`: SQLite repository with validation and audit logging.
  - `server/talent/repository/inMemoryTalentRepository.js`: In-memory repository with snapshot rollback.
  - `server/talent/repository/index.js`: Barrel export file.
  - `scripts/backup-talent-db.js`: Atomic `VACUUM INTO` backup script refusing file overwrites.
  - `test/talent/repository.test.js`: Parameterized shared tests run against both SQLite and in-memory repos.
  - `test/talent/migrations.test.js`: Tests for fresh DB run, idempotent second run, and error on invalid/duplicate migrations.
  - `test/talent/auditTrigger.test.js`: Verifies `UPDATE` and `DELETE` on `audit_log` are rejected by triggers.
  - `test/talent/backup.test.js`: Verifies backup creation and overwrite refusal in isolated temp directories.
  - `package.json`: Configured `"test": "node --test --test-reporter=spec test/talent/*.test.js"`.
  - `AGENTS.md` and `docs/architecture.md`: Updated with storage design and operational instructions.

---

## 3. Real Code Excerpts (Directly from Project Files)

### A. Phone Normalization (`server/talent/utils/normalizers.js`)
```javascript
function normalizePhone(phone) {
  if (!phone || typeof phone !== "string") return "";
  const raw = phone.trim();
  if (!raw) return "";

  // 1. Starts with '+'
  if (raw.startsWith("+")) {
    const digits = raw.slice(1).replace(/\D/g, "");
    if (digits.length >= 8 && digits.length <= 15) {
      return "+" + digits;
    }
    return "";
  }

  // 2. Without '+'
  const digits = raw.replace(/\D/g, "");

  // 10-digit Indian mobile starting with 6, 7, 8, 9
  if (/^[6-9]\d{9}$/.test(digits)) {
    return "+91" + digits;
  }

  // 11-digit starting with 0 followed by 6, 7, 8, 9
  if (/^0[6-9]\d{9}$/.test(digits)) {
    return "+91" + digits.slice(1);
  }

  // 12-digit starting with 91 followed by 6, 7, 8, 9
  if (/^91[6-9]\d{9}$/.test(digits)) {
    return "+91" + digits.slice(2);
  }

  // Anything else: do not guess
  return "";
}
```

### B. Candidate Contact Rule (`server/talent/schemas/candidateProfileSchema.js` & `entitiesSchema.js`)
```javascript
  // In candidateProfileSchema.js:
  if (!profile.contact || typeof profile.contact !== "object") {
    errors.push("contact object is required.");
  } else {
    const normEmail = profile.contact.normalizedEmail || normalizeEmail(profile.contact.email);
    const normPhone = profile.contact.normalizedPhone || normalizePhone(profile.contact.phone);
    if (!normEmail && !normPhone) {
      errors.push("contact must include at least one valid normalized email or phone number.");
    }
  }

  // In entitiesSchema.js:
  const hasEmail = Boolean(entity.email && typeof entity.email === "string" && entity.email.trim());
  const hasPhone = Boolean(entity.phone && typeof entity.phone === "string" && entity.phone.trim());
  if (!hasEmail && !hasPhone) {
    errors.push("Candidate must have at least one of email or phone.");
  }

  const hasNormEmail = Boolean(entity.normalizedEmail && typeof entity.normalizedEmail === "string" && entity.normalizedEmail.trim());
  const hasNormPhone = Boolean(entity.normalizedPhone && typeof entity.normalizedPhone === "string" && entity.normalizedPhone.trim());
  if (!hasNormEmail && !hasNormPhone) {
    errors.push("Candidate must have at least one valid normalizedEmail or normalizedPhone.");
  }
```

### C. Job Experience Rule (`server/talent/schemas/jobRequirementProfileSchema.js`)
```javascript
  // minimumExperience: number (>= 0) or null
  if (profile.minimumExperience !== undefined && profile.minimumExperience !== null) {
    if (typeof profile.minimumExperience !== "number" || isNaN(profile.minimumExperience) || profile.minimumExperience < 0) {
      errors.push("minimumExperience must be a non-negative number or null (unknown).");
    }
  }

  // maximumExperience: number (>= 0) or null
  if (profile.maximumExperience !== undefined && profile.maximumExperience !== null) {
    if (typeof profile.maximumExperience !== "number" || isNaN(profile.maximumExperience) || profile.maximumExperience < 0) {
      errors.push("maximumExperience must be a non-negative number or null (unknown).");
    }
  }

  // If both are numbers, max cannot be less than min
  if (
    typeof profile.minimumExperience === "number" &&
    typeof profile.maximumExperience === "number" &&
    profile.maximumExperience < profile.minimumExperience
  ) {
    errors.push("maximumExperience cannot be less than minimumExperience.");
  }
```

### D. Review Reason Rule (`server/talent/schemas/entitiesSchema.js` & `001_init.sql`)
```javascript
  // In entitiesSchema.js: Reason is mandatory for reject and hold
  if (entity.decision === "reject" || entity.decision === "hold") {
    if (!entity.reason || typeof entity.reason !== "string" || !entity.reason.trim()) {
      errors.push(`RecruiterReview reason is mandatory for decision "${entity.decision}" (training label).`);
    }
  }
```
```sql
  -- In 001_init.sql database constraint:
  CONSTRAINT chk_review_reason CHECK (
    (decision NOT IN ('reject', 'hold')) OR
    (reason IS NOT NULL AND trim(reason) != '')
  )
```

### E. The `001_init.sql` Tables and Partial Unique Indexes (`server/talent/db/migrations/001_init.sql`)
```sql
-- 1. Candidates Table
CREATE TABLE IF NOT EXISTS candidates (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT,
  normalized_email TEXT,
  phone TEXT,
  normalized_phone TEXT,
  current_title TEXT,
  experience_years REAL,
  location TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CONSTRAINT chk_candidate_contact CHECK (
    (email IS NOT NULL AND trim(email) != '') OR
    (phone IS NOT NULL AND trim(phone) != '')
  ),
  CONSTRAINT chk_candidate_norm_contact CHECK (
    (normalized_email IS NOT NULL AND trim(normalized_email) != '') OR
    (normalized_phone IS NOT NULL AND trim(normalized_phone) != '')
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_candidates_norm_email
  ON candidates(normalized_email)
  WHERE normalized_email IS NOT NULL AND normalized_email != '';

CREATE UNIQUE INDEX IF NOT EXISTS idx_candidates_norm_phone
  ON candidates(normalized_phone)
  WHERE normalized_phone IS NOT NULL AND normalized_phone != '';

CREATE INDEX IF NOT EXISTS idx_candidates_status ON candidates(status);
CREATE INDEX IF NOT EXISTS idx_candidates_created_at ON candidates(created_at);

-- 2. Resumes Table
CREATE TABLE IF NOT EXISTS resumes (
  id TEXT PRIMARY KEY,
  candidate_id TEXT NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  original_filename TEXT NOT NULL,
  safe_filename TEXT NOT NULL,
  storage_path TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  file_size_bytes INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  extracted_text TEXT,
  extraction_history TEXT NOT NULL DEFAULT '[]',
  processing_status TEXT NOT NULL CHECK(
    processing_status IN ('Uploaded', 'Processing', 'Extracted', 'Review Required', 'Completed', 'Failed')
  ),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_resumes_candidate_id ON resumes(candidate_id);
CREATE INDEX IF NOT EXISTS idx_resumes_sha256 ON resumes(sha256);
CREATE INDEX IF NOT EXISTS idx_resumes_status ON resumes(processing_status);

-- 3. Jobs Table
CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  summary TEXT,
  category TEXT,
  job_type TEXT,
  work_mode TEXT,
  locations TEXT NOT NULL DEFAULT '[]',
  experience_text TEXT,
  minimum_experience REAL,
  maximum_experience REAL,
  skills TEXT NOT NULL DEFAULT '[]',
  mandatory_skills TEXT NOT NULL DEFAULT '[]',
  preferred_skills TEXT NOT NULL DEFAULT '[]',
  education_requirements TEXT NOT NULL DEFAULT '[]',
  certifications TEXT NOT NULL DEFAULT '[]',
  role_responsibilities TEXT NOT NULL DEFAULT '[]',
  job_priority TEXT CHECK(job_priority IS NULL OR job_priority IN ('low', 'medium', 'high', 'urgent')),
  status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open', 'closed', 'draft', 'archived')),
  keywords TEXT NOT NULL DEFAULT '[]',
  last_updated_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_jobs_status ON jobs(status);
CREATE INDEX IF NOT EXISTS idx_jobs_category ON jobs(category);

-- 4. CandidateSkills Table
CREATE TABLE IF NOT EXISTS candidate_skills (
  id TEXT PRIMARY KEY,
  candidate_id TEXT NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  resume_id TEXT REFERENCES resumes(id) ON DELETE SET NULL,
  skill TEXT NOT NULL,
  level_of_evidence TEXT NOT NULL CHECK(
    level_of_evidence IN ('mentioned', 'shown_in_project', 'verified_by_recruiter')
  ),
  source_location TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_candidate_skills_candidate_id ON candidate_skills(candidate_id);
CREATE INDEX IF NOT EXISTS idx_candidate_skills_skill ON candidate_skills(skill);

-- 5. MatchResults Table
CREATE TABLE IF NOT EXISTS match_results (
  id TEXT PRIMARY KEY,
  candidate_id TEXT NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  overall_score REAL NOT NULL CHECK(overall_score >= 0 AND overall_score <= 100),
  score_breakdown TEXT NOT NULL DEFAULT '{}',
  matched_skills TEXT NOT NULL DEFAULT '[]',
  missing_mandatory_skills TEXT NOT NULL DEFAULT '[]',
  evidence TEXT NOT NULL DEFAULT '[]',
  concerns TEXT NOT NULL DEFAULT '[]',
  matcher_version TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_match_results_candidate_id ON match_results(candidate_id);
CREATE INDEX IF NOT EXISTS idx_match_results_job_id ON match_results(job_id);

-- 6. RecruitmentStages Table
CREATE TABLE IF NOT EXISTS recruitment_stages (
  id TEXT PRIMARY KEY,
  candidate_id TEXT NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  job_id TEXT REFERENCES jobs(id) ON DELETE SET NULL,
  stage TEXT NOT NULL CHECK(
    stage IN ('screening', 'shortlisted', 'interview', 'offer', 'joined', 'rejected')
  ),
  notes TEXT,
  created_by TEXT,
  timestamp TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_recruitment_stages_candidate_id ON recruitment_stages(candidate_id);
CREATE INDEX IF NOT EXISTS idx_recruitment_stages_stage ON recruitment_stages(stage);

-- 7. RecruiterReviews Table
CREATE TABLE IF NOT EXISTS recruiter_reviews (
  id TEXT PRIMARY KEY,
  candidate_id TEXT NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  job_id TEXT REFERENCES jobs(id) ON DELETE SET NULL,
  decision TEXT NOT NULL CHECK(decision IN ('shortlist', 'reject', 'hold', 'hire')),
  reason TEXT,
  notes TEXT,
  reviewer_id TEXT NOT NULL,
  timestamp TEXT NOT NULL,
  created_at TEXT NOT NULL,
  CONSTRAINT chk_review_reason CHECK (
    (decision NOT IN ('reject', 'hold')) OR
    (reason IS NOT NULL AND trim(reason) != '')
  )
);

CREATE INDEX IF NOT EXISTS idx_recruiter_reviews_candidate_id ON recruiter_reviews(candidate_id);
CREATE INDEX IF NOT EXISTS idx_recruiter_reviews_decision ON recruiter_reviews(decision);

-- 8. AuditLog Table (Append-Only)
CREATE TABLE IF NOT EXISTS audit_log (
  id TEXT PRIMARY KEY,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  action TEXT NOT NULL,
  changes TEXT,
  actor TEXT NOT NULL,
  timestamp TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_audit_log_entity ON audit_log(entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_audit_log_timestamp ON audit_log(timestamp);
```

### F. AuditLog Immutability Triggers (`server/talent/db/migrations/001_init.sql`)
```sql
CREATE TRIGGER IF NOT EXISTS trg_audit_log_no_update
BEFORE UPDATE ON audit_log
BEGIN
  SELECT RAISE(ABORT, 'AuditLog is append-only: updates are strictly forbidden.');
END;

CREATE TRIGGER IF NOT EXISTS trg_audit_log_no_delete
BEFORE DELETE ON audit_log
BEGIN
  SELECT RAISE(ABORT, 'AuditLog is append-only: deletions are strictly forbidden.');
END;
```

### G. Numbered Migration Runner (`server/talent/db/migrator.js`)
```javascript
function runMigrations(db, migrationsDir = getMigrationsDir()) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_version (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);

  const rows = db.prepare("SELECT version FROM schema_version ORDER BY version ASC;").all();
  const appliedVersions = new Set(rows.map((r) => Number(r.version)));

  if (!fs.existsSync(migrationsDir)) return [];

  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith(".sql"))
    .map((filename) => {
      const match = /^(\d+)_(.+)\.sql$/.exec(filename);
      if (!match) throw new Error(`Invalid migration filename format: "${filename}".`);
      return { version: Number(match[1]), name: filename, filePath: path.join(migrationsDir, filename) };
    })
    .sort((a, b) => a.version - b.version);

  const newlyApplied = [];
  for (const migration of files) {
    if (appliedVersions.has(migration.version)) continue;
    const sql = fs.readFileSync(migration.filePath, "utf8");
    const now = new Date().toISOString();

    db.exec("BEGIN IMMEDIATE;");
    try {
      db.exec(sql);
      db.prepare("INSERT INTO schema_version (version, name, applied_at) VALUES (?, ?, ?);")
        .run(migration.version, migration.name, now);
      db.exec("COMMIT;");
      newlyApplied.push({ version: migration.version, name: migration.name, appliedAt: now });
    } catch (err) {
      try { db.exec("ROLLBACK;"); } catch {}
      throw new Error(`Migration ${migration.name} failed: ${err.message}`);
    }
  }
  return newlyApplied;
}
```

### H. ITalentRepository Method List (`server/talent/repository/ITalentRepository.js`)
```javascript
class ITalentRepository {
  // Candidates
  createCandidate(candidate, actor) { throw new Error("Not implemented"); }
  getCandidateById(id) { throw new Error("Not implemented"); }
  updateCandidate(id, updates, actor) { throw new Error("Not implemented"); }
  listCandidates(filter) { throw new Error("Not implemented"); }
  findCandidateByEmailOrPhone({ email, phone }) { throw new Error("Not implemented"); }

  // Resumes
  createResume(resume, actor) { throw new Error("Not implemented"); }
  getResumeById(id) { throw new Error("Not implemented"); }
  updateResume(id, updates, actor) { throw new Error("Not implemented"); }
  listResumesByCandidateId(candidateId) { throw new Error("Not implemented"); }
  findResumeBySha256(sha256) { throw new Error("Not implemented"); }

  // Jobs
  createJob(job, actor) { throw new Error("Not implemented"); }
  getJobById(id) { throw new Error("Not implemented"); }
  updateJob(id, updates, actor) { throw new Error("Not implemented"); }
  listJobs(filter) { throw new Error("Not implemented"); }

  // CandidateSkills
  createCandidateSkill(skill, actor) { throw new Error("Not implemented"); }
  listCandidateSkills(candidateId) { throw new Error("Not implemented"); }
  deleteCandidateSkill(id, actor) { throw new Error("Not implemented"); }

  // MatchResults
  createMatchResult(matchResult, actor) { throw new Error("Not implemented"); }
  getMatchResultById(id) { throw new Error("Not implemented"); }
  listMatchResultsByCandidateId(candidateId) { throw new Error("Not implemented"); }
  listMatchResultsByJobId(jobId) { throw new Error("Not implemented"); }

  // RecruitmentStages
  createRecruitmentStage(stage, actor) { throw new Error("Not implemented"); }
  listRecruitmentStages(candidateId) { throw new Error("Not implemented"); }

  // RecruiterReviews
  createRecruiterReview(review, actor) { throw new Error("Not implemented"); }
  listRecruiterReviews(candidateId) { throw new Error("Not implemented"); }

  // AuditLog
  createAuditEntry(entry) { throw new Error("Not implemented"); }
  listAuditEntries(filter) { throw new Error("Not implemented"); }

  // Transactions
  withTransaction(workFn) { throw new Error("Not implemented"); }
  saveIntakeApplication(payload) { throw new Error("Not implemented"); }
}
```

### I. Multi-Row Atomic Transaction (`saveIntakeApplication`)
```javascript
  saveIntakeApplication({ candidate, resume, skills = [], stage = null, auditActor = "intake" }) {
    return this.withTransaction((repo) => {
      let savedCandidate;
      const existing = repo.findCandidateByEmailOrPhone({
        email: candidate.email,
        phone: candidate.phone,
      });

      if (existing) {
        savedCandidate = repo.updateCandidate(existing.id, {
          name: candidate.name || existing.name,
          currentTitle: candidate.currentTitle || existing.currentTitle,
          experienceYears: candidate.experienceYears !== undefined ? candidate.experienceYears : existing.experienceYears,
          location: candidate.location || existing.location,
        }, auditActor);
      } else {
        savedCandidate = repo.createCandidate(candidate, auditActor);
      }

      const resumeRecord = repo.createResume({
        ...resume,
        candidateId: savedCandidate.id,
      }, auditActor);

      const savedSkills = [];
      for (const skill of skills) {
        const s = repo.createCandidateSkill({
          ...skill,
          candidateId: savedCandidate.id,
          resumeId: resumeRecord.id,
        }, auditActor);
        savedSkills.push(s);
      }

      let savedStage = null;
      if (stage) {
        savedStage = repo.createRecruitmentStage({
          ...stage,
          candidateId: savedCandidate.id,
        }, auditActor);
      }

      return {
        candidate: savedCandidate,
        resume: resumeRecord,
        skills: savedSkills,
        stage: savedStage,
      };
    });
  }
```

### J. Database Backup Script (`scripts/backup-talent-db.js`)
```javascript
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
    const normalizedTarget = targetPath.replace(/\\/g, "/");
    db.exec(`VACUUM INTO '${normalizedTarget}';`);
  } finally {
    db.close();
  }

  if (!fs.existsSync(targetPath)) {
    throw new Error(`Backup execution failed: file was not created at "${targetPath}".`);
  }
  return { success: true, targetPath, fileSizeBytes: fs.statSync(targetPath).size };
}
```

---

## 4. Full Real Test Output (`npm test`)

```
> website-chatbot@3.0.0 test
> node --test --test-reporter=spec test/talent/*.test.js

✔ AuditLog Triggers - Enforce Append-Only Immutability (14.06ms)
✔ Database Backup - VACUUM INTO to Isolated Temp Folder (80.0641ms)
✔ Migrations - Fresh Database Run (9.2834ms)
✔ Migrations - Idempotent Second Run Changes Nothing (6.9337ms)
✔ Migrations - Error on Invalid Filename Format (7.3084ms)
✔ Migrations - Error on Duplicate Migration Version (6.536ms)
✔ SqliteTalentRepository (node:sqlite :memory:) - Candidate CRUD and Filters (12.5849ms)
✔ SqliteTalentRepository (node:sqlite :memory:) - Duplicate Candidate Lookup by Normalized Email and Phone (3.958ms)
✔ SqliteTalentRepository (node:sqlite :memory:) - Duplicate Unique Constraint Enforcement (4.6362ms)
✔ SqliteTalentRepository (node:sqlite :memory:) - Validation Rejection on Writes (4.598ms)
✔ SqliteTalentRepository (node:sqlite :memory:) - Resumes, Skills, and MatchResults CRUD (6.6091ms)
✔ SqliteTalentRepository (node:sqlite :memory:) - RecruitmentStages and RecruiterReviews (4.2647ms)
✔ SqliteTalentRepository (node:sqlite :memory:) - Multi-Row Transaction Rollback on Failure (4.7205ms)
✔ SqliteTalentRepository (node:sqlite :memory:) - Successful saveIntakeApplication Transaction (4.2278ms)
✔ InMemoryTalentRepository - Candidate CRUD and Filters (1.0364ms)
✔ InMemoryTalentRepository - Duplicate Candidate Lookup by Normalized Email and Phone (0.6005ms)
✔ InMemoryTalentRepository - Duplicate Unique Constraint Enforcement (0.3996ms)
✔ InMemoryTalentRepository - Validation Rejection on Writes (0.5271ms)
✔ InMemoryTalentRepository - Resumes, Skills, and MatchResults CRUD (1.3722ms)
✔ InMemoryTalentRepository - RecruitmentStages and RecruiterReviews (0.4269ms)
✔ InMemoryTalentRepository - Multi-Row Transaction Rollback on Failure (0.6721ms)
✔ InMemoryTalentRepository - Successful saveIntakeApplication Transaction (0.5361ms)
✔ Normalizers - normalizeEmail (3.9482ms)
✔ Normalizers - normalizePhone (Strict Table-Driven Test) (1.015ms)
✔ Neutral Schema $id Identifiers (0.3405ms)
✔ CandidateProfile_v1.0 - Flexible Contact (Email-Only, Phone-Only, Neither) (3.7036ms)
✔ JobRequirementProfile_v1.0 - Experience Bounds (0, Number, Null, experienceText) (0.7384ms)
✔ Schema and Validator Agreement on Required Fields (0.6531ms)
✔ Entity Validators - 1 Accepting and >=2 Rejecting Cases Per Entity (2.4653ms)
ℹ tests 29
ℹ suites 0
ℹ pass 29
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 340.3143
```

---

## 5. Changes Since the Step 3 Progress Report

Following steering feedback after Step 3, the following critical refinements were committed in `04395b5`:
1. **Strict Phone Normalization (Never Guess)**: Removed the permissive rule that added `+` to arbitrary 7-to-15 digit numbers. Enforced strict 8–15 digit international rule for `+` numbers, and strict Indian mobile patterns for non-plus numbers.
2. **Flexible Candidate Contact**: Shifted candidate contact validation to require at least one valid normalized email or normalized phone number, permitting phone-only and email-only candidates.
3. **Experience Bounds Flexibility**: Updated job experience specifications so that `minimumExperience` and `maximumExperience` can be `null` (representing unknown) or `0` (no experience required), with an added `experienceText` field for raw strings.
4. **Conditional Review Rationale**: Updated `RecruiterReview` validation so that `reason` is required only when decision is `"reject"` or `"hold"`, and optional for `"shortlist"` and `"hire"`.
5. **Neutral Schema Identifiers**: Replaced URLs with URN identifiers (`urn:fsds:talent:CandidateProfile:1.0`).

---

## 6. Implementation Decisions Not in Prompts

1. **JSON Column Serialization**: Because SQLite does not have native composite/array types, complex fields (`locations`, `mandatorySkills`, `extractionHistory`, `scoreBreakdown`, `audit.changes`) are stored as JSON text and parsed into objects upon retrieval.
2. **`saveIntakeApplication` Orchestrator Method**: Added a dedicated multi-row transactional method to `ITalentRepository` to coordinate atomic candidate creation/update, resume linkage, skill extraction, and audit log generation within a single transaction.
3. **Programmatic Backup API**: Structured `scripts/backup-talent-db.js` so it can be called programmatically with custom paths (`backupDatabase({ dbPath, backupDir })`) as well as a CLI script, enabling completely hermetic backup tests in isolated temporary folders.

---

## 7. Honest Gaps, Untested Areas & Known Risks

- **Real Database Status**: `data/talent/talent.sqlite` has **not** been created on disk yet. All tests ran against in-memory SQLite instances (`:memory:`) or temporary operating system folders (`os.tmpdir()`).
- **Real Data Folder**: Zero operations have been executed against real lead files in `leads/` or `data/openings.json`.
- **Text Extraction Libraries**: Resume parsing (PDF, DOCX, DOC) is not yet wired up; `pdf-parse`, `mammoth`, and `word-extractor` will be installed in Step 5.
- **Matching Engine**: Matching is currently an abstract interface (`IMatcherEngine`); no TF-IDF calculation or scoring has been run yet (scheduled for Step 6).
- **Migration & Admin API**: No lead records have been migrated to candidates (Step 7), and `/api/admin/talent/` routes are not yet mounted (Step 8).

---

## 8. Next Steps: Steps 5 to 7

1. **Step 5: Resume Intake & Text Extraction Engine**:
   - Install approved packages (`pdf-parse`, `mammoth`, `word-extractor`).
   - Text extraction for PDF, DOCX, and DOC.
   - Detect scanned/blank image-only PDFs and mark status `"Review Required, needs OCR"` without guessing.
   - Candidate deduplication via repository queries (merge on normalized email/phone; file hash match flagged for review).
   - Hook careers form into talent intake inside safe try/catch block.
2. **Step 6: Job Profile Analysis & Baseline Matcher**:
   - Transform `openings.json` into `JobRequirementProfile_v1.0`.
   - Implement baseline TF-IDF + cosine similarity matcher producing `MatchResults`.
3. **Step 7: Safe, Repeatable Migration Script**:
   - Idempotent migration script converting existing leads to candidates and resumes with `--dry-run` flag.
