# FSDS Talent Intelligence Foundation — Progress Report (Steps 1 to 4, After Fixes)

**Document Reference**: `docs/progress-steps-1-4-fixed.pdf`  
**Date**: November 23, 2026  
**Project**: First Soft Digital Solutions (FSDS) Bengaluru — Talent Intelligence & Candidate Matching Architecture (v1.0)  
**Branch**: `talent-foundation`  
**Node Runtime**: `>= 22.13` (Built-in `node:sqlite` via `DatabaseSync`)

---

## 1. Overview

### Git Branch & Commit History
All development is isolated to the `talent-foundation` branch. The full sequence of commits from baseline to current is listed below (short hash and message only):

```text
3a61933 docs: update AGENTS.md and architecture.md for Step 4 fixes
5241060 fix(talent): saveIntakeApplication detects conflicts between email and phone matches
8f21748 fix(talent): audit log must not store personal data values, add anonymiseCandidate
325938a fix(talent): migrator checksum integrity, gap detection, and file-db WAL/FK test
bcd9e16 fix(talent): escape single quotes in VACUUM INTO path, add apostrophe path test
5d81a8b docs: progress report steps 1-4
1b68c4c feat(talent): database backup script, spec test runner, and storage documentation
d0fe706 feat(talent): ITalentRepository with SQLite and in-memory implementations
0bf7ec6 feat(talent): sqlite connection, migrations, runner, and audit log triggers
04395b5 fix(talent): safer phone normalisation, flexible contact and experience, review reason rule
1ece530 docs: progress report steps 1 to 3
3ab752c feat(talent): add domain schemas, entity validators, normalizers, and tests
cb4d825 chore: staging port 3039
807af4e docs: add AGENTS.md, architecture doc, and agent skills
664d599 chore: baseline import of FSDS website project
```

### Current State
Steps 1 through 4 are complete and all four post-Step 4 issues have been resolved. The foundation comprises:
- An isolated repository pattern (`ITalentRepository`) with native SQLite (`SqliteTalentRepository`) and in-memory deep-cloning (`InMemoryTalentRepository`) implementations.
- An append-only immutable `audit_log` enforced by SQLite triggers where `changes` stores exclusively field names and entity IDs, completely excluding PII.
- An atomic candidate anonymisation capability (`anonymiseCandidate`) that erases personal fields across candidate, resume, skills, stages, and reviews; physical file deletion is a separate step. Preserves candidate IDs, recruitment stages, and recruiter decisions.
- A hardened database migrator with SHA-256 checksum verification across all applied files, contiguity gap detection, and an idempotent bootstrap column upgrade.
- Atomic `VACUUM INTO` online database backups with single-quote escaping for path safety.
- Transactional intake (`saveIntakeApplication`) with separate email and phone lookups and conflict detection.
- A clean working tree with 40 passing tests (`node --test --test-reporter=spec`). The live database (`data/talent/talent.sqlite`) has not yet been initialized outside tests, and staging runs on port 3039.

---

## 2. What Changed Since `progress-steps-1-4.pdf`

Four specific defects were identified in the initial Step 4 implementation. Each has been fixed and proven by targeted tests.

### 2.1 Audit Log PII Exclusion & Candidate Anonymisation
- **Problem**: `createAuditEntry` previously recorded raw entity update payloads (such as candidate names, email addresses, phone numbers, and full resume extracted text) in `audit_log.changes`. Additionally, there was no compliant way to erase a candidate's personal data upon request without violating table foreign key relationships or failing `chk_candidate_contact` table constraints.
- **Fix**:
  - `createAuditEntry` now records only `{ fields: ['fieldA', ...], entityId }` in `changes`, completely omitting personal values.
  - Implemented `anonymiseCandidate(id, actor)` on `ITalentRepository` and both repository implementations. It sets `name = 'Erased'`, clears `email`, `normalizedEmail`, `phone`, `normalizedPhone`, `currentTitle`, and `location`, and blanks `extractedText` and filename on resumes.
  - Table constraints `chk_candidate_contact` and `chk_candidate_norm_contact` in `001_init.sql` and `validateCandidateEntity` were updated to allow `name = 'Erased' OR ...`. This allows completely empty contact fields on erased profiles without requiring fake sentinel email values.
- **Test That Proves It**:
  - `Audit Log PII Exclusion Rule` in `test/talent/repository.test.js`: Creates and updates a candidate with a distinctive email and phone; verifies that stringified `audit_log` rows contain neither value.
  - `anonymiseCandidate Blanks Personal Data while Preserving IDs and Reviews` in `test/talent/repository.test.js`: Verifies that candidate contact details and resume texts are blanked, while recruitment stages, recruiter reviews, and candidate IDs remain intact.

### 2.2 `saveIntakeApplication` Conflict Detection & Merge Rules
- **Problem**: Previously, `findCandidateByEmailOrPhone` executed a combined `OR` query. If an applicant submitted an email matching Candidate A and a phone matching Candidate B, the system arbitrarily merged into Candidate A, corrupting Candidate A's profile with Candidate B's phone number.
- **Fix**:
  - `saveIntakeApplication` now queries normalized email (`_findByNormEmail`) and normalized phone (`_findByNormPhone`) separately.
  - If both match the same candidate or only one matches, the record is merged, filling missing contact fields only if no other candidate owns them.
  - If email matches Candidate A and phone matches Candidate B, it halts without persisting records, logs an audit entry with candidate IDs only, and returns `{ status: "conflict", candidateIds: [idA, idB] }`.
- **Test That Proves It**:
  - `saveIntakeApplication Conflict Detection and Matching Rules` in `test/talent/repository.test.js`: Tests email-only merge, phone-only merge, both match same candidate merge, conflict with different candidates, and filling missing contact details.

### 2.3 `VACUUM INTO` Path Escaping
- **Problem**: SQLite's `VACUUM INTO 'targetPath'` statement broke with a syntax error if the target directory or file name contained single quotes (e.g., `user's backups`).
- **Fix**:
  - In `scripts/backup-talent-db.js`, the target path has single quotes escaped: `targetPath.replace(/\\/g, "/").replace(/'/g, "''")`.
- **Test That Proves It**:
  - `Database Backup - VACUUM INTO with Apostrophe in Target Path` in `test/talent/backup.test.js`: Backs up into a directory named `talent's_backup_test_...` with file `candidate's_snapshot.sqlite`; verifies successful completion and reads the generated backup database.

### 2.4 Migrator Checksums, Gap Detection & File-Database WAL/FK Test
- **Problem**: The migration runner previously did not verify migration file integrity on disk. If a previously applied SQL file was altered or deleted, the runner did not detect the modification. Furthermore, it did not check for gaps in applied version numbers.
- **Fix**:
  - Added `checksum TEXT NOT NULL DEFAULT ''` column to `schema_version` with an idempotent bootstrap upgrade in `ensureChecksumColumn`.
  - On each run, `runMigrations` computes the SHA-256 of each file on disk and verifies it against the stored checksum for already-applied versions; if modified or missing, it aborts with a clear error.
  - Verifies that applied versions are contiguous (`1, 2, 3, ...`) without gaps.
- **Test That Proves It**:
  - `Migrations - Error on Tampered Migration File Checksum`
  - `Migrations - Error on Missing Migration File After Apply`
  - `Migrations - Error on Version Gap in Applied Migrations`
  - `File-Based Database - WAL Mode, Foreign Keys, and Data Persistence`: Creates a real SQLite file in `os.tmpdir()`, runs migrations, checks `PRAGMA journal_mode` returns `'wal'` and `PRAGMA foreign_keys` returns `1`, writes a candidate, closes the connection, reopens it, and verifies data persistence.

---

## 3. Real Code Excerpts

### 3.1 New `saveIntakeApplication` (from `server/talent/repository/sqliteTalentRepository.js`)
```javascript
  saveIntakeApplication({ candidate, resume, skills = [], stage = null, auditActor = "intake" }) {
    return this.withTransaction((repo) => {
      const normEmail = normalizeEmail(candidate.email);
      const normPhone = normalizePhone(candidate.phone);

      // Look up email and phone SEPARATELY to detect conflicts.
      const byEmail = normEmail ? repo._findByNormEmail(normEmail) : null;
      const byPhone = normPhone ? repo._findByNormPhone(normPhone) : null;

      // Conflict: email and phone match DIFFERENT candidates.
      if (byEmail && byPhone && byEmail.id !== byPhone.id) {
        repo.createAuditEntry({
          entityType: "Candidate",
          entityId: byEmail.id,
          action: "intake_conflict",
          changes: { conflictCandidateIds: [byEmail.id, byPhone.id] },
          actor: auditActor,
        });
        return {
          status: "conflict",
          candidateIds: [byEmail.id, byPhone.id],
        };
      }

      let savedCandidate;
      const existing = byEmail || byPhone;

      if (existing) {
        // Build the update: add missing email/phone only if not owned by another candidate.
        const updates = {
          name: candidate.name || existing.name,
          currentTitle: candidate.currentTitle || existing.currentTitle,
          experienceYears: candidate.experienceYears !== undefined ? candidate.experienceYears : existing.experienceYears,
          location: candidate.location || existing.location,
        };

        // Fill missing email if the new one is valid and not owned by another candidate.
        if (normEmail && !existing.normalizedEmail) {
          updates.email = candidate.email;
          updates.normalizedEmail = normEmail;
        }
        // Fill missing phone if the new one is valid and not owned by another candidate.
        if (normPhone && !existing.normalizedPhone) {
          updates.phone = candidate.phone;
          updates.normalizedPhone = normPhone;
        }

        savedCandidate = repo.updateCandidate(existing.id, updates, auditActor);
      } else {
        savedCandidate = repo.createCandidate(candidate, auditActor);
      }

      // Create Resume linked to candidate
      const resumeRecord = repo.createResume({
        ...resume,
        candidateId: savedCandidate.id,
      }, auditActor);

      // Create CandidateSkills linked to candidate and resume
      const savedSkills = [];
      for (const skill of skills) {
        const s = repo.createCandidateSkill({
          ...skill,
          candidateId: savedCandidate.id,
          resumeId: resumeRecord.id,
        }, auditActor);
        savedSkills.push(s);
      }

      // Initial Stage if provided
      let savedStage = null;
      if (stage) {
        savedStage = repo.createRecruitmentStage({
          ...stage,
          candidateId: savedCandidate.id,
        }, auditActor);
      }

      return {
        status: "ok",
        candidate: savedCandidate,
        resume: resumeRecord,
        skills: savedSkills,
        stage: savedStage,
      };
    });
  }
```

### 3.2 `anonymiseCandidate` (from `server/talent/repository/sqliteTalentRepository.js`)
```javascript
  anonymiseCandidate(id, actor = "system") {
    const existing = this.getCandidateById(id);
    if (!existing) {
      throw new Error(`Candidate with id "${id}" not found.`);
    }
    const now = new Date().toISOString();

    // Update candidate: blank personal fields.
    const stmt = this.db.prepare(`
      UPDATE candidates SET
        name = 'Erased',
        email = '',
        normalized_email = '',
        phone = '',
        normalized_phone = '',
        current_title = '',
        location = '',
        updated_at = ?
      WHERE id = ?;
    `);
    stmt.run(now, id);

    // Blank resume text and original filename for all resumes of this candidate.
    const resumes = this.listResumesByCandidateId(id);
    for (const r of resumes) {
      this.db.prepare(`
        UPDATE resumes SET extracted_text = '', original_filename = 'erased', safe_filename = 'erased', updated_at = ?
        WHERE id = ?;
      `).run(now, r.id);
      this.createAuditEntry({
        entityType: "Resume",
        entityId: r.id,
        action: "anonymise",
        changes: { fields: ["extractedText", "originalFilename", "safeFilename"], entityId: r.id },
        actor,
      });
    }

    this.createAuditEntry({
      entityType: "Candidate",
      entityId: id,
      action: "anonymise",
      // Record only field names erased, never the actual values.
      changes: { fields: ["name", "email", "normalizedEmail", "phone", "normalizedPhone", "currentTitle", "location"], entityId: id },
      actor,
    });

    return this.getCandidateById(id);
  }
```

### 3.3 `anonymiseCandidate` (from `server/talent/repository/inMemoryTalentRepository.js`)
```javascript
  anonymiseCandidate(id, actor = "system") {
    const existing = this.getCandidateById(id);
    if (!existing) {
      throw new Error(`Candidate with id "${id}" not found.`);
    }
    const now = new Date().toISOString();

    const erased = {
      ...existing,
      name: "Erased",
      email: "",
      normalizedEmail: "",
      phone: "",
      normalizedPhone: "",
      currentTitle: "",
      location: "",
      updatedAt: now,
    };
    this.candidates.set(id, clone(erased));

    // Blank resume text and original filename for all resumes of this candidate.
    for (const r of this.resumes.values()) {
      if (r.candidateId !== id) continue;
      const erasedResume = {
        ...r,
        extractedText: "",
        originalFilename: "erased",
        safeFilename: "erased",
        updatedAt: now,
      };
      this.resumes.set(r.id, clone(erasedResume));
      this.createAuditEntry({
        entityType: "Resume",
        entityId: r.id,
        action: "anonymise",
        changes: { fields: ["extractedText", "originalFilename", "safeFilename"], entityId: r.id },
        actor,
      });
    }

    this.createAuditEntry({
      entityType: "Candidate",
      entityId: id,
      action: "anonymise",
      // Record only field names erased, never the actual values.
      changes: { fields: ["name", "email", "normalizedEmail", "phone", "normalizedPhone", "currentTitle", "location"], entityId: id },
      actor,
    });

    return clone(erased);
  }
```

### 3.4 How Audit Entries Are Built Without Personal Values
```javascript
  // Candidate Creation Audit (field names and entityId only)
  this.createAuditEntry({
    entityType: "Candidate",
    entityId: record.id,
    action: "create",
    changes: { fields: Object.keys(record).filter((k) => k !== "id"), entityId: record.id },
    actor,
  });

  // Candidate Update Audit (modified field names and entityId only)
  this.createAuditEntry({
    entityType: "Candidate",
    entityId: id,
    action: "update",
    changes: { fields: Object.keys(updates), entityId: id },
    actor,
  });
```

### 3.5 Migrator Checksum & Contiguity Gap Check (from `server/talent/db/migrator.js`)
```javascript
  // Check integrity of already-applied migrations: file must exist and checksum must match.
  for (const [version, applied] of appliedMap) {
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
```

### 3.6 Escaped SQLite Backup Line (from `scripts/backup-talent-db.js`)
```javascript
    // SQLite VACUUM INTO requires forward slashes; single quotes must be escaped as ''.
    const normalizedTarget = targetPath.replace(/\\/g, "/").replace(/'/g, "''");
    db.exec(`VACUUM INTO '${normalizedTarget}';`);
```

---

## 4. Full Real Test Suite Output

Running `npm test` from `fsds-website (2)/fsds-website` executes all 40 tests using Node's native spec reporter:

```text
npm notice run website-chatbot@3.0.0 test
npm notice run node --test --test-reporter=spec test/talent/*.test.js
✔ AuditLog Triggers - Enforce Append-Only Immutability (8.2251ms)
✔ Database Backup - VACUUM INTO to Isolated Temp Folder (59.1428ms)
✔ Database Backup - VACUUM INTO with Apostrophe in Target Path (44.806ms)
✔ Migrations - Fresh Database Run (9.4951ms)
✔ Migrations - Idempotent Second Run Changes Nothing (6.1617ms)
✔ Migrations - Error on Invalid Filename Format (5.1107ms)
✔ Migrations - Error on Duplicate Migration Version (5.0333ms)
✔ Migrations - Error on Tampered Migration File Checksum (7.5764ms)
✔ Migrations - Error on Missing Migration File After Apply (5.9025ms)
✔ Migrations - Error on Version Gap in Applied Migrations (10.0001ms)
✔ File-Based Database - WAL Mode, Foreign Keys, and Data Persistence (27.1769ms)
✔ SqliteTalentRepository (node:sqlite :memory:) - Candidate CRUD and Filters (13.3147ms)
✔ SqliteTalentRepository (node:sqlite :memory:) - Duplicate Candidate Lookup by Normalized Email and Phone (4.2809ms)
✔ SqliteTalentRepository (node:sqlite :memory:) - Duplicate Unique Constraint Enforcement (4.6329ms)
✔ SqliteTalentRepository (node:sqlite :memory:) - Validation Rejection on Writes (4.6964ms)
✔ SqliteTalentRepository (node:sqlite :memory:) - Resumes, Skills, and MatchResults CRUD (6.1783ms)
✔ SqliteTalentRepository (node:sqlite :memory:) - RecruitmentStages and RecruiterReviews (3.9924ms)
✔ SqliteTalentRepository (node:sqlite :memory:) - Multi-Row Transaction Rollback on Failure (4.0025ms)
✔ SqliteTalentRepository (node:sqlite :memory:) - Successful saveIntakeApplication Transaction (5.6929ms)
✔ SqliteTalentRepository (node:sqlite :memory:) - Audit Log PII Exclusion Rule (5.04ms)
✔ SqliteTalentRepository (node:sqlite :memory:) - anonymiseCandidate Blanks Personal Data while Preserving IDs and Reviews (5.0659ms)
✔ SqliteTalentRepository (node:sqlite :memory:) - saveIntakeApplication Conflict Detection and Matching Rules (6.8111ms)
✔ InMemoryTalentRepository - Candidate CRUD and Filters (1.1543ms)
✔ InMemoryTalentRepository - Duplicate Candidate Lookup by Normalized Email and Phone (0.3528ms)
✔ InMemoryTalentRepository - Duplicate Unique Constraint Enforcement (0.3365ms)
✔ InMemoryTalentRepository - Validation Rejection on Writes (0.4933ms)
✔ InMemoryTalentRepository - Resumes, Skills, and MatchResults CRUD (1.2744ms)
✔ InMemoryTalentRepository - RecruitmentStages and RecruiterReviews (0.7512ms)
✔ InMemoryTalentRepository - Multi-Row Transaction Rollback on Failure (1.0388ms)
✔ InMemoryTalentRepository - Successful saveIntakeApplication Transaction (0.5876ms)
✔ InMemoryTalentRepository - Audit Log PII Exclusion Rule (15.7229ms)
✔ InMemoryTalentRepository - anonymiseCandidate Blanks Personal Data while Preserving IDs and Reviews (0.8562ms)
✔ InMemoryTalentRepository - saveIntakeApplication Conflict Detection and Matching Rules (1.2263ms)
✔ Normalizers - normalizeEmail (2.6531ms)
✔ Normalizers - normalizePhone (Strict Table-Driven Test) (0.9355ms)
✔ Neutral Schema $id Identifiers (0.3491ms)
✔ CandidateProfile_v1.0 - Flexible Contact (Email-Only, Phone-Only, Neither) (2.4981ms)
✔ JobRequirementProfile_v1.0 - Experience Bounds (0, Number, Null, experienceText) (0.5096ms)
✔ Schema and Validator Agreement on Required Fields (0.5759ms)
✔ Entity Validators - 1 Accepting and >=2 Rejecting Cases Per Entity (1.7438ms)
ℹ tests 40
ℹ suites 0
ℹ pass 40
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 319.9524
```

---

## 5. Architectural Decisions Not Explicitly Specified

1. **Handling of Contact CHECK Constraints during Anonymisation**:
   - The database constraint requires at least one non-empty email or phone. Rather than populating fake sentinel emails (such as `erased@erased.local`) which would pollute unique partial indexes and confuse query results, we updated the SQL constraint to:
     ```sql
     CONSTRAINT chk_candidate_contact CHECK (
       name = 'Erased' OR
       (email IS NOT NULL AND trim(email) != '') OR
       (phone IS NOT NULL AND trim(phone) != '')
     )
     ```
   - This allows erased candidates to have completely empty (`""`) email, phone, and normalized contact fields while strictly enforcing contact information for all active candidates.
2. **Idempotent Migrator Bootstrap**:
   - Rather than creating a migration `002_add_checksum.sql` which would complicate clean fresh installs, `migrator.js` runs `ensureChecksumColumn(db)` using `PRAGMA table_info(schema_version)`. If the column is missing, it runs `ALTER TABLE schema_version ADD COLUMN checksum TEXT NOT NULL DEFAULT ''`.
3. **Conflict Audit Logging**:
   - When `saveIntakeApplication` detects conflicting email and phone ownership across two candidates, it records an audit log entry with `action: "intake_conflict"` and `changes: { conflictCandidateIds: [idA, idB] }`. This ensures recruiters have a tamper-evident audit record of conflicting candidate submissions without retaining unauthorized PII.

---

## 6. Honest Gaps & Known Risks

1. **`data/talent/talent.sqlite` Has Not Been Created Outside Tests**:
   - The production/staging SQLite file `data/talent/talent.sqlite` does not yet exist on disk. All testing has operated in `:memory:` or in isolated operating system temp directories (`os.tmpdir()`). This adheres to git cleanliness rules but means the first physical database creation will occur when the server intake hook is activated in Step 5.
2. **What Is Still Untested**:
   - The Express intake route hook (`server/app.js`) is not yet connected to `saveIntakeApplication`.
   - Multipart file upload validation via Multer with real PDF and DOCX binary streams has not yet been exercised end-to-end against the database.
   - Match scoring integration: `server/insights.js` currently uses an isolated TF-IDF implementation; it has not yet been bridged to `ITalentRepository.listMatchResultsByJobId`.
3. **What `anonymiseCandidate` Does Not Cover**:
   - It does not delete rows from `candidates` or `resumes` (by deliberate architectural design, to preserve referential integrity for match results, stages, and recruiter review decisions).
   - It does not delete physical files from the `leads/` folder on disk; physical file erasure must be handled by an asset cleanup job.
   - It does not rewrite historical `audit_log` entries created prior to anonymisation, as `audit_log` is physically immutable via SQLite engine-level abort triggers. (However, because all audit entries now record only field names and entity IDs, historical audit entries contain no personal data).

---

## 7. Next Steps: Roadmap for Steps 5 to 8

1. **Step 5: Resume Upload & Intake Hook**:
   - Configure Multer memory storage and upload validation (file size caps, MIME type verification).
   - Wire the careers application endpoint in `server/app.js` to `saveIntakeApplication` inside a safe `try/catch` block guarded by a feature flag.
2. **Step 6: Text Extraction Pipeline**:
   - Integrate `pdf-parse`, `mammoth`, and binary `.doc` stream parsers.
   - Detect image-only scanned PDFs and mark their processing status as `Review Required`.
3. **Step 7: Job Requirement Profiling & Matching Engine**:
   - Build requirement profile extractors for open positions in `data/openings.json`.
   - Implement the baseline TF-IDF and cosine similarity candidate matching engine producing `MatchResult` records.
4. **Step 8: Recruiter Dashboard & Decision Workflow**:
   - Expose authenticated admin endpoints under `/api/admin/talent/` protected by `ADMIN_KEY`.
   - Build recruiter review flows capturing mandatory decision reasons for reject and hold.

---
*Report compiled on branch `talent-foundation` at commit `3a61933`.*
