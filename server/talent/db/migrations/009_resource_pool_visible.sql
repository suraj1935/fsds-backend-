-- Migration 009: marks a candidate as visible (anonymized) in the cross-job Resource pool
ALTER TABLE candidates ADD COLUMN resource_pool_visible INTEGER NOT NULL DEFAULT 0;
