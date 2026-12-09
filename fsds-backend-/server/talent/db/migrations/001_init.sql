-- 001_init.sql: Initial Schema for FSDS Talent Intelligence Architecture (v1.0)

-- Schema version tracking
CREATE TABLE IF NOT EXISTS schema_version (
  version INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  applied_at TEXT NOT NULL,
  checksum TEXT NOT NULL DEFAULT ''
);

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
  erased_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CONSTRAINT chk_candidate_contact CHECK (
    erased_at IS NOT NULL OR
    (email IS NOT NULL AND trim(email) != '') OR
    (phone IS NOT NULL AND trim(phone) != '')
  ),
  CONSTRAINT chk_candidate_norm_contact CHECK (
    erased_at IS NOT NULL OR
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

-- Triggers to enforce append-only nature of AuditLog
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
