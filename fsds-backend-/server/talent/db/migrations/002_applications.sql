-- 002_applications.sql: Add applications table and indexes
CREATE TABLE IF NOT EXISTS applications (
  id TEXT PRIMARY KEY,
  candidate_id TEXT NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  lead_id TEXT,
  source TEXT NOT NULL CHECK(source IN ('careers', 'chatbot')),
  role_text TEXT NOT NULL DEFAULT '',
  job_id TEXT REFERENCES jobs(id) ON DELETE SET NULL,
  resume_id TEXT REFERENCES resumes(id) ON DELETE SET NULL,
  applied_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_applications_lead_id_unique
  ON applications(lead_id)
  WHERE lead_id IS NOT NULL AND lead_id != '';

CREATE INDEX IF NOT EXISTS idx_applications_candidate_id
  ON applications(candidate_id);

CREATE INDEX IF NOT EXISTS idx_applications_role_text
  ON applications(role_text);
