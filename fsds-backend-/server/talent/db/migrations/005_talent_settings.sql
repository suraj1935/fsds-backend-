-- Migration 005: Talent Settings
CREATE TABLE talent_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
