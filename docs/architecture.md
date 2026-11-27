# FSDS Talent Intelligence & Candidate Matching Architecture (v1.0 Foundation)

## 1. Overview
The FSDS Talent Intelligence platform provides a modular, privacy-preserving candidate matching foundation. It separates resume parsing and job requirement analysis into independent pipelines that each emit versioned, standard JSON profiles (`CandidateProfile_v1.0` and `JobRequirementProfile_v1.0`). The matching engine operates exclusively on these normalized profiles, never touching raw documents directly.

---

## 2. Entity Relationship Model

```mermaid
erDiagram
    CANDIDATE ||--o{ RESUME : "has many"
    CANDIDATE ||--o{ APPLICATION : "submits"
    CANDIDATE ||--o{ CANDIDATE_SKILL : "possesses"
    CANDIDATE ||--o{ CANDIDATE_LINK : "has"
    CANDIDATE ||--o{ RECRUITMENT_STAGE : "progresses through"
    CANDIDATE ||--o{ RECRUITER_REVIEW : "evaluated by"
    CANDIDATE ||--o{ MATCH_RESULT : "matched in"
    JOB ||--o{ APPLICATION : "targets"
    JOB ||--o{ MATCH_RESULT : "targeted by"
    JOB ||--o{ RECRUITMENT_STAGE : "associates"
    JOB ||--o{ RECRUITER_REVIEW : "scoped to"
    RESUME ||--o{ APPLICATION : "attaches"
    RESUME ||--o{ CANDIDATE_LINK : "extracted from"
    CANDIDATE ||--o{ AUDIT_LOG : "tracked by"
    RESUME ||--o{ AUDIT_LOG : "tracked by"
    APPLICATION ||--o{ AUDIT_LOG : "tracked by"

    CANDIDATE {
        string id PK
        string name
        string email
        string normalizedEmail
        string phone
        string normalizedPhone
        string currentTitle
        number experienceYears
        string location
        string status
        datetime createdAt
        datetime updatedAt
    }

    RESUME {
        string id PK
        string candidateId FK
        string originalFilename
        string safeFilename
        string storagePath
        string mimeType
        number fileSizeBytes
        string sha256
        string extractedText
        json extractionHistory
        string processingStatus
        datetime createdAt
        datetime updatedAt
    }

    JOB {
        string id PK
        string title
        string summary
        string experience
        string experienceText
        number minimumExperience
        number maximumExperience
        json locations
        string type
        string workMode
        json skills
        json mandatorySkills
        json preferredSkills
        json educationRequirements
        json certifications
        json roleResponsibilities
        string jobPriority
        string status
        json keywords
        datetime createdAt
        datetime updatedAt
    }

    CANDIDATE_SKILL {
        string id PK
        string candidateId FK
        string resumeId FK
        string skill
        string levelOfEvidence
        string sourceLocation
        datetime createdAt
        datetime updatedAt
    }

    MATCH_RESULT {
        string id PK
        string candidateId FK
        string jobId FK
        number overallScore
        json scoreBreakdown
        json matchedSkills
        json missingMandatorySkills
        json evidence
        json concerns
        string matcherVersion
        datetime createdAt
    }

    RECRUITMENT_STAGE {
        string id PK
        string candidateId FK
        string jobId FK
        string stage
        string notes
        string createdBy
        datetime timestamp
        datetime createdAt
    }

    RECRUITER_REVIEW {
        string id PK
        string candidateId FK
        string jobId FK
        string decision
        string reason
        string notes
        string reviewerId
        datetime timestamp
        datetime createdAt
    }

    APPLICATION {
        string id PK
        string candidateId FK
        string leadId
        string source
        string roleText
        string jobId FK
        string resumeId FK
        datetime appliedAt
        datetime createdAt
    }

    CANDIDATE_LINK {
        string id PK
        string candidateId FK
        string resumeId FK
        string platform
        string kind
        string url
        string handle
        string source
        datetime createdAt
    }

    AUDIT_LOG {
        string id PK
        string entityType
        string entityId
        string action
        json changes
        string actor
        datetime timestamp
    }
```

### Key Cardinalities (One-to-Many Links)
- **1 Candidate -> Many Resumes**: A candidate may submit updated resumes over time or apply to multiple positions.
- **1 Candidate -> Many CandidateLinks**: Professional and portfolio links extracted across resumes (LinkedIn, GitHub, portfolio, etc.) with unique constraint `(candidate_id, url)`.
- **1 Candidate -> Many CandidateSkills**: Skills extracted across resumes with granular evidence levels (`mentioned`, `shown_in_project`, `verified_by_recruiter`).
- **1 Candidate -> Many MatchResults**: Evaluated against multiple open job requisitions across different matcher versions.
- **1 Candidate -> Many RecruitmentStages**: Complete stage lifecycle tracking (`screening` -> `shortlisted` -> `interview` -> `offer` -> `joined` / `rejected`).
- **1 Candidate -> Many RecruiterReviews**: Human decisions recorded per job application with mandatory reasons for reject and hold (serving as benchmark training labels for future model fine-tuning) and optional reasons for shortlist and hire.
- **1 Entity -> Many AuditLog entries**: Append-only change history recording every mutation.

---

## 3. End-to-End Data Flow

```mermaid
flowchart TD
    subgraph Intake["1. Resume Intake & Verification"]
        A[Candidate Application / Careers Form] --> B[File Validation: Signature, Extension, Size]
        B --> C[Deduplication Check: Normalized Email & Phone]
        C -->|Match Found| D[Link to Existing Candidate ID]
        C -->|New Applicant| E[Create New Candidate ID]
        C -->|Hash Match Only| F[Flag 'Review Required, Duplicate File' - Do Not Auto-Merge]
        D --> G[Store Secure File on Disk & Create Resume Entity: Status = Uploaded]
        E --> G
        F --> G
    end

    subgraph Extraction["2. Text Extraction & Profile Generation"]
        G --> H{File Type Router}
        H -->|PDF| I[Extract PDF Text Layer]
        H -->|DOCX| J[Parse DOCX XML Streams]
        H -->|DOC| K[Parse Binary / RTF Stream]
        I --> L{Text Layer Present?}
        L -->|No / Scanned| M[Set Status: 'Review Required, needs OCR' - Do Not Guess]
        L -->|Yes| N[Set Status: Extracted]
        J --> N
        K --> N
        N --> O[Resume Profile Extractor]
        O --> P[Emit CandidateProfile_v1.0 JSON]
    end

    subgraph JobAnalysis["3. Job Requirement Analysis"]
        Q[Job Openings: openings.json + Extended Metadata] --> R[Job Profile Extractor]
        R --> S[Emit JobRequirementProfile_v1.0 JSON]
    end

    subgraph Matching["4. Matching Engine (Decoupled)"]
        P --> T[Matching Engine Interface: IMatcherEngine]
        S --> T
        T --> U[Baseline Matcher: TF-IDF + Cosine Similarity + Rule Verification]
        U --> V[Emit MatchResult Entity: Score Breakdown, Matched Skills, Gaps, Evidence]
    end

    subgraph Dashboard["5. Recruiter Review & Decision Capture"]
        V --> W[Admin API: /api/admin/talent/]
        W --> X[Human Recruiter Decision: Shortlist / Reject / Hold / Hire]
        X --> Y[Capture RecruiterReview: Mandatory Reason for Reject/Hold - Training Labels]
        Y --> Z[Append AuditLog & Update RecruitmentStage]
    end
```

---

## 4. Architectural Boundaries & Decoupling Principles

1. **Independent Extractors, Standard Schemas**:
   - The **Resume Extraction** subsystem (`server/talent/extraction/`) is completely decoupled from job requirements. It extracts plain text, identifies skills, and emits `CandidateProfile_v1.0`.
   - The **Job Analysis** subsystem (`server/talent/jobs/`) parses job openings and emits `JobRequirementProfile_v1.0`.
   - Neither module knows about the other.
2. **Schema-Only Matching**:
   - The **Matching Engine** (`server/talent/matching/`) never reads raw resume documents or raw job files. It consumes *only* `CandidateProfile_v1.0` and `JobRequirementProfile_v1.0` JSON objects.
   - Any future ML/LLM matcher can replace or benchmark against the baseline engine by implementing the identical interface.
3. **Strict Human-in-the-Loop**:
   - Algorithms produce scores, matched evidence, and identified concerns.
   - No applicant is ever rejected automatically.
   - Recruiter review records require an explicit reason string for reject and hold decisions, establishing the gold-standard supervised dataset for subsequent iterations.

---

## 5. Storage Architecture & Repository Layer

### Database Engine & Configuration
- **Engine**: Node.js native `node:sqlite` (`DatabaseSync`), requiring Node >= 22.13 with zero external npm dependencies.
- **File Location**: `data/talent/talent.sqlite` (isolated from git via `.gitignore`).
- **Connection Flags**:
  - `PRAGMA journal_mode = WAL;` (Write-Ahead Logging for non-blocking concurrent reads and atomic writes).
  - `PRAGMA foreign_keys = ON;` (Strict relational integrity across candidates, resumes, reviews, and stages).

### Migrations Architecture
- Numbered migrations live in `server/talent/db/migrations/`:
  - `001_init.sql` (Permanently frozen: core schema, candidates, resumes, jobs, skills, matches, stages, reviews, audit_log, triggers, and partial unique indexes).
  - `002_applications.sql` (Adds `applications` table, foreign keys, partial unique index on non-empty `lead_id`, and indexes on `candidate_id` and `role_text`).
- All future database schema changes must go in `003_*.sql` and subsequent numbered migration scripts.
- The migration runner (`server/talent/db/migrator.js`) tracks applied versions in `schema_version (version, name, applied_at, checksum)`.
- **Integrity & Checksums**: Each migration file's SHA-256 is recorded upon application. On every run, the runner computes the SHA-256 (normalising CRLF to LF) and verifies it against the file on disk, preventing tampered or deleted files. Applied versions are checked for contiguous sequence without gaps.
- Each migration executes within an isolated transaction.
- Completely idempotent: running the migrator multiple times applies nothing if the database is already up to date.

### Repository Pattern & Implementations
All data access is encapsulated behind `ITalentRepository` (`server/talent/repository/ITalentRepository.js`):
1. **`SqliteTalentRepository`**: Production SQLite implementation mapping JSON arrays/objects to text columns, enforcing partial unique indexes, and appending audit log entries.
2. **`InMemoryTalentRepository`**: In-memory Map-based implementation providing deep-clone snapshot isolation for sub-second, hermetic unit tests.

### Atomic Multi-Row Transactions
- Multi-row operations (such as `saveIntakeApplication` and `anonymiseCandidate`) run inside `repo.withTransaction(workFn)`.
- If any entity validation or insert fails (e.g., candidate, resume, skills, stage), the transaction immediately rolls back 100%, leaving no partial data.

### Immutability & Privacy of AuditLog
- Direct updates and deletions on `audit_log` are strictly blocked at the database engine level via triggers:
  - `trg_audit_log_no_update`
  - `trg_audit_log_no_delete`
- Any attempt to execute `UPDATE` or `DELETE` on `audit_log` aborts with an error.
- **PII Exclusion**: `audit_log.changes` stores only the names of modified fields and entity IDs (e.g. `{ fields: ['currentTitle'], entityId: '...' }`), never personal data values (such as names, emails, phone numbers, resume text, or notes).

### Candidate Anonymisation & Contact Constraints
- `anonymiseCandidate(id, actor)` erases personal fields across the data model:
  - Candidates: sets `name = 'Erased'`, `erased_at` to a UTC ISO timestamp, and blanks `email`, `normalized_email`, `phone`, `normalized_phone`, `current_title`, and `location`.
  - Resumes: blanks `extracted_text`, sets `original_filename` and `safe_filename` to `'erased'`, and clears `extraction_history` to `[]`.
  - RecruitmentStages: blanks `notes` to `''`.
  - RecruiterReviews: blanks `notes` to `''`, and sets `reason` for reject and hold decisions to `'erased'` (preserving check constraint integrity while clearing private comments).
  - CandidateSkills: sets `source_location` to `NULL`.
  - MatchResults: blanks `evidence` and `concerns` to `[]`.
  - Applications: blanks `role_text` to `''` (as free-text role titles/roles can hold personal data), while preserving entity IDs, `lead_id`, `source`, `job_id`, `resume_id`, and timestamps.
- **Atomicity**: In SQLite, runs inside an atomic transaction; in memory, runs under snapshot rollback. If any audit or entity update fails midway, all changes roll back 100%.
- **Physical File & Lead Deletion**: Erases personal fields; physical file deletion is a separate step. The method returns `{ candidate, storagePathsToDelete, leadIdsToDelete }` containing all associated resume storage paths and distinct lead IDs so the caller can delete the underlying files and leads/<leadId>.json attachments.
- **Contact CHECK Constraint Handling**: The database constraints `chk_candidate_contact` and `chk_candidate_norm_contact` enforce:
  ```sql
  erased_at IS NOT NULL OR (valid contact rules)
  ```
  The validator uses `erasedAt`, never the candidate name. Any candidate named "Erased" without contact info or `erased_at` is strictly rejected by both entity validation and the database engine.

### Conflict Detection in `saveIntakeApplication`
- Deduplication lookups for normalized email and normalized phone are executed separately.
- If an intake application contains an email matching Candidate A and a phone matching Candidate B, the operation identifies a conflict. It halts without persisting candidate updates or resume records, writes an audit entry containing only the conflict candidate IDs, and returns `{ status: "conflict", candidateIds: [idA, idB] }`.

### Database Backups (`scripts/backup-talent-db.js`)
- Online, non-blocking backups are performed using SQLite's native `VACUUM INTO` command.
- Single quotes in target paths are safely escaped (`''`), supporting directory structures with apostrophes.
- Backups are written to timestamped files in `data/talent/backups/`.
- The backup script verifies target paths and strictly refuses to overwrite existing files.

### Operational Commands
- **Run Full Test Suite**: `npm test`
- **Create Database Backup**: `node scripts/backup-talent-db.js`

---

## 6. Resume Upload & Intake Hook (Step 5)

### Intake Architecture & Feature Flag
- **Feature Flag**: `TALENT_INTAKE_ENABLED` in `config.js` (default `false`) and `.env.example`. When false, talent code is not loaded and does not run.
- **Lazy Database Initialization**: When the flag is on, SQLite database creation and migrations execute lazily on the first received Jobs lead. If initialization fails, the error is logged and the lead intake is skipped without crashing the server.
- **Non-Blocking Hook**: The intake hook is integrated into both Jobs paths in `server/app.js` (`/api/apply` for careers applications and `/api/submit-lead` / `/api/lead` for chatbot submissions) *after* the HTTP 200 response is sent. A failure during intake is logged and never breaks lead submission for the user.
- **Scope Restriction**: Only `topic === "Jobs"` submissions reach the intake service. Resources and Projects leads are strictly filtered out and never touch talent code.

### Format Detection via Magic Bytes
- Incoming resume buffers are inspected by magic bytes (independent of extension):
  - **PDF**: `%PDF-` (`0x25, 0x50, 0x44, 0x46, 0x2d`) -> `application/pdf`
  - **DOCX**: `PK` (`0x50, 0x4b`) -> `application/vnd.openxmlformats-officedocument.wordprocessingml.document`
  - **DOC**: `0xd0, 0xcf, 0x11, 0xe0` -> `application/msword`
  - **RTF**: `{\rtf` (`0x7b, 0x5c, 0x72, 0x74, 0x66`) -> `application/rtf`
  - **Unknown**: any other bytes -> `application/octet-stream`
- **Non-Rejection Policy**: Applicants are never rejected based on detected format.
- **Processing Status**:
  - `Uploaded` for PDF, DOC, and DOCX.
  - `Review Required` for RTF and unknown formats, with a note appended to `extraction_history`.
- `extracted_text` defaults to empty string (pending Step 6 extraction pipeline).

### Contact Mapping & Deduplication Rules
- **Email & Phone Resolution**:
  - `email` extracted from `record.email` or `record.contact` (if containing `@`).
  - `phone` extracted from `record.phone` or `record.contact` (if not an email).
  - Both normalized via `normalizeEmail` and `normalizePhone`.
  - If neither yields a non-empty normalized value, intake writes an audit entry `intake_skipped_no_contact` and stops without creating a candidate.
- **Experience Years**: Parsed via `parseExperienceYears`: accepts plain numbers (`0`, `5`, `5.5`) or `"N years"` / `"N yrs"` / `"N+ years"`; otherwise `null`.
- **Duplicate Resumes (Same Candidate)**: If a resume with the same SHA-256 already exists for the matching candidate, no duplicate resume row is created, and an audit entry `duplicate_resume_ignored` is recorded. A new application row is still created pointing to the existing resume.
- **Duplicate Resumes (Different Candidate)**: If the same SHA-256 belongs to a different candidate, the candidates are strictly NOT merged. An audit entry `duplicate_hash_different_candidate` is recorded with both candidate IDs.
- **Idempotent Lead Ingestion**: Before processing, intake checks `findApplicationByLeadId(record.id)`. If an application with that `lead_id` already exists, intake halts immediately with status `already_processed`, ensuring that ingesting the same lead multiple times is a safe no-op.
- **Intake Conflict**: If an intake application contains an email matching Candidate A and a phone matching Candidate B, the lead remains in the existing lead store, an `intake_conflict` audit entry is recorded, and no candidate data is mutated.
- **Optional Resume**: `saveIntakeApplication` supports `resume: null`, allowing careers applicants to submit profiles without an attached CV.

---

## 7. Text Extraction Pipeline (Step 6)

### Pipeline Architecture & Worker Isolation
- **Approved Pinned Dependencies**:
  - `unpdf` (v2.2.1, MIT license, no install scripts, bundles PDF.js 6.5.438 with `isEvalSupported: false` and `maxImageSize: 16_777_216`).
  - `mammoth` (v1.13.0, BSD-2-Clause license, no install scripts).
  - `word-extractor` (v1.0.4, MIT license, no install scripts).
- **Worker Thread Isolation**: All document parsing and decompression execute inside isolated worker threads (`node:worker_threads`) with strict resource limits:
  ```javascript
  resourceLimits: { maxOldGenerationSizeMb: 128, maxYoungGenerationSizeMb: 32 }
  ```
- **20-Second Hard Timeout**: If a worker fails to return within 20,000ms, the worker is forcibly terminated (`worker.terminate()`) and the task is recorded as `Failed` with error `worker_timeout`.
- **Serial Queue (`ExtractorQueue`)**: Processing is serialized through a concurrency-controlled queue (default concurrency 1) to eliminate server memory spikes during parallel uploads.

### Pre-Extraction Safety Checks
1. **File Existence & Non-Empty Check**: Verifies the resume file exists on disk and has non-zero size before dispatching to a worker.
2. **DOCX ZIP Bomb Check**: Opens the ZIP Central Directory without extracting data:
   - Rejects if total entry count > 500.
   - Rejects if total uncompressed size > 50 MB.
   - Rejects if overall compression ratio > 100:1.
   - Rejects corrupt or invalid ZIP headers.
3. **PDF Page Limits & Encryption Check**:
   - Caps PDF processing at 30 pages; documents with > 30 pages are marked `Review Required` with reason `"exceeds maximum page limit (30 pages)"`.
   - Catches PDF.js `PasswordException` or password encryption flags and marks status as `Review Required` with reason `"password protected"`.
4. **Scanned PDF Detection**:
   - If average characters per page < 100 OR total characters < 200, the document is flagged as `Review Required` with reason `"needs OCR"`. No OCR is performed in this step.
5. **RTF & Unsupported Format Handling**:
   - RTF files remain marked as `Review Required` with reason `"needs manual conversion"`.
   - Unrecognized file formats remain marked as `Review Required` with reason `"unsupported file format"`.

### Text Cleaning & Truncation
Extracted text is processed through `cleanText`:
1. Unicode NFC normalization (`text.normalize("NFC")`).
2. Strips NUL (`\x00`), ASCII control characters (`\x00-\x08`, `\x0B`, `\x0C`, `\x0E-\x1F`, `\x7F`), and Unicode control characters (`\u0080-\u009F`), preserving newline (`\n`) and tab (`\t`).
3. Collapses horizontal whitespace within lines (`/[ \t]{2,}/g` -> `" "`) and trims line ends.
4. Collapses excessive repeated blank lines (`/\n{3,}/g` -> `"\n\n"`).
5. Caps stored `extracted_text` at 200,000 characters, appending `"\n[truncated]"`.

### Status Lifecycle & Immutability
- **Status Lifecycle**: `Uploaded` -> `Processing` -> `Extracted` | `Review Required` | `Failed`.
- `Completed` status is strictly reserved for Step 7 profile generation.
- **`extraction_history` Ledger**: Stores an array of JSON objects recording lifecycle transitions:
  ```json
  {
    "timestamp": "2026-11-23T14:30:00.000Z",
    "from_status": "Processing",
    "to_status": "Extracted",
    "duration_ms": 142,
    "reason": null,
    "error": null
  }
  ```
  Strictly excludes resume text, candidate names, and PII.
- **Atomic Transactions & Audit Log**: Status, extracted text, and extraction history updates execute inside a single transaction with an immutable audit entry recording field names only (`changes: { fields: ['processingStatus', 'extractedText', 'extractionHistory'], entityId }`).

### Candidate Profile Links & No-Fetch Rule (Step 6b)

#### Strict No-Fetch Rule
- **Zero Outbound Requests**: Links extracted from resumes are stored, NEVER fetched. The system must make NO outbound request about a candidate or to any URL found in a resume:
  - No `fetch`, HTTP, or HTTPS requests
  - No web scraping or page rendering
  - No redirect following or URL unwinding
  - No DNS lookups or host availability checks
  - No automated enrichment or data mining
- **Security & Privacy Rationale**:
  1. **SSRF Prevention**: Untrusted resume documents could contain malicious URLs pointing to cloud metadata endpoints (`169.254.169.254`), internal microservices, loopback adapters, or private network appliances.
  2. **Platform Terms Compliance**: Bypasses automated scraping against platforms like LinkedIn whose Terms of Service strictly forbid bot access.
  3. **Candidate Privacy**: Prevents passive telemetry, tracking pixel pings, or notifying third parties when a candidate's resume is reviewed.
  Recruiters inspect and open links manually.

#### Three Extraction Sources
1. **Plain Text Pass**:
   - Tokenizes extracted text and identifies bare domains (e.g. `linkedin.com/in/username`, `github.com/developer`) and HTTPS URLs.
   - Strips leading and trailing punctuation (`,`, `.`, `;`, `!`, `?`, quotes, parentheses, brackets).
   - Technical library tokens like `Node.js`, `React.js`, and `Vue.js` without path slashes or web protocols are explicitly excluded.
   - Email addresses (e.g. `name@github.com`, `applicant@linkedin.com`) NEVER produce a link.
2. **PDF Link Annotations**:
   - Inspects PDF page annotations via PDF.js in the worker thread (`page.getAnnotations({ intent: 'display' })`).
   - Reads annotations where `subtype === 'Link'` and captures the destination URL (`annot.url`).
   - Ensures URLs hidden behind clickable anchor words (e.g. visible text displaying only "LinkedIn") are captured accurately without requiring the URL to be visible in the page text layer.
3. **DOCX Hyperlinks**:
   - Inspects OpenXML relationship targets via `mammoth.convertToHtml` inside the isolated worker thread solely to harvest `href` attributes, immediately discarding the generated HTML.
   - For legacy `.doc` files, text extraction pass alone is used (documented design choice).

- **Handling Wrapped URLs**: In plain extracted text, long URLs wrapped across multiple lines are split by line breaks or whitespace tokens. Such wrapped URLs are best handled and preserved intact by the document annotation pass (PDF Link annotations and DOCX hyperlinks), where the destination URI is stored unbroken in document metadata.

#### Sanitization, Normalization, & Safety
- **Protocols**: Only `http:` and `https:` schemes are allowed (bare domains are prepended with `https://`).
- **Forbidden Schemes & Content**:
  - Rejects `javascript:`, `data:`, `file:`, `mailto:`, `tel:`.
  - Rejects URLs containing inline user credentials (`username:password@host`).
  - Rejects URLs exceeding 300 characters.
  - Rejects loopback addresses (`localhost`), IP addresses (IPv4 and IPv6), and invalid hosts.
- **URL Normalization**:
  - Hostnames are lowercased and stored in standard punycode ASCII representation.
  - Tracking query parameters (`utm_*`, `fbclid`, `gclid`, `trk`, `ref`, `ref_src`, `source`, `original_referer`, `sc_channel`, `mc_cid`, `mc_eid`) are stripped.
  - Hash fragments (`#...`) are removed.
  - Trailing slashes are stripped.
- **Link Cap**: Maximum 25 candidate links per resume.
- **Shortened URLs**: Common URL shorteners (`bit.ly`, `lnkd.in`, `tinyurl.com`, `t.co`, etc.) are classified as platform `"website"`, kind `"other"`, and are never followed.

#### Platform Classification
- **LinkedIn**:
  - `/in/<username>` -> platform `"linkedin"`, kind `"profile"`, handle `<username>`.
  - `/company/...` or `/pub/...` -> platform `"linkedin"`, kind `"other"`, handle `null`.
- **GitHub**:
  - `github.com/<user>` -> platform `"github"`, kind `"profile"`, handle `<user>`.
  - `github.com/<user>/<repo>` -> platform `"github"`, kind `"project"`, handle `<user>`.
- **Other Platforms**: GitLab, Bitbucket, Kaggle, StackOverflow, LeetCode, HackerRank, CodeChef, CodeForces, HuggingFace, Medium, Behance, Dribbble, X/Twitter are mapped to their respective platform identifier.
- **General Websites**: Any unclassified domain is stored as platform `"website"` with kind `"other"`.

#### Storage, Deduplication, & Anonymisation
- **Atomic Persistence**: Candidate links are stored in the `candidate_links` table in the exact same transaction as the resume status transition.
- **Deduplication & Idempotency**: Deduplicated across plain text and document annotations. Unique constraint on `(candidate_id, url)` ensures re-running extraction produces no duplicate rows.
- **Cross-Candidate Shared Links**: If the exact same URL is found on two different candidate profiles (e.g. shared repository or lab project), the candidates are **NOT** merged (candidate merging is strictly governed by normalized email and phone). The system records the link for both candidates and writes an audit entry with `action: "shared_profile_link"` containing both candidate IDs only.
- **Audit & History Privacy**: `extraction_history` records `links_found` count, never URLs.
- **Anonymisation**: `anonymiseCandidate` erases all `candidate_links` rows belonging to that candidate inside its transaction, recording `"candidateLinks"` in the audit entry changes field list.
- **Note for Step 9**: When rendering links in the recruiter UI, links must be output with `target="_blank" rel="noopener noreferrer nofollow"` and only after re-verifying the scheme (`http:` or `https:` only).

### CLI Utilities
- `node scripts/talent-extract-pending.js [--limit=N] [--concurrency=N] [--dry-run]`: Batch worker for pending resumes in the talent database.
- `node scripts/talent-try-extract.js <folder>`: Database-free extraction inspector that runs the pipeline on all PDF, DOCX, DOC, and RTF files in a target directory. Emits running numbers, detected formats, page counts, character counts, status, and link counts. Never writes to a database, never outputs file names, and never logs resume text.
- `node scripts/talent-profile-pending.js [--limit=N] [--dry-run] [--db=path]`: Batch worker that processes resumes in "Extracted" status, extracts skills/experience/education/certifications, syncs candidate skills, and transitions status to "Completed" or "Review Required". Outputs counts only.
- `node scripts/talent-skill-gaps.js [--top=N] [--db=path]`: Scans Skills sections of extracted resumes, counts non-taxonomy tokens, and prints the top unmapped skill terms for taxonomy refinement. Exits cleanly without touching disk if no database exists.

---

## 8. Skills Taxonomy & Candidate Profile Extraction (Step 7)

### 8.1 Skills Taxonomy (`skills.json`)
The skills taxonomy (`server/talent/taxonomy/skills.json`) is a versioned (`1.0.0`), owner-reviewable catalog seeded from FSDS core practice areas and openings:
- **Identity & Access Management (IAM)**: SailPoint IdentityIQ, SailPoint IdentityNow, Saviynt, CyberArk, BeyondTrust, Delinea, Okta, Ping Identity, PingFederate, PingOne, Microsoft Entra ID, ForgeRock, OneLogin, HashiCorp Vault, OAuth, SAML, OpenID Connect.
- **Salesforce**: Salesforce CRM, Apex, Lightning Web Components (LWC), Salesforce Pardot, Salesforce CPQ, Salesforce Marketing Cloud, Salesforce Vlocity, Salesforce OmniStudio, OmniScript, DataRaptor, Integration Procedures, Visualforce, Sales Cloud, Service Cloud, Experience Cloud, Marketing Cloud Personalization, Journey Builder, Automation Studio, AMPscript, Server-Side JavaScript.
- **Data Engineering & AI**: Apache Spark, Apache Kafka, Apache Flink, Snowflake, Databricks, Apache Airflow, dbt, Hadoop, Apache Hive, Presto, Google BigQuery, AWS Redshift, Elasticsearch, PySpark, Pandas, NumPy, Scikit-learn, TensorFlow, PyTorch.
- **Cloud & DevOps**: Amazon Web Services (AWS), Microsoft Azure, Google Cloud Platform (GCP), Docker, Kubernetes, Terraform, Ansible, CI/CD, Linux.
- **Web & Mobile Development**: Node.js, React, Angular, Vue.js, Next.js, Express, TypeScript, JavaScript, HTML, CSS, REST API, GraphQL, React Native, Flutter, Swift, Kotlin.
- **Programming Languages & Stacks**: Python, Java, Go, C++, C#, .NET, Rust, Scala, Ruby, PHP, SQL, C, R.
- **Databases & Caches**: PostgreSQL, MySQL, MongoDB, Redis, Apache Cassandra.
- **Enterprise & Office Tools**: Microsoft Excel, Spring Framework.
- **Certifications**: 27 vendor certifications across AWS, Azure, GCP, Salesforce, SailPoint, Okta, (ISC)² CISSP, ISACA CISM, CompTIA Security+, CKA/CKAD, Snowflake, and Databricks.

### 8.2 Boundary-Safe Rule-Based Profile Extraction
Profile extraction (`server/talent/extraction/profileExtractor.js`) is strictly rule-based (zero machine learning, zero LLM calls, zero network calls):
1. **Section Parsing**: Resumes are segmented into `Skills`, `Experience`, `Projects`, `Education`, `Certifications`, and `Summary`.
2. **Boundary-Safe Matching**:
   - Symbols such as `C++`, `C#`, `.NET`, `Node.js` use custom lookahead/lookbehind patterns.
   - Ambiguous short words (`C`, `R`, `Go`, `Java`, `Spring`, `Express`, `Swift`, `Excel`, `Scala`, `Rust`, `Ruby`) are matched using **exact case only** and restricted to `Skills`, `Experience`, or `Projects` sections (e.g. lowercase `"we go to market"` or `"spring into action"` in prose never triggers a false match).
3. **Evidence Ranking**:
   - Mentions in `Skills` or `Summary` -> `mentioned` (rank 1).
   - Mentions in `Experience` or `Projects` -> `shown_in_project` (rank 2).
   - Recruiter verified -> `verified_by_recruiter` (rank 3).
   - Machine extraction **never** emits `verified_by_recruiter`.
   - Extraction re-runs **never** overwrite or lower a `verified_by_recruiter` skill.
4. **Explicit Experience Extraction**:
   - Only explicit textual statements (e.g. `"8+ years of experience in..."`, `"over 5 years working as..."`, `"Experience: 6 years"`) are parsed; employment date ranges are never calculated. Plausible bounds (1 to 50 years) are enforced.
   - If candidate already has an `experience_years` value, machine extraction **never** overwrites it.
5. **Strict Privacy Constraints**:
   - `profile_json` strictly excludes candidate names, email addresses, phone numbers, location, and URLs.
   - Validated against `validateCandidateProfileEntity` before persistence.

### 8.3 Storage & Atomicity (Migration 004)
- **Table `candidate_profiles`**: Linked via foreign keys (`candidate_id` cascade, unique on `resume_id` cascade).
- **Atomic Skill Sync**: Upserting a profile and syncing `candidate_skills` runs inside a single database transaction. Re-running profile extraction on the same resume replaces that resume's non-verified skills atomically.
- **Status Transitions**:
   - Resumes with >= 1 skills move from `Extracted` to `Completed`.
   - Resumes with 0 skills move from `Extracted` to `Review Required` with reason `"no skills detected"`.
   - `extraction_history` appends counts and versions only (`skills_found`, `taxonomy_version`), never text.
- **Anonymisation**: `anonymiseCandidate` erases all `candidate_profiles` records for the candidate and logs `"candidateProfiles"` in audit changes.

### 8.4 Job Requirement Profiles (Step 8a)
- **Draft Generation (`scripts/talent-jobs-draft.js`)**:
  - Reads source openings (`data/openings.json`) and produces `data/job-requirements.draft.json` without opening or creating a database.
  - Protects against accidental overwrites: requires `--force` to overwrite existing draft files.
  - Maps stable IDs (`id` from opening or title slug), `title`, `location if present`, `mustHaveSkills`, `niceToHaveSkills`, `minExperienceYears`, `experienceText`, `domain` (`category`), and `"confirmed": false`.
  - Conforms to both `JobRequirementProfile_v1.0` schema validator and Step 8a draft structure.
  - Skills use canonical names from `server/talent/taxonomy/skills.json` only.
  - Must-have skills are populated only when opening text explicitly indicates requirements (e.g. `Requirements:`, `Must have:`, `Required:`); all other mentioned skills default to nice-to-have.
  - Experience years: extracted only from explicitly stated figures; if unstated, `minExperienceYears` is strictly `null` (never guessed).
  - Unknown skills detection: scans openings for skills or technical keywords not present in the taxonomy and prints a review list so they can be added to the taxonomy.
- **Review and Confirmation Rule**:
  - **Rule**: A job is **not usable for candidate matching until confirmed** (`"confirmed": true`).
  - The hiring team reviews `data/job-requirements.draft.json`, adjusts requirements and sets `"confirmed": true`, saving the verified copy as `data/job-requirements.json`.
- **Database Import (`scripts/talent-jobs-import.js`)**:
  - Reads `data/job-requirements.json` (never falls back to draft file).
  - Skips and lists any unconfirmed entries (`"confirmed": false`).
  - Strict taxonomy validation: rejects any skill name not recognized in the canonical taxonomy with a clear error naming the job and skill.
  - Idempotent synchronization: matched by stable ID; re-importing unchanged entries performs no database writes.
  - Modifying requirements on an already imported job updates it and records an audit log entry listing changed field names only.
  - Supports `--dry-run` to preview changes without database writes.
  - Adheres to database safety: never creates the database unless `--create-db` is explicitly passed.
- **Read-Only Inspection (`scripts/talent-jobs-list.js`)**:
  - Displays a compact summary table of all jobs from database or JSON file: ID, Title, Status, Must-Have Skills, Nice-To-Have Skills, Min Years, Domain, and Confirmed / Draft.
  - Operates completely read-only (`query_only = ON`).

### 8.5 Baseline Matcher Engine (Step 8b)
- **Matcher Version**: `baseline-1`
- **Core Principles**:
  - **Pure Functions & Determinism**: Pure JavaScript calculations with no database access inside scoring logic, no network calls, and deterministic ordering (ties break stably by candidate ID ascending).
  - **Advice-Only Rule**: The score is strictly advisory. It never automatically rejects candidates, never mutates recruitment stages, and never writes to recruitment stages. The score solely orders candidate lists for human review.
  - **Strict Job Eligibility**: Only open, confirmed jobs (`status === "open"` and `confirmed !== false`) are matched; draft or unconfirmed jobs are rejected with a clear error.
  - **Exclusion of Erased Candidates**: Candidates with `erased_at IS NOT NULL` or `name === "Erased"` are completely excluded from matching.
- **Scoring Architecture & Weights**:
  Scores range from 0 to 100, broken down into 4 transparent components. Scores depend on the candidate pool because TF-IDF inverse document frequencies (IDF) are calculated across the active candidate corpus and the job description (the number of documents in the corpus, `idfDocCount`, is recorded in the stored evidence).
  
  | Component | Standard Weight (`hasMustHaves = true`) | Neutral Unstated Exp (`hasMustHaves = true`) | No-Must-Have Fallback (`hasMustHaves = false`) | No-Must + Unstated Exp Fallback | Description |
  | :--- | :--- | :--- | :--- | :--- | :--- |
  | **Must-Have Skills** | **50%** (`0.50`) | **58.82%** ($10/17 \approx 0.5882$) | 0% | 0% | Proportion of job's must-have skills matched by candidate. |
  | **Nice-To-Have Skills** | **20%** (`0.20`) | **23.53%** ($4/17 \approx 0.2353$) | **60%** (`0.60`) | **75%** ($0.75$) | Proportion of nice-to-have skills matched by candidate. |
  | **Experience Alignment** | **15%** (`0.15`) | **0%** (omitted, neutral) | **20%** (`0.20`) | **0%** (omitted, neutral) | Explicitly stated years vs. required years. Met = 100%, below = partial credit (`stated/required * 100`). Unstated = neutral: left out of scoring and remaining weights are rescaled so they sum to 1. |
  | **Text TF-IDF Cos Similarity** | **15%** (`0.15`) | **17.65%** ($3/17 \approx 0.1765$) | **20%** (`0.20`) | **25%** ($0.25$) | Plain JS TF-IDF with sublinear TF ($1 + \ln(f)$) and smooth IDF ($\ln((1+N)/(1+df)) + 1$) over candidate corpus + job document. |
  | **Total Weight** | **1.00** (`100%`) | **1.00** (`100%`) | **1.00** (`100%`) | **1.00** (`100%`) | All weight sets sum to exactly 1.0. |

  **Formulas**:
  - *Standard overall score*:
    $$S_{\text{overall}} = 0.50 \cdot S_{\text{must}} + 0.20 \cdot S_{\text{nice}} + 0.15 \cdot S_{\text{exp}} + 0.15 \cdot S_{\text{sim}}$$
  - *Neutral unstated experience overall score* ($S_{\text{exp}}$ omitted, weights divided by $0.85$):
    $$S_{\text{overall}} = \frac{0.50}{0.85} \cdot S_{\text{must}} + \frac{0.20}{0.85} \cdot S_{\text{nice}} + \frac{0.15}{0.85} \cdot S_{\text{sim}}$$
  - *No-must-have fallback overall score*:
    $$S_{\text{overall}} = 0.60 \cdot S_{\text{nice}} + 0.20 \cdot S_{\text{exp}} + 0.20 \cdot S_{\text{sim}}$$
  - *No-must-have + unstated experience overall score* ($S_{\text{exp}}$ omitted, weights divided by $0.80$):
    $$S_{\text{overall}} = 0.75 \cdot S_{\text{nice}} + 0.25 \cdot S_{\text{sim}}$$

- **PII-Safe Document Construction Approach**:
  - Candidate text documents are constructed strictly from non-PII components: canonical skill names and categories, degree names, certifications, and isolated resume sections (`Skills`, `Experience`, `Projects`, `Summary`).
  - Contact headers, candidate names, email addresses, phone numbers, and profile URLs are strictly omitted before tokenization.
- **Actionable Concerns List**:
  - Plain-language feedback explaining gaps (e.g. `"Missing must-have: SQL"`, `"Below minimum experience (stated 2, needs 5)"`, `"Experience not stated"`, `"Matched an ambiguous skill: Spring Framework, check context"`, `"No skills detected in resume"`, `"Resume needs manual review"`).
  - Never outputs recommendations to reject.
- **Storage & Idempotency**:
  - Saved to `match_results` via repository (`one row per candidate, job, and matcher version`).
  - Running repeatedly is idempotent (does not write or log audit entries if scores and evidence are unchanged).
  - Stored evidence contains only skill names, counts, and numbers (no resume text or PII).
  - Audit log entries record field names and IDs only.
- **CLI Tooling (`scripts/talent-match.js`)**:
  - `node scripts/talent-match.js --job <id> [--top N] [--save] [--show-names] [--db <path>]`
  - Read-only by default (`query_only = ON`). Candidate names hidden unless `--show-names` is passed. `--save` commits match results to the database. Refuses non-existent databases.

### 8.6 Evaluation Harness, Blind Split, and Feature Export (Step 8c)
- **Label Template (`scripts/talent-label-template.js`)**:
  - Generates `data/labels/label-template.csv` with one row per candidate and confirmed open job.
  - Columns: `candidate_id, job_id, job_title, fit, rater, notes` (and optional `resume_filename` with `--with-filenames` for local manual review only).
  - Strictly omits candidate names, email addresses, and phone numbers.
  - Never overwrites an existing template file without `--force`.
- **Label Validation (`server/talent/eval/labelLoader.js`)**:
  - Rejects: `fit` outside 0 to 3, duplicate rows for the same candidate/job/rater, unknown candidate or job IDs, and erased candidates.
  - Skips empty `fit` rows with an explicit count.
  - Inter-rater agreement: calculates exact match % and within-1-point % across multiple raters for the same pair.
  - Aggregates multi-rater fits by average rounded down (`Math.floor(sum / count)`).
- **Blind Split and Folds (`scripts/talent-split.js`)**:
  - Generates `data/labels/split.json` partitioned into dev (e.g. 70%) and test (e.g. 30%), and partitions dev resumes into $K$ cross-validation folds (default 5).
  - Grouped strictly by resume: a resume NEVER appears in two folds or in both dev and test.
  - 100% deterministic for a given random seed.
  - Never changes once written unless `--force`.
  - **Blind-Set Rule**: Developers and models must NEVER inspect, evaluate, or tune against the test set during iterative development.
  - Evaluating on the test set requires `--confirm-test` and appends an audit line (date, system name) to `data/labels/test-runs.log` so test snooping is permanently visible.
- **Model Shipping Criterion**:
  - A new or outside machine learning model ships to production ONLY if it statistically beats `baseline-1` on the blind test set with a 95% bootstrap confidence interval that clears it.
- **Metrics & Formulas**:
  - **Precision@K**: $\frac{|\{i \le K : \text{fit}_i \ge 2\}|}{K}$ (relevant defined as fit $\ge 2$).
  - **Recall@K**: $\frac{|\{i \le K : \text{fit}_i \ge 2\}|}{\text{total relevant for this job}}$.
  - **DCG@K**: $\sum_{i=1}^K \frac{\text{fit}_i}{\log_2(i + 1)}$.
  - **IDCG@K**: DCG@K of the ideal descending sort of all available fits for this job.
  - **NDCG@K**: $\frac{\text{DCG}@K}{\text{IDCG}@K}$.
  - Any job with no relevant candidates (0 candidates with fit $\ge 2$) prints `"n/a"`, never 0.
  - **Spearman Correlation ($r_s$)**: Pearson correlation across fractional ranks of predicted scores and human fits.
  - **Overall NDCG@5 Confidence Interval**: 95% percentile interval computed by cluster bootstrap resampling resumes across 1000 rounds with a fixed random seed.
- **Outside Model Scoring (`scripts/talent-eval.js --scores <csv>`)**:
  - Evaluates outside model prediction CSVs (`candidate_id, job_id, score`).
  - Strict validation: rejects unknown IDs, duplicate pairs, and missing required pairs.
- **Feature & Dataset Export (`scripts/talent-export-features.js`)**:
  - Exports `ml/data/features.csv` and optional `ml/data/dataset.csv` (when `--with-labels` is passed).
  - Columns:
    - `candidate_id`: Candidate identifier.
    - `job_id`: Job requirement identifier.
    - `must_coverage`: Float $[0.0, 1.0]$, share of must-have skills matched.
    - `must_missing_count`: Integer, count of missing must-have skills.
    - `nice_coverage`: Float $[0.0, 1.0]$, share of nice-to-have skills matched.
    - `nice_missing_count`: Integer, count of missing nice-to-have skills.
    - `ambiguous_skill_count`: Integer, count of ambiguous skills candidate possesses.
    - `experience_status`: Categorical (`met`, `below`, `not_stated`, `not_required`).
    - `candidate_years`: Numeric stated experience years (empty string if not stated).
    - `job_min_years`: Numeric minimum experience requirement (empty string if none).
    - `experience_gap_years`: Numeric gap `job_min_years - candidate_years` (empty string if either missing).
    - `text_similarity`: Float $[0.0, 1.0]$, TF-IDF cosine similarity.
    - `skills_detected_count`: Integer, total skills found in candidate profile.
    - `certification_match_count`: Integer, certifications matching job requirements.
    - `education_level_match`: `1` if candidate education level $\ge$ job requirement, `0` if below, empty string if job specifies no education requirement (compares level only, never institution).
    - `baseline_score`: Float $[0.0, 100.0]$, baseline-1 matcher overall score.
    - `skill_only_score`: Float $[0.0, 100.0]$, pure skills-coverage score.
    - *(When `--with-labels` is passed for `dataset.csv`)*:
      - `fit`: Agreed human relevance label ($0, 1, 2, 3$).
      - `rater_count`: Number of raters who evaluated this pair.
      - `split`: Split membership (`dev` or `test`).
      - `fold`: Cross-validation fold integer ($1 \dots K$ for dev, empty for test).
  - Non-Leakage Rule (`--idf-from-set dev`): Fits TF-IDF word weights on `dev` resumes only, avoiding data leakage from test resumes.

### 8.7 Local Benchmark Samples and Privacy Isolation (Step 8d)

- **Machine-Local Storage Rule**:
  - Real resumes stay strictly local on this machine in gitignored folders (`local-samples/` and `data/talent-resumes/`). They must never be committed to source control or sent over the network.
- **Candidate Origin & Status**:
  - The `candidates` table represents local benchmark samples with `status = 'local_sample'`. Because `candidates.status` defaults to `'active'` without SQL enum restrictions, origin marking is fully supported without schema migration.
- **Pseudonymization & Contact Rule**:
  - Candidate names are stored strictly as pseudonyms based on the file checksum: `Sample <8-char-hex>` (e.g. `Sample 3f9a1c2b`). Real candidate names are never stored.
  - Candidate deduplication and contact constraints require at least one normalized email or phone. These details are extracted from the resume text; resumes without valid contact details are safely skipped.
- **Safe Pipeline & Managed Copies**:
  - Original resume files are never modified, moved, or deleted.
  - When imported (`--commit`), files are copied into managed storage at `data/talent-resumes/<sha256>.<format>`.
  - Format is detected by file content (magic bytes), not file extension. Supported formats: PDF, DOCX, DOC. RTF and unrecognized formats are skipped with clear reasons.
  - Text, links, and profile extraction are run sequentially offline.
  - Idempotency: resumes with duplicate SHA-256 are skipped; candidates with matching emails or phones are reused.
- **Purge Mode (`--purge-samples`)**:
  - Dry run by default; requires `--yes` to execute.
  - Calls `anonymiseCandidate` on all candidates with `status = 'local_sample'`.
  - Deletes only managed copies residing strictly within `data/talent-resumes/`. Never touches the original folder or any path outside managed storage.
- **Spearman Correlation Threshold**:
  - In evaluation reports, Spearman correlation returns `n/a` (`null`) for jobs with fewer than 3 labelled pairs, preventing misleading correlation values from tiny sample sets.

### 8.5 Synthetic Rehearsal Pipeline & Safety Isolation
- **Rehearsal Pipeline Runner (`scripts/talent-rehearsal.js`)**:
  - Executes the full 11-step end-to-end rehearsal: jobs import, candidate pack ingestion, baseline matching for 5 roles, label template generation, synthetic labeling with seeded noise and dual raters, blind dev/test split, dev evaluation, feature/dataset export, and extraction accuracy verification.
  - Supports `--reset` to cleanly remove rehearsal artifacts, `--db=<path>` for database selection, and `--seed=<num>` (default 42) for deterministic labeling and split.
- **Data Generators (`scripts/rehearsal-build-csv-pack.js`, `scripts/rehearsal-build-synthetic.js`)**:
  - `rehearsal-build-csv-pack.js`: Selects 30 resumes from `local-samples/Resume.csv` across IT, Engineering, and Consultant categories. Scrubs all contact info into `sampleNN@example.com`, `+9198765432NN`, `https://example.com/portfolio`. Generates alternating PDF and DOCX files.
  - `rehearsal-build-synthetic.js`: Deterministically generates 30 synthetic candidate files across 5 roles (15 core archetypes: strong, borderline, weak) and 15 edge cases (no-contact, unstated experience, link annotations, hyperlinks, scanned PDF, ambiguous Spring in prose vs tech, cross-role IT, combinations). Emits `answer-key.csv` with true skills, experience, and link counts.
- **Strict Isolation & Zero PII Leak**:
  - The rehearsal runs exclusively against `data/rehearsal/talent-rehearsal.db` and managed files in `data/rehearsal/managed/`.
  - Production database (`data/talent/talent.sqlite`) and production requirements (`data/job-requirements.json`) are never opened, created, or modified.
  - All rehearsal outputs (`data/rehearsal/`, `local-samples/`, `ml/data/`) are fully covered by `.gitignore`.
  - Rehearsal logs never output resume text, names, emails, or phone numbers—reporting only aggregate counts and skill names.

### 8.8 Machine Learning Model Comparison and Verification (Step 8f)

- **Architecture & Offline Comparison**:
  - Offline model exploration is implemented in Python under `ml/` (`ml/train_compare.py`, `ml/features.py`, `ml/metrics.py`).
  - Python virtual environment is isolated at `ml/.venv/` (gitignored), with strictly approved, pinned dependencies in `ml/requirements.txt` (`pandas`, `numpy`, `scikit-learn`, `lightgbm`, `matplotlib`).
  - **Zero Server Wiring**: Machine learning models are strictly offline benchmarking tools. No model is wired into the Node server, and the production matcher and schema remain completely unchanged.
- **Rehearsal Safety & Banner**:
  - Whenever dataset or output paths contain `"rehearsal"`, every report, printout, and summary prominently displays:
    `REHEARSAL DATA, results do not measure real ranking quality.`
- **Systems Evaluated**:
  1. `random`: Uniform pseudo-random ranking score $[0, 100]$.
  2. `skill_only_score`: Pure skill coverage score from candidate export.
  3. `baseline_score`: Deterministic rule-based matcher (`baseline-1`).
  4. `mean_predictor`: Constant predictor predicting mean training fit.
  5. `Ridge`: Regularized linear regression with inner CV alpha tuning (`RidgeCV(alphas=[0.01, 0.1, 1.0, 10.0, 100.0])`).
  6. `Logistic`: L2-regularized logistic regression on binary relevance (`fit >= 2`), using predicted probability as score.
  7. `Random Forest`: `RandomForestRegressor(n_estimators=100, max_depth=4, min_samples_leaf=5, random_state=seed)`.
  8. `LightGBM Regressor`: `LGBMRegressor(num_leaves=7, max_depth=3, n_estimators=100, min_child_samples=10, random_state=seed)`. Skipped if dev set has $< 300$ rows to avoid small-N overfitting.
  9. `LightGBM Ranker`: `LGBMRanker(objective="lambdarank", num_leaves=7, n_estimators=100, min_child_samples=10, random_state=seed)`. Skipped if dataset has $< 15$ jobs to ensure sufficient query groups.
- **Feature Pipeline & Neutral Fills (One Column Per Signal)**:
  - Runs twice for all trained models: `with_experience` and `no_experience`.
  - Base numeric features: `must_coverage`, `must_missing_count`, `nice_coverage`, `nice_missing_count`, `ambiguous_skill_count`, `text_similarity`, `skills_detected_count`, `certification_match_count`.
  - Experience group features: `candidate_years`, `job_min_years`, `experience_gap_years`, and one-hot `experience_status` flags (`met`, `below`).
  - Missing indicator pattern & Deduplication: Each numeric feature receives an explicit missing indicator (`<name>_missing` $= 1.0$ if null, $0.0$ if present) and neutral fill ($0.0$ for counts/coverages/years). To ensure exactly one column carries each piece of information without multicollinearity or duplicate weights:
    - `candidate_years_missing` carries the single signal that experience was not stated / missing.
    - `experience_gap_years` missingness is identical to `candidate_years`, so no redundant `experience_gap_years_missing` column is created.
    - `experience_status_not_stated` is identical to `candidate_years_missing`, so only `experience_status_met` and `experience_status_below` are created.
  - Protected exclusions: Excludes identifiers (`candidate_id`, `job_id`), partitions (`split`, `fold`), target labels (`fit`, `rater_count`), benchmark scores (`baseline_score`, `skill_only_score`), and all demographic/institutional attributes.
- **Cross-Validation & Blind Test Governance**:
  - Candidate-Grouped 5-Fold CV: Candidates are grouped by `fold`, guaranteeing zero candidate overlap between training and validation folds.
  - Leave-One-Job-Out (LOJO) CV: Evaluates all models (including baselines: `random`, `skill_only_score`, `baseline_score`, and out-of-job `mean_predictor`) across held-out jobs to measure role transferability.
  - Results reporting: `results.csv` and `results.md` provide side-by-side comparisons of Grouped 5-Fold and LOJO metrics for all systems with and without experience features.
  - Blind Test Lock: The blind test set is strictly untouched during training and tuning. Evaluating on test requires `--final --confirm-test`, appending an audit entry to `data/labels/test-runs.log`.
- **Metrics & Parity Cross-Check**:
  - Metric computation in Python (`ml/metrics.py`) is verified against shared ground truth fixtures in `test/fixtures/metric-vectors.json`.
  - Reports macro-averaged NDCG@3, NDCG@5 (with candidate-resampled 95% bootstrap intervals), P@3, P@5, R@5, Spearman rank correlation, MAE, RMSE, R², and paired difference $\Delta$ vs `baseline_score`.
  - Parity cross-check: Out-of-fold predictions exported to CSV (`preds_Ridge_with_exp.csv`) and loaded into Node's `scripts/talent-eval.js --scores` yield exactly identical overall NDCG@5 (difference $< 10^{-9}$).
- **Production Artifact (`ml/models/model-1.json`)**:
  - Exports a transparent, auditable linear model representation containing: `intercept`, `coefficients`, `feature_order`, `fill_rules`, and `arithmetic_rule`.
  - Provably marked with `rehearsal_only: true`, `rehearsal_warning`, and explanatory note preventing real-world ranking use when trained on rehearsal data.
  - Computable without machine learning libraries using standard arithmetic:
    $$\text{prediction} = \text{intercept} + \sum_{i} (\text{coef}_i \times \text{feature}_i)$$
  - **Model Isolation (Step 8g)**: Model training outputs `model-1.json` strictly to the run's `--out` directory by default. Promotion to `ml/models/model-1.json` requires an explicit `--publish-model` flag, and warns prominently if the training data path contains "rehearsal" or "synthetic" to prevent accidental promotion.

### Step 8g Refinements: Extractor & Matcher Robustness
1. **Unstated Experience Neutrality**:
   - Fixed repository `listResumes({ candidateId })` filtering: previously returned all resumes in the database, causing unstated candidate profiles to fall back to the first loaded resume (`resume-01` with experience 5).
   - When experience is unstated and date ranges are absent, `experienceScore = null` (neutral), rescaling weights without penalizing candidates.
2. **Extended Stated Years Formats**:
   - Extractor handles variations including `<Role>, N years`, `N years in the field`, `N+ years on <Tech>`, and `with N years in <Domain>`, while preserving all prior patterns.
3. **Date-Based Experience & Interval Merging**:
   - When no total years is stated, extracts employment date ranges (month and year, "Present" allowed) from experience sections.
   - Merges contiguous and overlapping intervals inclusive of discrete calendar months.
   - Sets `experienceSource: "from dates"`.
   - If stated experience and date ranges differ by $> 2$ years, the stated value is preserved for scoring while surfacing an explanatory concern (`Experience discrepancy: stated X years, but date ranges total Y years`).
4. **Section Awareness & Learning Isolation**:
   - Headings such as `Currently Learning`, `Planning to learn`, `Courses in progress`, and `Interests` isolate skills into `learningSkills` (`levelOfEvidence: "learning_only"`).
   - Skills appearing only under learning sections are excluded from active `skills`, preventing them from satisfying must-have job requirements, and surface an informational concern (`Skills in learning/study sections only (not counted): ...`).
5. **High Skill Count & Evidence Auditing**:
   - Detects keyword stuffing when $> 40$ skills are detected (`Unusually high skill count: ... (>40 threshold), potential keyword stuffing`).
   - Audits low evidence when $\ge 15$ skills are detected and $\ge 80\%$ appear in the skills list only with no project or employment evidence.
   - Both concerns are surfaced purely for recruiter review with zero algorithmic score alteration.

### Step 10a (Draft): Owner Test Pack for Real Resumes (`data/real/`)
- **Strict Local Isolation**: `data/real/` (including `data/real/talent-real.db` and `data/real/<run-name>/`) and `local-samples/real-resumes/` are gitignored.
- **Pre-Check Import (`scripts/talent-real-import.js`)**: Scans `local-samples/real-resumes/` for file count, readability, and real-looking contact info without printing addresses/numbers. Dry-run by default; requires `--yes` to import into `data/real/talent-real.db`.
- **Anonymised Demo Report (`scripts/talent-demo.js --real-local`)**: Enforces `data/real/` DB and output paths (refusing `data/talent/talent.sqlite` and tracked paths), renders pseudonyms only, and displays `"Real resumes, anonymised, for internal testing only. Not for sharing outside the team."`.
- **Rating Sheet & Owner Summary**: `scripts/talent-real-rating-sheet.js` generates `rating-sheet.csv` (applied role + up to 2 random roles) and `rating-instructions.txt`; `scripts/talent-owner-summary.js` writes plain-language `summary.md` against `data/real/acceptance.json` on the DEV split only (`--set test` requires `--confirm-test` and logs to `data/labels/test-runs.log`).

### Step 10b: Secure Talent Admin Backend (`/api/admin/talent/*`)
- **Disabled by Default**: All routes return `404` unless `TALENT_ADMIN_ENABLED=true` and `TALENT_ADMIN_KEY` ($\ge 24$ chars) are set; authenticated via Bearer token (`crypto.timingSafeEqual`) with failed-attempt rate limiting.
- **Migration 005 (`005_talent_settings.sql`)**: Adds `talent_settings` (`key`, `value`, `updated_at`). API keys are encrypted at rest with AES-256-GCM using `TALENT_SETTINGS_MASTER_KEY` ($\ge 32$ bytes) and are write-only (only `apiKeySet` and `apiKeyLast4` are exposed). Stored settings override `TALENT_LLM_*` fallbacks; `LLM_*` is never read.
- **URL Allowlist & SSRF Guard**: `baseUrl` must be `https://`, in `TALENT_LLM_URL_ALLOWLIST` (default `integrate.api.nvidia.com`), and must not resolve to private, loopback, or link-local IP addresses.
- **Endpoints**: `GET/PUT /settings`, `POST /settings/test-connection`, `GET /models`, `POST /upload` (5 MB max, magic-byte checked PDF/DOCX/DOC, worker-extracted, rules-profiled), `GET /candidates`, `GET /candidate/:id` (pseudonyms only, no PII), `POST /candidate/:id/match?job=ID`, `POST /candidate/:id/ai-analysis` (add-only `"suggested, needs review"` quotes; never alters score/years), `DELETE /candidate/:id` (anonymises & removes managed file), `GET /audit` (field names & IDs only).

### Step 10c: Talent Admin UI (`site/leads.html`, `public/talent-ui.js`, `public/talent-escape.js`)
- Adds a `Talent` nav button and `#viewTalent` container to `site/leads.html` without altering the existing `Leads` or `Job openings` views.
- Uses a separate `sessionStorage` key (`fsds_talent_admin_key`, cleared on sign out) and shows `"The talent screen is switched off on this server."` on HTTP `404`.
- Serves `public/talent-escape.js` and `public/talent-ui.js` via explicit routes (`/admin/talent-escape.js`, `/admin/talent-ui.js`) and renders all resume/AI text via `textContent` / DOM creation (never `innerHTML`).

---

## 9. Open Decisions

1. **Lead File Retention vs. Candidate Retention**:
   - The existing website retention policy (`config.LEADS_RETENTION_DAYS`, default 90 days or 100 years in development) deletes lead files by age in `fileStore.cleanup()`.
   - Talent Intelligence candidate profiles and resume rows outlive this cleanup by design, meaning `resumes.storage_path` may eventually point to a file that was removed by lead cleanup.
   - The platform owner must establish a comprehensive candidate data retention policy (e.g. archiving files before lead purge or defining a synchronized candidate retention schedule).

---

## 10. Implementation Roadmap
- **Step 1**: Git, environment, and foundational directory structure (Completed)
- **Step 2**: Agent rules (`AGENTS.md`), architecture specifications, and workflow skills (Completed)
- **Step 3**: Domain schemas, normalizers, and entity validators (Completed)
- **Step 4**: Storage and repository layer with `node:sqlite`, migrations, and atomic backups (Completed & Hardened)
- **Step 5**: Resume upload, applications tracking, and intake hook in `server/app.js` (Multer memory storage, format detection, deduplication, non-blocking hook) (Completed)
- **Step 6**: Text extraction pipeline (`unpdf`, `mammoth`, `word-extractor`, worker threads, 20s timeout, safety checks, CLI script) (Completed)
- **Step 6b**: Candidate profile links (no-fetch rule, sanitization, classification, idempotency, cross-candidate shared link audits) (Completed)
- **Step 7**: Skills taxonomy and candidate profile extraction (rule-based, boundary-safe, migration 004, skills sync, status transitions, CLI scripts) (Completed)
- **Step 8**: Job requirement profiles and baseline matcher engine
- **Step 9**: Idempotent migration of existing leads into candidates (with `--dry-run` flag; matches leads by `lead_id` to prevent duplicate ingestion of existing leads)
- **Step 10**: Admin API endpoints and recruiter dashboard review workflow


## Admin sign-in, roles and the admin database

All of this is OFF unless `ADMIN_GOOGLE_ENABLED=true`. With it off, the admin panel works exactly as before with the access key.

**Settings (names only; values live in `.env`)**: `ADMIN_GOOGLE_ENABLED`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `ADMIN_PUBLIC_URL`, `INITIAL_OWNER_EMAIL`, `ADMIN_DB_PATH` (default `data/admin/admin.sqlite`, git-ignored). `ADMIN_KEY` stays as the emergency key. `TALENT_ADMIN_ENABLED` is the only switch signed-in users need for Talent.

**Code**
- `server/admin/store.js`: opens the separate admin SQLite database, runs `server/admin/migrations/*.sql` (its own folder; talent migrations 001 to 005 are untouched) and holds the store. Tables: `admin_users`, `allowed_domains`, `admin_sessions` (sha256 of the token only), `admin_audit`.
- `server/admin/auth.js`: Google authorization code flow with PKCE, state and nonce; ID token checks (issuer, audience, expiry, nonce, `email_verified`); sessions; CSRF; the user, domain and audit routes (owner only).
- `server/admin/googleClient.js`: the real Google client (`google-auth-library`). Tests replace it with a stub.
- `public/admin-shell.js` and `public/admin-settings.js`: navigation, account menu, Integrations, Careers lead list and the Settings page. They use `textContent` only.

**Who may sign in**: (a) an exact email in `admin_users` that is active, or (b) an email whose domain is in `allowed_domains` (active) and the Google token carries a hosted-domain claim equal to that domain. A personal Gmail address can only pass (a). `INITIAL_OWNER_EMAIL` becomes the first owner only when no owner exists. Anything else shows one neutral message; the log and audit table keep a reason code only, never the email.

**Roles**: owner (everything, plus users, settings, domains), recruiter (Leads, Careers, Talent), viewer (read-only Leads and Careers). The last active owner cannot be switched off, demoted or removed. The server enforces roles on every route; the page only hides what a role cannot use.

**Sessions and CSRF**: 32 random bytes, only the sha256 stored, cookie `HttpOnly`, `SameSite=Lax`, `Secure` in production, 8 hours, a new session on each sign-in, deleted on sign-out. Every state-changing request that uses a session must send the `X-CSRF-Token` header (fetched from `GET /api/admin/me`). Requests using the emergency key as a Bearer token need no CSRF token; they count as owner and are audited as `emergency-key`.

**Admin pages**: Leads, Careers (job openings plus leads from the careers page), Talent, Integrations (placeholder for LinkedIn, Naukri and Indeed; none connected) and Settings (owner only: users and access, allowed domains, AI settings, system status, recent activity).
