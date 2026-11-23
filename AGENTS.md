# FSDS Talent Intelligence & Candidate Matching — Agent Guidelines

## Stack & Environment
- **Runtime**: Node.js >= 22.13 (enforces native `node:sqlite`).
- **Backend**: Express 4, native `node:sqlite` (`DatabaseSync` with `PRAGMA journal_mode=WAL` and `PRAGMA foreign_keys=ON`), Multer for in-memory file validation.
- **Text Extraction**: `pdf-parse`, `mammoth`, binary/RTF stream parsers.
- **Frontend / Client**: Vanilla HTML5/CSS3/JavaScript (Careers page, Chatbot widget, Admin panel).
- **Testing**: Node.js native test runner (`node --test --test-reporter=spec`), Supertest.

## Project Layout
```
fsds-website (2)/fsds-website/
├── config.js                 # Environment configuration (safe fallbacks, no secrets)
├── package.json              # Dependencies and scripts (engines >= 22.13)
├── server/
│   ├── app.js                # Express app factory, middleware, existing public & admin routes
│   ├── server.js             # Server entry point
│   ├── openings.js           # Existing job openings management
│   ├── storage/              # Existing fileStore and memoryStore for leads
│   └── talent/               # ALL new Talent Intelligence code
│       ├── db/               # SQLite connection, migrator, migrations (001_init.sql)
│       ├── repository/       # ITalentRepository, SqliteTalentRepository, InMemoryTalentRepository
│       ├── models/           # Entity definitions & types
│       ├── schemas/          # Versioned JSON schemas & validators (v1.0)
│       ├── intake/           # Deduplication, upload validation, intake hooks
│       ├── extraction/       # Resume text extraction (PDF, DOCX, DOC) & OCR detection
│       ├── jobs/             # Job requirement profiling
│       ├── matching/         # Matcher interface & baseline TF-IDF/cosine engine
│       ├── migration/        # Safe, idempotent migration from leads
│       └── api/              # Admin endpoints under /api/admin/talent/
├── data/
│   ├── conversation.json     # Chatbot dialog flows (tracked)
│   ├── openings.json         # Public job openings (tracked)
│   ├── resources.json        # Resource options (tracked)
│   ├── knowledge/            # Knowledge base markdown/text files (tracked)
│   └── talent/               # SQLite database & talent artifacts (IGNORED in git)
├── scripts/
│   └── backup-talent-db.js   # Atomic VACUUM INTO backup script
├── leads/                    # Incoming lead submissions & uploaded files (IGNORED in git)
├── site/                     # Static site pages (index.html, careers.html, leads.html)
├── public/                   # Chatbot client bundle and validation scripts
├── test/                     # Test suites (run via npm test)
├── docs/                     # Architecture & technical documentation
└── .agents/skills/           # Agent workflow skills
```

## Data Entities (Eight Entities + Audit Log)
All entities carry unique IDs (`crypto.randomUUID()`) and ISO `createdAt` / `updatedAt` timestamps:
1. **Candidates**: Core profile, contact info (requires at least one normalized email or phone), current title, experience.
2. **Resumes**: Uploaded file metadata, SHA-256 hash, extracted text, extraction history, processing status.
3. **Jobs**: Built on opening fields plus mandatory/preferred skills, min/max experience (number or null), education, priority.
4. **CandidateSkills**: Extracted skills with evidence level (`mentioned`, `shown_in_project`, `verified_by_recruiter`) and source location.
5. **MatchResults**: Candidate-to-Job score breakdown, matched skills, missing mandatory skills, evidence, concerns, matcher version.
6. **RecruitmentStages**: Stage history (`screening`, `shortlisted`, `interview`, `offer`, `joined`, `rejected`).
7. **RecruiterReviews**: Human decisions (`shortlist`, `reject`, `hold`, `hire`), mandatory reason for reject and hold (training labels, optional for shortlist/hire), reviewer identity, timestamp.
8. **Applications**: Submissions linking candidate, lead ID, source (`careers` or `chatbot`), role text, applied at timestamp, and optional job and resume IDs. Partial unique index on non-empty `lead_id`.
- **AuditLog**: Immutable append-only ledger of changes (`entityType`, `entityId`, `action`, `changes`, `actor`, `timestamp`). `changes` stores only field names and entity IDs, never personal data values.

## Strict Privacy & Compliance Rules
- **No PII in Audit Logs**: `audit_log.changes` stores only field names and entity IDs — never the values of name, email, phone, resume text, or notes.
- **Candidate Anonymisation**: `anonymiseCandidate(id, actor)` erases personal fields: sets `name = 'Erased'`, `erased_at` to a UTC ISO timestamp, blanks email, phone, normalized contact fields, current title, location, deletes all `candidate_links` rows, blanks resume `extracted_text`, filename, and `extraction_history`, clears stage and review notes, sets review reason for reject/hold to `"erased"`, sets skill `source_location` to `NULL`, blanks match evidence and concerns to `[]`, and blanks application `role_text` to `''` (as free-text role titles can hold personal data). Preserves entity IDs, recruitment stages, application linkages, and recruiter decisions. Physical file and lead JSON deletion is handled by caller; it returns `{ candidate, storagePathsToDelete, leadIdsToDelete }`.
- **Strict No-Fetch Rule for Links**: Links found in resumes are stored, NEVER fetched. The system must make NO outbound request about a candidate or to any URL found in a resume: no fetch, no scraping, no redirect following, no DNS lookups, no enrichment (reasons: SSRF prevention from untrusted files, LinkedIn terms of service compliance, privacy). Recruiters open links manually.
- **Note for Step 9 (Link Display)**: Links rendered in the recruiter UI must strictly use `target="_blank" rel="noopener noreferrer nofollow"` and only after the URL scheme is re-verified (`http:` or `https:` only).
- **No PII Logging**: Never log or print candidate names, phone numbers, emails, addresses, resume text, or extracted profile URLs.
- **No External Text Transmission**: Never transmit resume text or candidate profiles to external services or third-party APIs.
- **No Secret Exposure**: Never touch, print, log, or commit `.env`.
- **Restricted Access**: Resume files and contact details are accessible only by authenticated admins with Bearer `ADMIN_KEY`.

## Strict Behavioral Rules
- **Schema Migration Freeze**: `001_init.sql` and `002_applications.sql` are permanently frozen; `003_candidate_links.sql` adds the `candidate_links` table. All future database schema changes must be added as `004_*.sql` and subsequent numbered migration scripts.
- **No Automated Rejection**: A human recruiter makes all final hiring decisions. Nothing is ever rejected automatically.
- **Unverified Skill Default**: Skills parsed from resumes default to `mentioned` or `shown_in_project`. Only a recruiter can mark a skill `verified_by_recruiter`.
- **Deduplication Boundary & Conflict Detection**: Candidates are merged only by normalized email or normalized phone. Email and phone are looked up separately in `saveIntakeApplication`. If an incoming application has an email matching candidate A and a phone matching candidate B, it is flagged as a `conflict`, no modifications are made, and an audit entry is written.
- **Cross-Candidate Shared Profile Links**: If a profile link URL matches an existing link belonging to another candidate, the system does NOT merge the candidates (merging is strictly email and phone). It records the link for the new candidate and writes an audit entry with `action: "shared_profile_link"` recording both candidate IDs only.
- **Intake Hook Isolation & Idempotency**: Only `topic === "Jobs"` leads reach talent code. Resources and Projects leads must NEVER reach talent code. Intake checks `findApplicationByLeadId(record.id)`; ingesting the same lead twice is a safe no-op (`already_processed`). Step 8 lead migration matches leads by `lead_id` to prevent duplicate ingestion.
- **Resume Deduplication**: Same SHA-256 for the same candidate produces no second resume row (logs `duplicate_resume_ignored`), but still attaches a new application row. Same SHA-256 for different candidates never merges them (logs `duplicate_hash_different_candidate` with both candidate IDs).
- **Non-Breaking Intake Hook**: The careers and chatbot hooks into talent intake execute after the HTTP response is sent, inside a safe try/catch block behind `TALENT_INTAKE_ENABLED`, so intake failures never interrupt candidate applications. Resume is optional in `saveIntakeApplication`. Format is detected via magic bytes; applicants are never rejected based on detected format. RTF and unknown formats are tagged as `Review Required`.
- **Text Extraction Pipeline**: Text extraction from uploaded resumes is isolated in worker threads (`node:worker_threads`) with strict resource limits and a 20s hard timeout, processed through a serial queue (`ExtractorQueue`) to avoid memory spikes. Safety checks enforce non-empty file existence, DOCX zip bomb limits (max 500 entries, max 50MB uncompressed, max 100:1 ratio), PDF page limits (max 30 pages), encrypted PDF detection ("password protected"), and scanned PDF detection (<100 chars/page or <200 chars total -> "needs OCR"). Text is cleaned via Unicode NFC, control characters stripped (preserving `\n` and `\t`), whitespace collapsed, and capped at 200,000 characters. Status transitions `Uploaded` -> `Processing` -> `Extracted` | `Review Required` | `Failed` (`Completed` is strictly reserved for Step 7). All status updates, extracted links, and extraction histories run atomically in transactions with audit log entries recording field names only (never resume text, URLs, or PII).
- **Extraction History Privacy**: `extraction_history` entries must never store raw exception messages (which can leak paths or file content). They store only short fixed error codes (`timeout`, `worker_crash`, `corrupt_zip`, `zip_bomb`, `parse_error`, `file_missing`) and the error class name (`error_class`), along with `links_found` count (never URLs).
- **PDF.js Log Verbosity**: Worker threads configure PDF.js with `verbosity: 0` (`VerbosityLevel.ERRORS`) to suppress harmless font fallback warnings and prevent log clutter.
- **Profile Link Extraction (Step 6b)**: Links are extracted from plain text (bare domains and HTTPS URLs; email addresses like `name@github.com` never produce links), PDF Link annotations (`page.getAnnotations({ intent: 'display' })`), and DOCX hyperlinks (`mammoth.convertToHtml` in worker, discarding HTML; `.doc` uses plain text pass only). Sanitization enforces `http`/`https` only, punycode hosts, strips tracking query parameters (`utm_*`, `fbclid`, `gclid`, `trk`, `ref`) and fragments, normalizes trailing slashes, caps at 25 links per resume, and classifies by platform (LinkedIn profile vs other, GitHub profile vs project, GitLab, Bitbucket, Kaggle, StackOverflow, LeetCode, HackerRank, CodeChef, CodeForces, HuggingFace, Medium, Behance, Dribbble, X/Twitter, or website/other). Shortened links (`bit.ly`, `lnkd.in`, etc.) are classified as `other` and never followed.

## Version Control & Git Rules
- Work exclusively on the `talent-foundation` branch.
- Make small, atomic commits after each verified step.
- Never commit `.env`, `leads/`, `data/talent/`, or `*.sqlite*`.
- **Exact `.gitignore` Rule**:
  `data/talent/`, `*.sqlite*`, and `local-samples/` are ignored. The rest of `data/` (`conversation.json`, `openings.json`, `resources.json`, `knowledge/`) is website content and remains tracked.

## Commands
- **Install dependencies**: `npm install`
- **Start development server**: `node server/server.js` (or `npm start`)
- **Start staging server on 3039**: `npm run start:stage`
- **Run test suite**: `npm test`
- **Backup talent database**: `node scripts/backup-talent-db.js`
- **Check talent database status**: `node scripts/talent-status.js`
- **Extract pending resumes**: `node scripts/talent-extract-pending.js [--limit=N] [--concurrency=N] [--dry-run]`
- **Try extraction DB-free**: `node scripts/talent-try-extract.js <folder>` (runs extraction on all PDF, DOCX, DOC, and RTF files in a folder without opening/creating a database; prints anonymized format, status, and link counts without printing file names or text)
