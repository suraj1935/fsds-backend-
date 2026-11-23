# FSDS Talent Intelligence Foundation, Progress Report, Steps 1 to 3 (plus staging port change)

**Project**: First Soft Digital Solutions (FSDS) Website & Talent Intelligence Architecture  
**Branch**: `talent-foundation`  
**Date**: November 23, 2026  
**Status**: Steps 1 to 3 Completed, Staging Port 3039 Configured  

---

## 1. Summary

The FSDS Talent Intelligence and Candidate Matching Architecture (Version 1.0) foundation has been successfully initiated inside the existing FSDS website repository. Over Steps 1 through 3, we established a strict version-controlled workspace, comprehensive architectural documentation, operational guidelines, and the core domain modeling foundation.

The platform is designed to decouple resume intake and text extraction from job opening analysis. Both pipelines produce versioned standard JSON profiles (`CandidateProfile_v1.0` and `JobRequirementProfile_v1.0`). The matching engine reads only these profiles—never raw unstructured documents. We also designed the data contracts for seven core entities (Candidates, Resumes, Jobs, CandidateSkills, MatchResults, RecruitmentStages, RecruiterReviews) plus an immutable AuditLog. Every recruiter decision strictly requires a mandatory rationale to capture clean supervised training labels for future machine learning models. Automated rejection is strictly forbidden; final hiring decisions always remain in human hands. All code adheres to strict data privacy: no personal identifiable information (PII) is logged, and resume files are accessible only to authenticated administrators.

---

## 2. Git History

### Commits on `talent-foundation` Branch
```
3ab752c - 3ab752c93c1d3fa2d81ec054f838687c3ba07404 - feat(talent): add domain schemas, entity validators, normalizers, and tests
cb4d825 - cb4d825e3eef58f50c8c7443274f7c3b52e131a0 - chore: staging port 3039
807af4e - 807af4e9bab71f479580a97fef2f485a9660a0a7 - docs: add AGENTS.md, architecture doc, and agent skills
```

### Git Diff Stat (`master..talent-foundation`)
```
 .agents/skills/add-data-entity/SKILL.md            |  27 +++
 .agents/skills/extract-resume-text/SKILL.md        |  33 +++
 .env.example                                       |   2 +-
 AGENTS.md                                          |  77 +++++++
 Dockerfile                                         |   4 +-
 README.md                                          |   4 +-
 config.js                                          |   2 +-
 docs/architecture.md                               | 209 +++++++++++++++++
 package.json                                       |   3 +-
 server/talent/schemas/candidateProfileSchema.js    | 155 +++++++++++++
 server/talent/schemas/entitiesSchema.js            | 205 +++++++++++++++++
 server/talent/schemas/index.js                     |   9 +
 .../talent/schemas/jobRequirementProfileSchema.js  | 136 +++++++++++
 server/talent/utils/normalizers.js                 |  73 ++++++
 test/talent/schemas.test.js                        | 255 +++++++++++++++++++++
 15 files changed, 1187 insertions(+), 7 deletions(-)
```

---

## 3. Step-by-Step Implementation Details

### Step 1: Git and Environment Setup
- **What was done & Why**: Initialized Git version control directly within `fsds-website (2)/fsds-website`, where `package.json` resides. Configured strict exclusions in `.gitignore` to protect sensitive environment secrets (`.env`), candidate upload storage (`leads/`), and runtime database files (`data/talent/`, `*.sqlite*`), while preserving existing website content (`data/openings.json`, `data/conversation.json`, `data/resources.json`, and `data/knowledge/`). Upgraded runtime engine requirements in `package.json` to Node `>=22.13` to ensure native support for `node:sqlite`. Created baseline commit on `master` and branched to `talent-foundation`.
- **Files Modified**:
  - `.gitignore`: Added `data/talent/` and `*.sqlite*` rules while keeping `.env` and `leads/` excluded.
  - `package.json`: Updated `engines.node` from `">=20.12"` to `">=22.13"`.

### Step 2: Architecture Documentation and Skills
- **What was done & Why**: Created high-level system documentation, privacy rules, entity relationships, and autonomous agent skill guides to govern all future development.
- **Files Created**:
  - `AGENTS.md`: One-page operational guide defining the stack, folder layout, 7 entities + audit log, privacy rules (no PII logging, no external API calls for resume text), human-in-the-loop decisions, and git rules.
  - `docs/architecture.md`: Comprehensive technical specification with Mermaid entity-relationship and data flow diagrams, detailing one-to-many links and decoupled profile architectures.
  - `.agents/skills/add-data-entity/SKILL.md`: Reusable agent procedure for adding entities with schema validation, SQLite DDL, audit logging, and authenticated admin routes.
  - `.agents/skills/extract-resume-text/SKILL.md`: Procedure for resume extraction (PDF, DOCX, DOC), magic byte validation, and flagging scanned PDFs as `Review Required, needs OCR`.

### Staging Port Change (Steering Request)
- **What was done & Why**: Configured the project to run on dedicated staging port `3039` instead of `3005` to avoid port collisions with other local environments. Verified `.env` contains `PORT=3010` and `ALLOWED_ORIGINS=http://localhost:3010` without printing any secrets. Added cross-platform staging script, updated documentation and Docker health checks, and verified live server boot and HTTP probing.
- **Files Modified**:
  - `config.js`: Default fallback port set to `3039`.
  - `.env.example`: Updated fallback port to `3039`.
  - `README.md`: Updated local test instructions and URL references to `http://localhost:3039`.
  - `Dockerfile`: Updated `EXPOSE 3039` and `HEALTHCHECK` command port.
  - `package.json`: Added `"start:stage": "node -e \"process.env.PORT='3039'; require('./server/server.js')\""`.

### Step 3: Normalisers, Schemas, and Entity Validators
- **What was done & Why**: Built the complete schema and validation foundation for the talent architecture. Implemented zero-dependency India-first phone and email normalizers, versioned JSON schemas (`CandidateProfile_v1.0` and `JobRequirementProfile_v1.0`), entity validators for all 7 domain models, and a test suite.
- **Files Created**:
  - `server/talent/utils/normalizers.js`: `normalizeEmail` and `normalizePhone` functions.
  - `server/talent/schemas/candidateProfileSchema.js`: Versioned `CandidateProfile_v1.0` schema and validator.
  - `server/talent/schemas/jobRequirementProfileSchema.js`: Versioned `JobRequirementProfile_v1.0` schema and validator.
  - `server/talent/schemas/entitiesSchema.js`: Entity validators for Candidates, Resumes, Jobs, CandidateSkills, MatchResults, RecruitmentStages, RecruiterReviews (mandatory reason enforcement), and AuditLogEntry.
  - `server/talent/schemas/index.js`: Re-export barrel file.
  - `test/talent/schemas.test.js`: Hermetic test suite covering all normalizers, schemas, and validators.
  - `package.json`: Configured `"test": "node --test test/talent/*.test.js"`.

---

## 4. Code Excerpts

### A. Phone Normalization (`normalizePhone` in `server/talent/utils/normalizers.js`)
```javascript
function normalizePhone(phone) {
  if (!phone || typeof phone !== "string") return "";
  const raw = phone.trim();
  if (!raw) return "";

  let cleaned = raw.replace(/[\s\-\(\)\.]/g, "");
  if (cleaned.startsWith("+")) {
    cleaned = "+" + cleaned.slice(1).replace(/\D/g, "");
    if (cleaned.length >= 8 && cleaned.length <= 16) return cleaned;
    return "";
  }

  const digitsOnly = cleaned.replace(/\D/g, "");
  if (digitsOnly.length === 10) return "+91" + digitsOnly;
  if (digitsOnly.length === 11 && digitsOnly.startsWith("0")) return "+91" + digitsOnly.slice(1);
  if (digitsOnly.length === 12 && digitsOnly.startsWith("91")) return "+" + digitsOnly;
  if (digitsOnly.length >= 7 && digitsOnly.length <= 15) return "+" + digitsOnly;
  return "";
}
```

### B. Email Normalization (`normalizeEmail` in `server/talent/utils/normalizers.js`)
```javascript
function normalizeEmail(email) {
  if (!email || typeof email !== "string") return "";
  const cleaned = email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleaned)) return "";
  return cleaned;
}
```

### C. `CandidateProfile_v1.0` Schema Excerpt (`server/talent/schemas/candidateProfileSchema.js`)
```javascript
const CandidateProfileSchema_v1 = {
  $id: "https://fsdss.com/schemas/talent/CandidateProfile_v1.0.json",
  type: "object",
  required: [
    "schemaVersion", "candidateId", "fullName", "contact", "skills", "createdAt", "updatedAt"
  ],
  properties: {
    schemaVersion: { type: "string", enum: [CANDIDATE_PROFILE_VERSION] },
    candidateId: { type: "string", minLength: 1 },
    fullName: { type: "string", minLength: 1, maxLength: 200 },
    contact: {
      type: "object",
      required: ["email"],
      properties: {
        email: { type: "string" }, normalizedEmail: { type: "string" },
        phone: { type: "string" }, normalizedPhone: { type: "string" }, location: { type: "string" }
      }
    },
    headline: { type: "string", maxLength: 300 },
    totalExperienceYears: { type: "number", minimum: 0, maximum: 60 },
    skills: {
      type: "array",
      items: {
        type: "object",
        required: ["name", "evidenceLevel"],
        properties: {
          name: { type: "string", minLength: 1, maxLength: 80 },
          evidenceLevel: { type: "string", enum: EVIDENCE_LEVELS },
          context: { type: "string", maxLength: 500 }
        }
      }
    }
  }
};
```

### D. `JobRequirementProfile_v1.0` Schema Excerpt (`server/talent/schemas/jobRequirementProfileSchema.js`)
```javascript
const JobRequirementProfileSchema_v1 = {
  $id: "https://fsdss.com/schemas/talent/JobRequirementProfile_v1.0.json",
  type: "object",
  required: [
    "schemaVersion", "jobId", "title", "mandatorySkills", "minimumExperience", "status", "lastUpdatedAt"
  ],
  properties: {
    schemaVersion: { type: "string", enum: [JOB_REQUIREMENT_PROFILE_VERSION] },
    jobId: { type: "string", minLength: 1 },
    title: { type: "string", minLength: 1, maxLength: 200 },
    summary: { type: "string", maxLength: 2000 },
    category: { type: "string", maxLength: 100 },
    jobType: { type: "string", enum: JOB_TYPES },
    workMode: { type: "string", enum: WORK_MODES },
    minimumExperience: { type: "number", minimum: 0 },
    mandatorySkills: { type: "array", items: { type: "string" } },
    preferredSkills: { type: "array", items: { type: "string" } },
    jobPriority: { type: "string", enum: JOB_PRIORITIES },
    status: { type: "string", enum: JOB_STATUSES },
    lastUpdatedAt: { type: "string" }
  }
};
```

### E. RecruiterReview Validator Excerpt (`server/talent/schemas/entitiesSchema.js`)
```javascript
function validateRecruiterReviewEntity(entity) {
  const errors = [];
  if (!entity || typeof entity !== "object") return { ok: false, errors: ["RecruiterReview must be an object."] };

  if (!entity.id || typeof entity.id !== "string") errors.push("RecruiterReview id is required.");
  if (!entity.candidateId || typeof entity.candidateId !== "string") errors.push("RecruiterReview candidateId is required.");
  if (!RECRUITER_DECISIONS.includes(entity.decision)) {
    errors.push(`RecruiterReview decision must be one of: ${RECRUITER_DECISIONS.join(", ")}.`);
  }
  if (!entity.reason || typeof entity.reason !== "string" || !entity.reason.trim()) {
    errors.push("RecruiterReview reason is mandatory for all recruiter decisions (training label).");
  }
  if (!entity.reviewerId || typeof entity.reviewerId !== "string" || !entity.reviewerId.trim()) {
    errors.push("RecruiterReview reviewerId is required.");
  }
  if (!isIsoDate(entity.timestamp)) errors.push("RecruiterReview timestamp must be a valid ISO date.");
  if (!isIsoDate(entity.createdAt)) errors.push("RecruiterReview createdAt must be a valid ISO date.");

  return errors.length ? { ok: false, errors } : { ok: true, value: entity };
}
```

---

## 5. Test Suite & Coverage

### Real Fresh Execution Output (`npm test`)
```
> website-chatbot@3.0.0 test
> node --test test/talent/*.test.js

✔ Normalizers - normalizeEmail (0.959ms)
✔ Normalizers - normalizePhone (India-first) (0.9015ms)
✔ CandidateProfile_v1.0 Validation (1.2964ms)
✔ JobRequirementProfile_v1.0 Validation (0.2214ms)
✔ Core Entities Validation (0.5662ms)
ℹ tests 5
ℹ suites 0
ℹ pass 5
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 80.7551
```

### What Each Test Checks
1. `Normalizers - normalizeEmail`: Trims whitespace, forces lowercase, and rejects invalid email syntax.
2. `Normalizers - normalizePhone (India-first)`: Converts 10-digit Indian numbers, 11-digit numbers with leading 0, and 12-digit numbers with 91 into E.164 `+91...`; preserves valid international E.164 formats; rejects invalid numbers.
3. `CandidateProfile_v1.0 Validation`: Verifies required profile fields, rejects invalid versions, checks nested contact objects, and enforces permitted skill evidence levels (`mentioned`, `shown_in_project`, `verified_by_recruiter`).
4. `JobRequirementProfile_v1.0 Validation`: Verifies required title and mandatory skills, validates priority and status enums, and checks experience bounds.
5. `Core Entities Validation`: Tests validation logic across all 7 entities and `AuditLogEntry`, verifying that missing mandatory review reasons cause validation rejection.

### What is NOT Yet Tested
- SQLite database tables, foreign keys, and atomic repository transactions (Step 4).
- Candidate deduplication via database queries and intake hook execution (Step 5).
- Binary text extraction for PDF, DOCX, and DOC formats (Step 5).
- Scanned PDF detection and flagging as `Review Required, needs OCR` (Step 5).
- Baseline TF-IDF matcher scoring and gap analysis (Step 6).
- Idempotent migration script running over historical lead records (Step 7).
- Admin API endpoints, Bearer authentication, and path-traversal secure resume downloads (Step 8).

---

## 6. Decisions and Deviations from Original Plan

1. **Node Engine Requirement (`>=22.13`)**:
   - Updated `engines.node` in `package.json` to prevent installation on Node 20. This guarantees availability of the native `node:sqlite` (`DatabaseSync`) module without requiring external C++ compiled addons.
2. **Selective `.gitignore` Policy**:
   - Rather than ignoring the entire `data/` folder, the exclusion was scoped strictly to `data/talent/` and `*.sqlite*`. This ensures that existing website content (`conversation.json`, `openings.json`, `resources.json`, and `knowledge/`) remains version-controlled.
3. **Native `node:sqlite` Selection**:
   - Recommended and approved using Node.js's built-in `node:sqlite` behind an `ITalentRepository` interface, avoiding external dependencies like `better-sqlite3` which require C++ build tools on Windows.
4. **Staging Port 3039**:
   - Changed default configuration port from 3005 to 3039 to isolate the staging environment from active port conflicts.
5. **Missing `server/insights.js` in Source Project**:
   - The initial archive did not contain `server/insights.js`. As agreed, we planned a clean, standalone baseline TF-IDF and cosine similarity engine in `server/talent/matching/` to serve as the baseline comparator.

---

## 7. Remaining Steps & Open Decisions

### Remaining Steps
- **Step 4: Storage & Repository Layer**: SQLite DDL, indexing, transactions, immutable audit logging, and in-memory test store.
- **Step 5: Resume Intake & Text Extraction**: Multi-format text extraction (PDF, DOCX, DOC via approved libraries `pdf-parse`, `mammoth`, `word-extractor`), scanned PDF detection, candidate deduplication, and non-breaking careers form hook.
- **Step 6: Job Profile Analysis & Baseline Matcher**: Transformation of `openings.json` into `JobRequirementProfile_v1.0` and baseline TF-IDF/cosine similarity matching engine.
- **Step 7: Migration Script**: Safe, repeatable, idempotent migration from `leads/` with `--dry-run` flag.
- **Step 8: Admin API**: Endpoints under `/api/admin/talent/` with Bearer `ADMIN_KEY` authentication, candidate detail views, recruiter decision capture, and path-traversal-safe file streaming.
- **Step 9: Final Verification & Handover**: Complete integration test run, path-traversal security verification, and final architecture delivery report.

### Open Decisions for Review
1. **`.env` Port Alignment**: The `.env` file currently contains `PORT=3010` and `ALLOWED_ORIGINS=http://localhost:3010`. You may update these to `3039` at your convenience.
2. **Dependencies Approval**: As previously agreed, `pdf-parse`, `mammoth`, and `word-extractor` will be installed with exact pinned versions during Step 5.

---

## 8. How to Run

### Development Server
```bash
# Start standard server (uses PORT from .env or fallback 3039)
npm start

# Start staging server explicitly bound to port 3039 (Windows PowerShell compatible)
npm run start:stage

# Alternatively, in PowerShell:
$env:PORT="3039"; node server/server.js
```

### Test Suite
```bash
# Run all talent intelligence unit tests
npm test
```
