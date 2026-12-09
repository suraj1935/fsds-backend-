-- Migration 006: skills a job's years of experience are counted in (empty = total years only)
ALTER TABLE jobs ADD COLUMN experience_skills TEXT NOT NULL DEFAULT '[]';
