-- Journal (V3): folders, tags, pinned and favourites, a 30-day Recently
-- deleted bin, version history, tasks with priority and status, goals with
-- milestones (in details), items linked to a goal or project, and a weekly
-- goal the person chooses. All private to the writer, like entries.

CREATE TABLE journal_folder (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  person_id   uuid NOT NULL REFERENCES person(id) ON DELETE CASCADE,
  name        text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
  -- One level of subfolders (the API refuses a parent that has a parent).
  parent_id   uuid REFERENCES journal_folder(id) ON DELETE CASCADE,
  colour      text CHECK (colour IN ('amber', 'violet', 'pink', 'cyan')),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX journal_folder_person_idx ON journal_folder (person_id, name);

ALTER TABLE journal_entry
  -- Deleting a folder leaves its entries Unfiled.
  ADD COLUMN folder_id   uuid REFERENCES journal_folder(id) ON DELETE SET NULL,
  ADD COLUMN tags        text[] NOT NULL DEFAULT '{}',
  ADD COLUMN pinned      boolean NOT NULL DEFAULT false,
  ADD COLUMN favourite   boolean NOT NULL DEFAULT false,
  -- In Recently deleted since then; removed for good after 30 days.
  ADD COLUMN deleted_at  timestamptz,
  ADD COLUMN priority    text CHECK (priority IN ('low', 'medium', 'high')),
  -- Tasks: to do or doing. Done is done_at.
  ADD COLUMN doing       boolean NOT NULL DEFAULT false,
  -- The goal or project this task (or goal) belongs to.
  ADD COLUMN parent_id   uuid REFERENCES journal_entry(id) ON DELETE SET NULL;
ALTER TABLE journal_entry ADD CONSTRAINT journal_entry_tags_check CHECK (cardinality(tags) <= 10);
CREATE INDEX journal_entry_folder_idx ON journal_entry (person_id, folder_id) WHERE deleted_at IS NULL;
CREATE INDEX journal_entry_deleted_idx ON journal_entry (person_id, deleted_at) WHERE deleted_at IS NOT NULL;
CREATE INDEX journal_entry_tags_idx ON journal_entry USING gin (tags);
CREATE INDEX journal_entry_parent_idx ON journal_entry (parent_id) WHERE parent_id IS NOT NULL;

-- Earlier versions of an entry. Automatic ones are kept for 30 days; named ones
-- while the entry exists.
CREATE TABLE journal_entry_version (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entry_id    uuid NOT NULL REFERENCES journal_entry(id) ON DELETE CASCADE,
  kind        text NOT NULL,
  title       text,
  body        text NOT NULL,
  details     jsonb NOT NULL DEFAULT '{}'::jsonb,
  name        text CHECK (char_length(name) BETWEEN 1 AND 60),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX journal_entry_version_idx ON journal_entry_version (entry_id, created_at DESC);

-- "Your week": how many days a week (0 turns the goal off) and the first day
-- (1 Monday, 0 Sunday).
ALTER TABLE person
  ADD COLUMN journal_week_goal  smallint NOT NULL DEFAULT 3 CHECK (journal_week_goal BETWEEN 0 AND 7),
  ADD COLUMN journal_week_start smallint NOT NULL DEFAULT 1 CHECK (journal_week_start IN (0, 1, 6));
