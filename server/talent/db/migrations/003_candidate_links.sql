-- Migration 003: Candidate Profile Links
CREATE TABLE candidate_links (
  id TEXT PRIMARY KEY,
  candidate_id TEXT NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  resume_id TEXT REFERENCES resumes(id) ON DELETE SET NULL,
  platform TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('profile', 'project', 'other')),
  url TEXT NOT NULL,
  handle TEXT,
  source TEXT NOT NULL CHECK(source IN ('text', 'pdf_annotation', 'docx_hyperlink')),
  created_at TEXT NOT NULL,
  UNIQUE(candidate_id, url)
);

CREATE INDEX idx_candidate_links_candidate_id ON candidate_links(candidate_id);
CREATE INDEX idx_candidate_links_platform ON candidate_links(platform);
