-- FSDS backend: Supabase schema for job openings and the "available resources" bench,
-- plus a one-time import of the 7 job openings that are live on the careers page right now
-- (taken from the Dec 9, 2026 export of data/openings.json), so the careers page doesn't go
-- blank the moment this backend switches over to Supabase.
--
-- Run this once in your Supabase project's SQL editor (Project -> SQL Editor -> New query ->
-- paste all of this -> Run). Safe to re-run: table creation uses IF NOT EXISTS, and the seed
-- insert only fires if public.openings is still empty, so running this twice will not duplicate
-- the 7 listings.
--
-- Why these two tables only: the admin-login system and the larger talent/candidate-profile
-- database still live in local SQLite files on Render and are NOT covered by this schema.
-- (Checked before writing this: the Talent Intelligence "jobs" table that links confirmed skill
-- requirements to an opening's id is currently empty, so switching openings to serial integer
-- ids here does not orphan any existing data.)

create table if not exists public.openings (
  id          serial primary key,
  title       text not null,
  summary     text default '',
  experience  text default '',
  locations   text[] default '{}',
  type        text default '',
  work_mode   text default '',
  skills      text[] default '{}',
  category    text default 'other',
  status      text default 'open',
  keywords    text[] default '{}',
  created_at  timestamptz default now(),
  updated_at  timestamptz default now()
);

create table if not exists public.resources (
  id             serial primary key,
  role           text not null,
  experience     text default '',
  location       text default '',
  skills         text[] default '{}',
  summary        text default '',
  category       text default 'other',
  availability   text default 'available',
  notice_period  text default '',
  created_at     timestamptz default now(),
  updated_at     timestamptz default now()
);

create index if not exists openings_status_idx on public.openings (status);
create index if not exists resources_availability_idx on public.resources (availability);

-- Row Level Security: ON, with no policies for the anon/public key, so only the server-side
-- service_role key (used in server/supabaseClient.js) can read or write these tables. The public-
-- facing endpoints (/api/openings, /api/resources) are served by your Express backend, not by
-- clients querying Supabase directly, so this is the correct, safe default - leave it as is.
alter table public.openings enable row level security;
alter table public.resources enable row level security;

-- One-time seed: the 7 openings currently live on the careers page. Only runs if the table is
-- still empty, so it's safe even if you run this whole file more than once.
do $$
begin
  if (select count(*) from public.openings) = 0 then
    insert into public.openings (title, summary, experience, locations, type, work_mode, skills, category, status, keywords, created_at, updated_at) values ('Salesforce Developer', 'We are looking for a Salesforce Developer with 5+ years of experience to join our Bangalore team.
    
    What you will do
    - Build and maintain Salesforce features using Apex, Lightning Web Components (LWC) and Flows.
    - Write SOQL queries and triggers, and keep them within governor limits.
    - Work with Sales Cloud and Service Cloud, and connect Salesforce with other systems through REST APIs.
    - Review cod', '5+ years', '{}', '', '', '{"Salesforce","Apex","Lightning Web Components","SOQL","Sales Cloud","Service Cloud","REST API","Experience Cloud"}', 'other', 'open', '{}', '2026-12-04T06:38:42.282Z', '2026-12-08T07:13:44.656Z');
    insert into public.openings (title, summary, experience, locations, type, work_mode, skills, category, status, keywords, created_at, updated_at) values ('SF Architect', '', '10', '{"Bangalore","Chennai","Pune"}', 'Full time', 'Hybrid', '{"Salesforce"}', 'salesforce', 'open', '{}', '2026-11-26T11:03:50.430Z', '2026-11-26T11:03:50.430Z');
    insert into public.openings (title, summary, experience, locations, type, work_mode, skills, category, status, keywords, created_at, updated_at) values ('Sailpoint Developer', '', '7', '{"Hyderabad"}', 'Full time', 'Hybrid', '{}', 'security', 'open', '{}', '2026-11-19T12:47:12.279Z', '2026-11-19T12:47:12.279Z');
    insert into public.openings (title, summary, experience, locations, type, work_mode, skills, category, status, keywords, created_at, updated_at) values ('Data Scientist', 'Data Scientist with Strong Experience in 
    -Demand Forecasting
    -Model Training
    -Fraud Detection 
    -Predictive Modelling', '1', '{"Bangalore"}', 'Full time', 'Onsite', '{"Python","SQL","ML","NLP"}', 'data-ai', 'open', '{}', '2026-11-19T12:21:06.147Z', '2026-11-19T12:21:06.147Z');
    insert into public.openings (title, summary, experience, locations, type, work_mode, skills, category, status, keywords, created_at, updated_at) values ('Salesforce Vlocity Developer / Lead Developer', 'Hands-on Salesforce Vlocity and OmniStudio work, from DataRaptors to Integration Procedures.', '5+ years', '{"Bangalore","Hyderabad","Chennai","Pune"}', '', 'Hybrid', '{"Vlocity","OmniStudio","OmniScript","DataRaptor","Integration Procedures"}', 'salesforce', 'open', '{"sales force","sfdc","vlocity","omnistudio","omniscript","dataraptor","integration procedure"}', DEFAULT, '2026-11-19T12:22:00.473Z');
    insert into public.openings (title, summary, experience, locations, type, work_mode, skills, category, status, keywords, created_at, updated_at) values ('Lead Salesforce Developer with Pardot', 'Lead Salesforce development across Sales, Service and Experience Cloud, with Pardot (MCAE).', '4+ years Pardot', '{"Bangalore"}', 'Contract to hire', '', '{"Apex","Sales Cloud","Service Cloud","Experience Cloud","Pardot (MCAE)"}', 'salesforce', 'open', '{"sales force","sfdc","pardot","mcae","account engagement","apex","sales cloud","service cloud","experience cloud","visualforce","lwc"}', DEFAULT, DEFAULT);
    insert into public.openings (title, summary, experience, locations, type, work_mode, skills, category, status, keywords, created_at, updated_at) values ('Salesforce Marketing Cloud Lead with MCP', 'Lead Marketing Cloud work with Marketing Cloud Personalization (Interaction Studio), Journey Builder and AMPscript.', '8 to 12 years', '{}', 'Full time', 'Hybrid', '{"Marketing Cloud Personalization","Journey Builder","Automation Studio","AMPscript"}', 'marketing', 'open', '{"sales force","sfdc","marketing cloud","sfmc","interaction studio","marketing cloud personalization","journey builder","automation studio","ampscript","ssjs"}', DEFAULT, DEFAULT);
  end if;
end $$;
