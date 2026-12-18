-- DaveUp Community (V3 prototype, Releases 6, 7 and 33): one place for
-- everyone on DaveUp, across organizations.
--
--   Ideas      suggest a feature, vote, comment; staff with `ideas` set the
--              status (Under review, Planned, In progress, Shipped, Declined)
--   Help       ask a question, answer one; the asker marks what solved it,
--              and staff can answer as DaveUp and verify an answer
--   Chat       one moderated conversation for everyone
--   What's new releases staff post, with New, Improved and Fixed items
--
-- People agree to the community rules once before they post. Anyone can
-- report something (content_report, target types community_*) or hide it for
-- themselves. Staff with `mod` remove content and warn people; removed
-- content stays in the database for the audit trail but nobody sees it.
--
-- Owner connection only: Community crosses organizations.

create table community_member (
  person_id uuid primary key references person(id) on delete cascade,
  agreed_at timestamptz not null default now(),
  warnings int not null default 0,
  last_warned_at timestamptz
);

create table community_idea (
  id uuid primary key default gen_random_uuid(),
  author_id uuid references person(id) on delete set null,
  title text not null check (char_length(title) between 4 and 70),
  body text not null default '' check (char_length(body) <= 300),
  status text not null default 'under_review' check (status in ('under_review', 'planned', 'in_progress', 'shipped', 'declined')),
  status_note text check (char_length(status_note) <= 300),
  status_by uuid references person(id) on delete set null,
  status_at timestamptz,
  removed_at timestamptz,
  removed_by uuid references person(id) on delete set null,
  created_at timestamptz not null default now()
);
create index community_idea_author_idx on community_idea (author_id);

create table community_idea_vote (
  idea_id uuid not null references community_idea(id) on delete cascade,
  person_id uuid not null references person(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (idea_id, person_id)
);

create table community_idea_comment (
  id uuid primary key default gen_random_uuid(),
  idea_id uuid not null references community_idea(id) on delete cascade,
  author_id uuid references person(id) on delete set null,
  body text not null check (char_length(body) between 1 and 500),
  removed_at timestamptz,
  removed_by uuid references person(id) on delete set null,
  created_at timestamptz not null default now()
);
create index community_idea_comment_idea_idx on community_idea_comment (idea_id, created_at);

create table community_question (
  id uuid primary key default gen_random_uuid(),
  author_id uuid references person(id) on delete set null,
  title text not null check (char_length(title) between 6 and 90),
  body text not null default '' check (char_length(body) <= 300),
  solved_answer_id uuid,
  removed_at timestamptz,
  removed_by uuid references person(id) on delete set null,
  created_at timestamptz not null default now()
);

create table community_answer (
  id uuid primary key default gen_random_uuid(),
  question_id uuid not null references community_question(id) on delete cascade,
  author_id uuid references person(id) on delete set null,
  body text not null check (char_length(body) between 1 and 800),
  -- Written by staff as the DaveUp team.
  as_staff boolean not null default false,
  verified_at timestamptz,
  verified_by uuid references person(id) on delete set null,
  removed_at timestamptz,
  removed_by uuid references person(id) on delete set null,
  created_at timestamptz not null default now()
);
create index community_answer_question_idx on community_answer (question_id, created_at);
alter table community_question add constraint community_question_solved_fk foreign key (solved_answer_id) references community_answer(id) on delete set null;

create table community_chat (
  id uuid primary key default gen_random_uuid(),
  author_id uuid references person(id) on delete set null,
  body text not null check (char_length(body) between 1 and 400),
  removed_at timestamptz,
  removed_by uuid references person(id) on delete set null,
  created_at timestamptz not null default now()
);
create index community_chat_created_idx on community_chat (created_at desc);

-- Things a person chose not to see again.
create table community_hidden (
  person_id uuid not null references person(id) on delete cascade,
  target_type text not null check (target_type in ('idea', 'comment', 'question', 'answer', 'chat')),
  target_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (person_id, target_type, target_id)
);

create table community_release (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 2 and 60),
  new_items text[] not null default '{}',
  improved_items text[] not null default '{}',
  fixed_items text[] not null default '{}',
  created_by uuid references person(id) on delete set null,
  created_at timestamptz not null default now(),
  check (cardinality(new_items) + cardinality(improved_items) + cardinality(fixed_items) between 1 and 30)
);
