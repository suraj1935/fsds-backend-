---
name: add-data-entity
description: Guide for adding a new data entity to the FSDS Talent Intelligence architecture with schema validation, repository storage, audit logging, API exposure, and tests. Use this skill when extending the talent data model with a new entity or modifying existing entity fields.
---

# Add Data Entity

Follow these numbered steps to add or extend an entity in the FSDS Talent Intelligence platform:

1. **Define the Entity Schema & Validator**
   Create a JSON schema and validator in `server/talent/schemas/`. Ensure all entities have an `id` (`crypto.randomUUID()`), `createdAt` (ISO 8601), and `updatedAt` (ISO 8601). Enforce required fields and strict type validation without allowing unexpected properties.

2. **Update the Database Migration & Table Definition**
   In `server/talent/storage/sqliteRepository.js`, add the SQLite DDL table statement with proper foreign keys, unique indices, and timestamps. Ensure `PRAGMA foreign_keys = ON` is honored.

3. **Implement Repository Access Methods with Audit Logging**
   Add CRUD methods to `ITalentRepository` and `SqliteRepository` (and the in-memory test repository). For any insert, update, or status change, append an immutable entry to `AuditLog` capturing `entityType`, `entityId`, `action`, `changes` (JSON diff), `actor`, and `timestamp`. Never overwrite past records without keeping history.

4. **Expose Admin Endpoints with Authentication**
   Mount new REST endpoints in `server/talent/api/routes.js` under `/api/admin/talent/`. Protect every route with `adminAuth` (Bearer `ADMIN_KEY` timing-safe comparison) and admin rate limiters. Never expose client-supplied file paths or raw PII without authentication.

5. **Write Unit and Integration Tests**
   Add tests in `test/talent/` verifying:
   - Schema validation with valid and invalid payloads.
   - Repository persistence, relation queries (1:N links), and audit log creation.
   - Admin authentication on new endpoints (200 with valid key, 401 on missing/wrong key).
   Run `npm test` and verify that all tests pass.
