-- Migration 008: stored AI fit opinions, one per candidate and job (raw AI numbers, personal data free)
CREATE TABLE ai_fit_results (
  candidate_id TEXT NOT NULL,
  job_id TEXT NOT NULL,
  resume_id TEXT NOT NULL DEFAULT '',
  job_stamp TEXT NOT NULL DEFAULT '',
  prompt_version TEXT NOT NULL DEFAULT '',
  model TEXT NOT NULL DEFAULT '',
  opinion TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (candidate_id, job_id)
);
