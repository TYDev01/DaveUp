-- A host can close the door: nobody new comes in until it is opened again.
ALTER TABLE event_session ADD COLUMN locked boolean NOT NULL DEFAULT false;

-- Daily growth items. They sit beside the agreed 30 to 90 day plan: small
-- things checked off each day. A disciple's own idea waits for their
-- discipler; a discipler's task, or a group task for everyone they disciple,
-- counts straight away. Read through the owner connection with explicit
-- person checks (modules/growth.ts), because personal use has no church.
CREATE TABLE growth_item (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  church_id   uuid REFERENCES church(id) ON DELETE CASCADE,
  -- Whose item it is; null for a group task.
  person_id   uuid REFERENCES person(id) ON DELETE CASCADE,
  created_by  uuid NOT NULL REFERENCES person(id) ON DELETE CASCADE,
  title       text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
  area        smallint NOT NULL CHECK (area BETWEEN 1 AND 12),
  status      text NOT NULL DEFAULT 'ok' CHECK (status IN ('ok', 'pending', 'changes')),
  note        text CHECK (char_length(note) <= 500),
  created_at  timestamptz NOT NULL DEFAULT now(),
  -- Taken off the list. Its days stay, so past scores and reports do not move.
  archived_at timestamptz,
  CHECK (person_id IS NOT NULL OR church_id IS NOT NULL)
);
CREATE INDEX growth_item_person_idx ON growth_item (person_id, church_id) WHERE archived_at IS NULL;
CREATE INDEX growth_item_group_idx ON growth_item (created_by, church_id) WHERE person_id IS NULL AND archived_at IS NULL;

CREATE TABLE growth_log (
  item_id   uuid NOT NULL REFERENCES growth_item(id) ON DELETE CASCADE,
  person_id uuid NOT NULL REFERENCES person(id) ON DELETE CASCADE,
  day       date NOT NULL,
  done_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (item_id, person_id, day)
);
CREATE INDEX growth_log_person_idx ON growth_log (person_id, day);

-- Encouragement from a discipler. to_id null means everyone they disciple.
CREATE TABLE growth_update (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  church_id  uuid NOT NULL REFERENCES church(id) ON DELETE CASCADE,
  from_id    uuid NOT NULL REFERENCES person(id) ON DELETE CASCADE,
  to_id      uuid REFERENCES person(id) ON DELETE CASCADE,
  body       text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 4000),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX growth_update_idx ON growth_update (from_id, church_id, created_at DESC);
