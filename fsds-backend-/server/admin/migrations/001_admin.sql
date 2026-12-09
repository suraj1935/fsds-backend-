-- Admin users database (separate from the talent database). No raw tokens or secrets are stored here.
CREATE TABLE admin_users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE CHECK (email = lower(email)),
  display_name TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL CHECK (role IN ('owner', 'recruiter', 'viewer')),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL,
  last_login_at TEXT
);

CREATE TABLE allowed_domains (
  domain TEXT PRIMARY KEY CHECK (domain = lower(domain)),
  default_role TEXT NOT NULL DEFAULT 'viewer' CHECK (default_role IN ('recruiter', 'viewer')),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1))
);

-- token_hash is the sha256 of the random session token. The token itself is never stored.
CREATE TABLE admin_sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE INDEX idx_admin_sessions_user ON admin_sessions(user_id);

-- actor is a user id or the text 'emergency-key'. reason_code holds a short code or changed field names, never values.
CREATE TABLE admin_audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  time TEXT NOT NULL,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  target TEXT NOT NULL DEFAULT '',
  reason_code TEXT NOT NULL DEFAULT ''
);
