-- Announcements from DaveUp (V3 prototype, Release 7: Broadcast tab and Home
-- update card). Staff with `draft` write one; a second staff member with
-- `approve` publishes it, sends it back or unpublishes it. The writer can
-- never approve their own.
--
--   level     info, important or critical. Critical notices always show on
--             Home, can't be dismissed (people press Got it) and send a push
--             alert when they go live.
--   on_home   one card at a time on Home (critical first, then important,
--             then the newest)
--   on_list   the Announcements page
--   audience  everyone, one organization, a role in organizations (leaders
--             and admins, or members) or a plan. People in no organization
--             only get "everyone".
--   live      approved, starts_at has passed and expires_days have not.
--
-- Owner connection only, like the rest of the staff console.

create table announcement (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 4 and 60),
  body text not null check (char_length(body) between 8 and 200),
  level text not null default 'info' check (level in ('info', 'important', 'critical')),
  on_home boolean not null default true,
  on_list boolean not null default true,
  audience text not null default 'all' check (audience in ('all', 'org', 'role', 'plan')),
  audience_church_id uuid references church(id) on delete cascade,
  audience_role text check (audience_role in ('leaders', 'members')),
  audience_plan text check (audience_plan in ('basic', 'pro', 'campus', 'network')),
  starts_at timestamptz not null default now(),
  expires_days int not null default 7 check (expires_days in (1, 7, 30)),
  status text not null default 'pending' check (status in ('pending', 'approved', 'sent_back', 'unpublished')),
  created_by uuid references person(id) on delete set null,
  decided_by uuid references person(id) on delete set null,
  decided_at timestamptz,
  review_note text check (char_length(review_note) <= 300),
  pushed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (on_home or on_list),
  check (level <> 'critical' or on_home),
  check (
    (audience = 'all' and audience_church_id is null and audience_role is null and audience_plan is null)
    or (audience = 'org' and audience_church_id is not null and audience_role is null and audience_plan is null)
    or (audience = 'role' and audience_role is not null and audience_church_id is null and audience_plan is null)
    or (audience = 'plan' and audience_plan is not null and audience_church_id is null and audience_role is null)
  )
);
create index announcement_live_idx on announcement (starts_at) where status = 'approved';

-- Dismissed cards and acknowledged critical notices, per person, so they stay
-- gone on every device.
create table announcement_seen (
  announcement_id uuid not null references announcement(id) on delete cascade,
  person_id uuid not null references person(id) on delete cascade,
  dismissed_at timestamptz not null default now(),
  acknowledged boolean not null default false,
  primary key (announcement_id, person_id)
);
