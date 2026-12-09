-- Migration 004: Candidate Profiles
CREATE TABLE candidate_profiles (
  id TEXT PRIMARY KEY,
  candidate_id TEXT NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  resume_id TEXT NOT NULL REFERENCES resumes(id) ON DELETE CASCADE UNIQUE,
  taxonomy_version TEXT NOT NULL,
  extractor_version TEXT NOT NULL,
  profile_json TEXT NOT NULL,
  skills_found INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE INDEX idx_candidate_profiles_candidate_id ON candidate_profiles(candidate_id);
