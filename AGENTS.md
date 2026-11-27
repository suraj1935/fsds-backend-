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
9. **CandidateProfiles**: Extracted candidate profiles linking candidate, resume (`UNIQUE`), taxonomy version, extractor version, skills found count, and structured profile JSON (strictly without name, email, phone, or links).
- **AuditLog**: Immutable append-only ledger of changes (`entityType`, `entityId`, `action`, `changes`, `actor`, `timestamp`). `changes` stores only field names and entity IDs, never personal data values.

## Strict Privacy & Compliance Rules
- **No PII in Audit Logs**: `audit_log.changes` stores only field names and entity IDs — never the values of name, email, phone, resume text, or notes.
- **Candidate Anonymisation**: `anonymiseCandidate(id, actor)` erases personal fields: sets `name = 'Erased'`, `erased_at` to a UTC ISO timestamp, blanks email, phone, normalized contact fields, current title, location, deletes all `candidate_links` rows, deletes all `candidate_profiles` rows, blanks resume `extracted_text`, filename, and `extraction_history`, clears stage and review notes, sets review reason for reject/hold to `"erased"`, sets skill `source_location` to `NULL`, blanks match evidence and concerns to `[]`, and blanks application `role_text` to `''` (as free-text role titles can hold personal data). Preserves entity IDs, recruitment stages, application linkages, and recruiter decisions. Physical file and lead JSON deletion is handled by caller; it returns `{ candidate, storagePathsToDelete, leadIdsToDelete }`.
- **No PII in Candidate Profiles**: `profile_json` must NEVER store candidate name, email, phone, location, or profile links. Validated by `validateCandidateProfileEntity`.
- **Strict No-Fetch Rule for Links**: Links found in resumes are stored, NEVER fetched. The system must make NO outbound request about a candidate or to any URL found in a resume: no fetch, no scraping, no redirect following, no DNS lookups, no enrichment (reasons: SSRF prevention from untrusted files, LinkedIn terms of service compliance, privacy). Recruiters open links manually.
- **Note for Step 10 (Link Display)**: Links rendered in the recruiter UI must strictly use `target="_blank" rel="noopener noreferrer nofollow"` and only after the URL scheme is re-verified (`http:` or `https:` only).
- **No PII Logging**: Never log or print candidate names, phone numbers, emails, addresses, resume text, or extracted profile URLs.
- **No External Text Transmission**: Never transmit resume text or candidate profiles to external services or third-party APIs. Zero machine learning, zero LLM calls, zero network calls during profile extraction.
- **No Secret Exposure**: Never touch, print, log, or commit `.env`.
- **Restricted Access**: Resume files and contact details are accessible only by authenticated admins with Bearer `ADMIN_KEY`.

## Strict Behavioral Rules
- **Schema Migration Freeze**: `001_init.sql`, `002_applications.sql`, and `003_candidate_links.sql` are permanently frozen; `004_candidate_profiles.sql` adds the `candidate_profiles` table. All future database schema changes must be added as `005_*.sql` and subsequent numbered migration scripts.
- **No Automated Rejection**: A human recruiter makes all final hiring decisions. Nothing is ever rejected automatically.
- **Unverified Skill Default**: Skills parsed from resumes default to `mentioned` or `shown_in_project`. Only a recruiter can mark a skill `verified_by_recruiter`. Machine extraction NEVER emits `verified_by_recruiter`.
- **Verified Skill Protection**: Re-running profile extraction on a resume replaces that resume's non-verified skills atomically, but NEVER overwrites or lowers a `verified_by_recruiter` skill.
- **Ambiguous Skills Boundary Strategy**: Ambiguous skill names (`C`, `R`, `Go`, `Java`, `Spring`, `Express`, `Swift`, `Excel`, `Scala`, `Rust`, `Ruby`) require exact case and are matched ONLY inside `Skills`, `Projects`, or `Experience` sections. Lowercase terms in prose (e.g. `"go to market"`, `"spring into action"`) or inside words (e.g. `"JavaScript"`) never match.
- **Explicit Experience Extraction**: Only explicit statements (e.g. `"5+ years of experience"`, `"over 8 years working as..."`, `"Experience: 6 years"`) are extracted. Date ranges are never calculated. Plausible bounds (1 to 50) apply. If candidate already has an `experience_years` value, machine extraction never overwrites it.
- **Status Transitions**: When profile extraction completes, resume transitions from `Extracted` to `Completed` if skills are found, or `Review Required` with reason `"no skills detected"` if no skills are found. `extraction_history` records counts and versions only, never text.
- **Deduplication Boundary & Conflict Detection**: Candidates are merged only by normalized email or normalized phone. Email and phone are looked up separately in `saveIntakeApplication`. If an incoming application has an email matching candidate A and a phone matching candidate B, it is flagged as a `conflict`, no modifications are made, and an audit entry is written.
- **Cross-Candidate Shared Profile Links**: If a profile link URL matches an existing link belonging to another candidate, the system does NOT merge the candidates (merging is strictly email and phone). It records the link for the new candidate and writes an audit entry with `action: "shared_profile_link"` recording both candidate IDs only.
- **Intake Hook Isolation & Idempotency**: Only `topic === "Jobs"` leads reach talent code. Resources and Projects leads must NEVER reach talent code. Intake checks `findApplicationByLeadId(record.id)`; ingesting the same lead twice is a safe no-op (`already_processed`). Step 9 lead migration matches leads by `lead_id` to prevent duplicate ingestion.
- **Resume Deduplication**: Same SHA-256 for the same candidate produces no second resume row (logs `duplicate_resume_ignored`), but still attaches a new application row. Same SHA-256 for different candidates never merges them (logs `duplicate_hash_different_candidate` with both candidate IDs).
- **Non-Breaking Intake Hook**: The careers and chatbot hooks into talent intake execute after the HTTP response is sent, inside a safe try/catch block behind `TALENT_INTAKE_ENABLED`, so intake failures never interrupt candidate applications. Resume is optional in `saveIntakeApplication`. Format is detected via magic bytes; applicants are never rejected based on detected format. RTF and unknown formats are tagged as `Review Required`.
- **Text Extraction Pipeline**: Text extraction from uploaded resumes is isolated in worker threads (`node:worker_threads`) with strict resource limits and a 20s hard timeout, processed through a serial queue (`ExtractorQueue`) to avoid memory spikes. Safety checks enforce non-empty file existence, DOCX zip bomb limits (max 500 entries, max 50MB uncompressed, max 100:1 ratio), PDF page limits (max 30 pages), encrypted PDF detection ("password protected"), and scanned PDF detection (<100 chars/page or <200 chars total -> "needs OCR"). Text is cleaned via Unicode NFC, control characters stripped (preserving `\n` and `\t`), whitespace collapsed, and capped at 200,000 characters. Status transitions `Uploaded` -> `Processing` -> `Extracted` | `Review Required` | `Failed` (`Completed` is strictly reserved for Step 7). All status updates, extracted links, and extraction histories run atomically in transactions with audit log entries recording field names only (never resume text, URLs, or PII).
- **Extraction History Privacy**: `extraction_history` entries must never store raw exception messages (which can leak paths or file content). They store only short fixed error codes (`timeout`, `worker_crash`, `corrupt_zip`, `zip_bomb`, `parse_error`, `file_missing`) and the error class name (`error_class`), along with `links_found` count (never URLs).
- **PDF.js Log Verbosity**: Worker threads configure PDF.js with `verbosity: 0` (`VerbosityLevel.ERRORS`) to suppress harmless font fallback warnings and prevent log clutter.
- **Profile Link Extraction (Step 6b)**: Links are extracted from plain text (bare domains and HTTPS URLs; email addresses like `name@github.com` never produce links), PDF Link annotations (`page.getAnnotations({ intent: 'display' })`), and DOCX hyperlinks (`mammoth.convertToHtml` in worker, discarding HTML; `.doc` uses plain text pass only). Sanitization enforces `http`/`https` only, punycode hosts, strips tracking query parameters (`utm_*`, `fbclid`, `gclid`, `trk`, `ref`) and fragments, normalizes trailing slashes, caps at 25 links per resume, and classifies by platform (LinkedIn profile vs other, GitHub profile vs project, GitLab, Bitbucket, Kaggle, StackOverflow, LeetCode, HackerRank, CodeChef, CodeForces, HuggingFace, Medium, Behance, Dribbble, X/Twitter, or website/other). Shortened links (`bit.ly`, `lnkd.in`, etc.) are classified as `other` and never followed.
- **Job Requirement Profiles & Confirmation Rule (Step 8a)**: A job requirement profile is **never usable for matching until confirmed** (`"confirmed": true`). Draft generation (`scripts/talent-jobs-draft.js`) is DB-free and marks generated profiles `"confirmed": false`. Recruiter review yields `data/job-requirements.json`. Only reviewed entries with `"confirmed": true` are imported by `scripts/talent-jobs-import.js` as active (`status: "open"`). Import is idempotent by stable ID, rejects non-canonical skills, logs audit changes by field names only, never creates a database without `--create-db`, and `--dry-run` writes nothing. Compact job listings are inspected read-only via `scripts/talent-jobs-list.js`.
- **Baseline Matcher Engine & Advice-Only Rule (Step 8b)**: Matcher version is `baseline-1`. Scores (0–100) are computed deterministically from named weights: 50% must-have skills, 20% nice-to-have skills, 15% experience alignment, 15% text TF-IDF cosine similarity (fallback to 60% nice-to-have, 20% experience, 20% text similarity when no must-haves exist). When candidate experience is not stated, unknown is neutral: the experience component is omitted and remaining weights are rescaled so they sum to 1 (50/85 must-have, 20/85 nice-to-have, 15/85 text similarity; or 75% nice-to-have, 25% text similarity if no must-haves). Scores depend on the candidate pool because TF-IDF inverse document frequencies (IDF) are calculated across the active candidate corpus and the job description (`idfDocCount` is recorded in evidence). Candidate documents strictly omit names, contact headers, emails, phones, and URLs. The score is **advice only**: never auto-rejects, never mutates recruitment stages, and never writes to recruitment stages. Erased candidates are excluded. Ties break stably by candidate ID. CLI tool: `node scripts/talent-match.js --job <id> [--top N] [--save] [--show-names] [--db <path>]` (read-only by default; candidate names hidden unless `--show-names`; `--save` writes match results idempotently).
- **Evaluation Harness, Blind Set & Model Shipping Rule (Step 8c)**:
  - `data/labels/` and `ml/data/` are strictly gitignored.
  - Label template (`scripts/talent-label-template.js`) contains candidate/job IDs, title, blank fit, rater, and notes only (no PII).
  - Split generation (`scripts/talent-split.js`) is grouped by resume; dev and test sets are strictly disjoint; dev resumes belong to exactly one fold.
  - **Blind-Set Rule**: The test set is completely blind and must NEVER be used for model tuning or iterative inspection. Evaluating on the test set requires `--confirm-test` and appends an audit line to `data/labels/test-runs.log`.
  - **Model Shipping Rule**: A new model ships to production ONLY if it beats `baseline-1` on the blind test set with a 95% bootstrap confidence interval that clears it.
  - Features exported by `scripts/talent-export-features.js` strictly exclude names, contact details, links, location, institution, age, and gender. Passing `--idf-from-set dev` prevents text leakage by fitting TF-IDF vocabulary on dev resumes only.
- **Local Benchmark Samples & Machine-Local Privacy Rule (Step 8d)**:
  - **Machine-Local Storage Rule**: Real resumes stay strictly local on this machine in gitignored folders (`local-samples/` and `data/talent-resumes/`). They must NEVER be committed to git or uploaded anywhere.
- **Real-Resume Owner Test Pack (Step 10a Draft)**:
  - `data/real/` and `local-samples/real-resumes/` are strictly gitignored.
  - `scripts/talent-real-import.js` runs a PII pre-check (counts without printing contacts, dry-run by default) before importing into `data/real/talent-real.db`.
  - `scripts/talent-demo.js --real-local` requires DB and output under `data/real/`, refuses `data/talent/talent.sqlite`, and shows pseudonyms only.
  - `scripts/talent-owner-summary.js` evaluates DEV pairs only (`--set test` requires `--confirm-test` and logs to `data/labels/test-runs.log`) against `data/real/acceptance.json`.
- **Talent Admin Backend (Step 10b)**:
  - `/api/admin/talent/*` returns `404` unless `TALENT_ADMIN_ENABLED=true` and `TALENT_ADMIN_KEY` (>= 24 chars) are set.
  - `talent_settings` (migration `005_talent_settings.sql`) encrypts API keys with AES-256-GCM via `TALENT_SETTINGS_MASTER_KEY` (>= 32 bytes), enforces `https://` + `TALENT_LLM_URL_ALLOWLIST` + non-private DNS, and never reads `LLM_*`.
  - AI analysis is strictly add-only (`"suggested, needs review"`) and never alters rule-based scores or experience years.
  - **Candidate Origin**: The `candidates` table marks local benchmark samples using `status: "local_sample"` (no schema migration needed).
  - **Pseudonymization**: Candidate names are strictly pseudonymous (`Sample <8-char-sha256-hex>`). Real candidate names are never stored. Contact details (email or phone) are extracted from resume text to satisfy the deduplication and contact constraints; resumes with no contact info are skipped.
  - **Safety & Idempotency**: Original files in the source folder are never modified, moved, or deleted. Resumes are copied into `data/talent-resumes/<sha256>.<format>` and stored. Files with identical checksums are never imported twice.
  - **Purge Mode**: `node scripts/talent-import-local.js --purge-samples [--yes]` anonymises all `local_sample` candidates and deletes only managed copies in `data/talent-resumes/`, never touching original files or external directories.
  - **Spearman Threshold**: In evaluation, Spearman rank correlation returns `"n/a"` (`null`) when a job has fewer than 3 labelled pairs.

## Version Control & Git Rules
- Work exclusively on the `talent-foundation` branch.
- Make small, atomic commits after each verified step.
- Never commit `.env`, `leads/`, `data/talent/`, or `*.sqlite*`.
- **Exact `.gitignore` Rule**:
  `data/talent/`, `*.sqlite*`, `local-samples/`, `data/labels/`, `ml/data/`, and `data/talent-resumes/` are ignored. The rest of `data/` (`conversation.json`, `openings.json`, `resources.json`, `knowledge/`) is website content and remains tracked.

## Commands
- **Install dependencies**: `npm install`
- **Start development server**: `node server/server.js` (or `npm start`)
- **Start staging server on 3039**: `npm run start:stage`
- **Run test suite**: `npm test`
- **Backup talent database**: `node scripts/backup-talent-db.js`
- **Check talent database status**: `node scripts/talent-status.js`
- **Extract pending resumes**: `node scripts/talent-extract-pending.js [--limit=N] [--concurrency=N] [--dry-run]`
- **Try extraction DB-free**: `node scripts/talent-try-extract.js <folder>` (runs extraction on all PDF, DOCX, DOC, and RTF files in a folder without opening/creating a database; prints anonymized format, status, and link counts without printing file names or text)
- **Extract candidate profiles**: `node scripts/talent-profile-pending.js [--limit=N] [--dry-run] [--db=path]` (processes Extracted resumes into Completed/Review Required profiles; prints counts only)
- **Analyze skill gaps**: `node scripts/talent-skill-gaps.js [--top=N] [--db=path]` (scans Skills sections of extracted resumes, counting top non-taxonomy terms for taxonomy curation)
- **Generate job requirement draft**: `node scripts/talent-jobs-draft.js [--openings=path] [--out=path] [--force]` (reads openings and writes job requirements draft without opening database; never overwrites without `--force`)
- **Import reviewed job requirements**: `node scripts/talent-jobs-import.js [--file=path] [--db=path] [--dry-run] [--create-db]` (imports confirmed job requirements into database idempotently; rejects unknown skills)
- **List job requirements**: `node scripts/talent-jobs-list.js [--file=path] [--db=path]` (prints compact read-only table of job requirement profiles)
- **Match candidates to job**: `node scripts/talent-match.js --job <id> [--top N] [--save] [--show-names] [--db <path>]` (scores and ranks active candidates for an open confirmed job; advice-only ranking; `--save` persists to match_results)
- **Generate label template**: `node scripts/talent-label-template.js [--out=path] [--with-filenames] [--force] [--db=path]` (generates clean PII-free labeling template for confirmed open jobs)
- **Create blind split**: `node scripts/talent-split.js [--test-share=0.3] [--folds=5] [--seed=42] [--labels=path] [--out=path] [--force]` (creates deterministic resume-grouped blind dev/test split and folds)
- **Evaluate systems**: `node scripts/talent-eval.js --labels <file> --set dev|test [--confirm-test] [--scores <csv>] [--seed 42] [--db <path>]` (evaluates random, skill-only, baseline-1, and outside model against human fit labels)
- **Export ML features**: `node scripts/talent-export-features.js [--out=path] [--with-labels=path] [--split=path] [--idf-from-set=dev] [--db <path>]` (exports ML feature vectors and dataset without personal columns)
- **Build CSV sample pack**: `node scripts/rehearsal-build-csv-pack.js [--csv=path] [--out=path] [--seed=42]` (builds scrubbed 30-resume rehearsal pack from Resume.csv)
- **Build synthetic pack**: `node scripts/rehearsal-build-synthetic.js [--out=path] [--seed=42]` (generates 30 synthetic test candidates across 5 roles and 15 edge cases with answer key)
- **Run synthetic rehearsal**: `node scripts/talent-rehearsal.js [--reset] [--db=path] [--seed=42] [--quiet]` (runs full end-to-end rehearsal pipeline on isolated rehearsal DB and prints extraction accuracy)
- **Train and compare ML models**: `python ml/train_compare.py --data <dataset.csv> --out ml/reports/<run-name>/ [--seed 42] [--final --confirm-test]` (trains baseline, linear, tree, and ranking models with grouped candidate CV and LOJO; evaluates NDCG@3, NDCG@5, P@3, P@5, R@5, Spearman, and bootstrap CIs; exports `model-1.json`)
- **Run ML unittests**: `python -m unittest discover -s ml/tests -p "test_*.py"` (runs metric vector verification, pipeline integrity, candidate disjointness, skip rules, and model-1 arithmetic checks)

## Implementation Roadmap
- **Step 1**: Git, environment, and foundational directory structure (Completed)
- **Step 2**: Agent rules (`AGENTS.md`), architecture specifications, and workflow skills (Completed)
- **Step 3**: Domain schemas, normalizers, and entity validators (Completed)
- **Step 4**: Storage and repository layer with `node:sqlite`, migrations, and atomic backups (Completed & Hardened)
- **Step 5**: Resume upload, applications tracking, and intake hook in `server/app.js` (Completed)
- **Step 6**: Text extraction pipeline with worker threads and safety checks (Completed)
- **Step 6b**: Candidate profile links (no-fetch rule, sanitization, classification) (Completed)
- **Step 7**: Skills taxonomy and candidate profile extraction (Rule-based, boundary-safe, migration 004, skills sync, status transitions, CLI scripts) (Completed)
- **Step 8**: Job requirement profiles and baseline matcher engine
- **Step 9**: Idempotent migration of existing leads into candidates (with `--dry-run` flag)
- **Step 10**: Admin API endpoints and recruiter dashboard review workflow
