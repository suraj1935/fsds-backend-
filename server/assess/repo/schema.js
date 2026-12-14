// Table facts the in-memory repo needs to behave like the Postgres schema in
// supabase/migrations/001_assess.sql: id kind, unique keys and foreign keys (with on-delete action).
// Keep this in step with the migration.
module.exports = {
  candidates: { id: "uuid", unique: [["email"], ["invite_code_hash"]], refs: [] },
  consents: { id: "int", unique: [], refs: [{ col: "candidate_id", table: "candidates", onDelete: "cascade" }] },
  questions: { id: "int", unique: [["domain", "text"]], refs: [] },
  sessions: { id: "uuid", unique: [], refs: [{ col: "candidate_id", table: "candidates", onDelete: "cascade" }] },
  turns: {
    id: "int",
    unique: [["session_id", "seq"]],
    refs: [
      { col: "session_id", table: "sessions", onDelete: "cascade" },
      { col: "question_id", table: "questions", onDelete: "set null" },
    ],
  },
  evaluations: {
    id: "int",
    unique: [["turn_id"]],
    refs: [
      { col: "turn_id", table: "turns", onDelete: "cascade" },
      { col: "session_id", table: "sessions", onDelete: "cascade" },
      { col: "question_id", table: "questions", onDelete: "set null" },
    ],
  },
  reviews: { id: "int", unique: [], refs: [{ col: "session_id", table: "sessions", onDelete: "cascade" }] },
};
