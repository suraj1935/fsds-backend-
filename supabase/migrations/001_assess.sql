-- FSDS assessments: candidates, consents, questions, sessions, turns, evaluations, reviews.
--
-- Run once in the Supabase SQL editor (Project -> SQL Editor -> New query -> paste -> Run).
-- Safe to re-run: every object uses IF NOT EXISTS.
--
-- Ids: candidates and sessions use random UUIDs so they cannot be guessed from a URL.
-- The other tables use plain identity integers; they are only ever reached through a
-- candidate or session id, never on their own.
--
-- Row Level Security is ON for every table with NO policies. That means the anon/public key
-- can read and write nothing; only the server-side service_role key (server/supabaseClient.js)
-- can. Candidates never talk to Supabase directly - they go through the Express backend.
--
-- Deleting a candidate deletes their consents, sessions, turns, evaluations and reviews
-- (on delete cascade), so a privacy deletion request is one statement.

-- gen_random_uuid() is built into Postgres 13+; the extension line is a no-op on Supabase.
create extension if not exists pgcrypto;

-- ---------------------------------------------------------------- candidates
create table if not exists public.candidates (
  id                uuid primary key default gen_random_uuid(),
  name              text not null default '' check (length(name) <= 120),
  email             text not null unique check (email = lower(email) and length(email) <= 254),
  domain            text not null check (domain in ('data', 'ai', 'cyber', 'salesforce')),
  -- HMAC-SHA256 of the invite code (hex). The code itself is never stored.
  invite_code_hash  text unique check (invite_code_hash ~ '^[0-9a-f]{64}$'),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

-- ---------------------------------------------------------------- consents
-- One row per grant. Withdrawing sets withdrawn_at; the row is kept as a record.
create table if not exists public.consents (
  id              bigint generated always as identity primary key,
  candidate_id    uuid not null references public.candidates (id) on delete cascade,
  kind            text not null check (kind in ('data_processing', 'ai_evaluation')),
  policy_version  text not null check (length(policy_version) between 1 and 40),
  granted_at      timestamptz not null default now(),
  withdrawn_at    timestamptz,
  check (withdrawn_at is null or withdrawn_at >= granted_at)
);
create index if not exists consents_candidate_idx on public.consents (candidate_id);
-- At most one active (not withdrawn) consent of each kind per candidate.
create unique index if not exists consents_one_active_idx
  on public.consents (candidate_id, kind) where withdrawn_at is null;

-- ---------------------------------------------------------------- questions
create table if not exists public.questions (
  id          bigint generated always as identity primary key,
  domain      text not null check (domain in ('data', 'ai', 'cyber', 'salesforce')),
  type        text not null check (type in ('concept', 'scenario', 'problem_solving')),
  level       text not null check (level in ('basic', 'intermediate', 'advanced')),
  text        text not null check (length(text) between 10 and 2000),
  -- { "points": ["...", "..."] } - what a good answer covers.
  rubric      jsonb not null check (
                jsonb_typeof(rubric -> 'points') = 'array' and jsonb_array_length(rubric -> 'points') > 0),
  active      boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (domain, text)
);
create index if not exists questions_pick_idx on public.questions (domain, type, level) where active;

-- ---------------------------------------------------------------- sessions
create table if not exists public.sessions (
  id            uuid primary key default gen_random_uuid(),
  candidate_id  uuid not null references public.candidates (id) on delete cascade,
  domain        text not null check (domain in ('data', 'ai', 'cyber', 'salesforce')),
  stage         text not null check (stage in ('initial', 'final')),
  status        text not null default 'started' check (status in ('started', 'completed', 'abandoned')),
  started_at    timestamptz not null default now(),
  ended_at      timestamptz,
  check ((status = 'started') = (ended_at is null))
);
create index if not exists sessions_candidate_idx on public.sessions (candidate_id);

-- ---------------------------------------------------------------- turns
create table if not exists public.turns (
  id           bigint generated always as identity primary key,
  session_id   uuid not null references public.sessions (id) on delete cascade,
  seq          integer not null check (seq > 0),
  speaker      text not null check (speaker in ('interviewer', 'candidate')),
  question_id  bigint references public.questions (id) on delete set null,
  is_followup  boolean not null default false,
  text         text not null check (length(text) between 1 and 10000),
  created_at   timestamptz not null default now(),
  unique (session_id, seq)
);
create index if not exists turns_question_idx on public.turns (question_id);

-- ---------------------------------------------------------------- evaluations
-- One per candidate answer (turn). The server checks that the turn is a candidate turn.
create table if not exists public.evaluations (
  id                 bigint generated always as identity primary key,
  turn_id            bigint not null unique references public.turns (id) on delete cascade,
  session_id         uuid not null references public.sessions (id) on delete cascade,
  question_id        bigint references public.questions (id) on delete set null,
  points             smallint check (points between 0 and 5),
  rubric_points_met  text[] not null default '{}',
  evidence_quotes    text[] not null default '{}',
  gaps               text[] not null default '{}',
  confidence         numeric(3, 2) check (confidence between 0 and 1),
  status             text not null default 'pending' check (status in ('pending', 'done', 'needs_review')),
  model              text not null default '' check (length(model) <= 100),
  -- Copy of the question's rubric at the time of scoring, so later rubric edits don't change history.
  rubric             jsonb not null,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  check (status <> 'done' or points is not null)
);
create index if not exists evaluations_session_idx on public.evaluations (session_id);
create index if not exists evaluations_question_idx on public.evaluations (question_id);

-- ---------------------------------------------------------------- reviews
-- A human pass over a session. changed_scores: [{ "evaluationId": 12, "points": 4 }, ...].
-- released_at is set when results are released to the candidate.
create table if not exists public.reviews (
  id              bigint generated always as identity primary key,
  session_id      uuid not null references public.sessions (id) on delete cascade,
  reviewer        text not null check (length(reviewer) between 1 and 254),
  changed_scores  jsonb not null default '[]' check (jsonb_typeof(changed_scores) = 'array'),
  note            text not null default '' check (length(note) <= 5000),
  released_at     timestamptz,
  created_at      timestamptz not null default now()
);
create index if not exists reviews_session_idx on public.reviews (session_id);

-- ---------------------------------------------------------------- row level security
alter table public.candidates  enable row level security;
alter table public.consents    enable row level security;
alter table public.questions   enable row level security;
alter table public.sessions    enable row level security;
alter table public.turns       enable row level security;
alter table public.evaluations enable row level security;
alter table public.reviews     enable row level security;
