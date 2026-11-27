-- Migration 007: remembers that a person chose a job's experience areas (including choosing none)
ALTER TABLE jobs ADD COLUMN experience_skills_set INTEGER NOT NULL DEFAULT 0;
