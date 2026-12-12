-- Journal redesign (V3): the Create sheet's 15 entry types, structured details
-- (sermon notes: speaker, series, scripture, key takeaway, materials), and
-- entries with a due date that can be ticked off (tasks, goals, and the
-- "I will act on it" step of a sermon). Additive only: every existing entry and
-- kind stays valid.
ALTER TABLE journal_entry DROP CONSTRAINT journal_entry_kind_check;
ALTER TABLE journal_entry ADD CONSTRAINT journal_entry_kind_check CHECK (kind IN (
  -- earlier kinds, still readable and editable
  'reflection','prayer','gratitude','god_said','correction','work_win',
  -- new in the Create sheet
  'note','meeting','win','insight','sermon','song','idea','vision','strategy','goal','task','project'
));

-- Type-specific fields, validated by the API (packages/shared/src/journal.ts).
ALTER TABLE journal_entry ADD COLUMN details jsonb NOT NULL DEFAULT '{}'::jsonb;

-- When it is due. due_all_day: show "Anytime" instead of a time.
ALTER TABLE journal_entry ADD COLUMN due_at timestamptz;
ALTER TABLE journal_entry ADD COLUMN due_all_day boolean NOT NULL DEFAULT true;
ALTER TABLE journal_entry ADD COLUMN done_at timestamptz;

-- The entry this one came from (the action step written with a sermon).
ALTER TABLE journal_entry ADD COLUMN source_entry_id uuid REFERENCES journal_entry(id) ON DELETE SET NULL;

-- "Due today": open items with a due date, per person.
CREATE INDEX journal_entry_due_idx ON journal_entry (person_id, due_at) WHERE due_at IS NOT NULL AND done_at IS NULL;
