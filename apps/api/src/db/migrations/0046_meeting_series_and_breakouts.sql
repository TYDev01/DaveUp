-- Meetings that repeat, reminders people choose, and breakout rooms in calls.

-- ---------- Meetings that repeat ----------

-- The rule. Each date is an ordinary space_meeting row, made ahead of time by
-- the API (extendSeries in modules/space-meetings.ts), so answers, agendas and
-- check-in work the same for every date.
CREATE TABLE space_meeting_series (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  church_id       uuid NOT NULL REFERENCES church(id),
  conversation_id uuid NOT NULL REFERENCES conversation(id) ON DELETE CASCADE,
  host_id         uuid NOT NULL REFERENCES person(id),
  title           text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 80),
  -- The first date. Later ones keep its time of day in the app's time zone.
  first_at        timestamptz NOT NULL,
  minutes         integer NOT NULL CHECK (minutes BETWEEN 5 AND 720),
  checkin         boolean NOT NULL,
  remind          integer CHECK (remind IN (0, 10, 60, 1440)),
  repeat          text NOT NULL CHECK (repeat IN ('daily', 'weekly', 'monthly', 'yearly')),
  -- How many dates in all. Null: it does not end.
  ends_after      integer CHECK (ends_after BETWEEN 2 AND 366),
  -- How many dates have been passed to space_meeting so far.
  made            integer NOT NULL DEFAULT 0,
  cancelled_at    timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX space_meeting_series_running_idx ON space_meeting_series (id) WHERE cancelled_at IS NULL;

ALTER TABLE space_meeting
  ADD COLUMN series_id uuid REFERENCES space_meeting_series(id) ON DELETE CASCADE,
  ADD COLUMN series_no integer,
  -- Minutes before the start that everyone is reminded, unless they chose for themselves. Null: nobody is.
  ADD COLUMN remind    integer DEFAULT 10 CHECK (remind IN (0, 10, 60, 1440)),
  -- The reminder times already dealt with, so each goes out once.
  ADD COLUMN reminded  integer[] NOT NULL DEFAULT '{}',
  ADD CONSTRAINT space_meeting_series_no CHECK ((series_id IS NULL) = (series_no IS NULL));
CREATE UNIQUE INDEX space_meeting_series_idx ON space_meeting (series_id, series_no);
CREATE INDEX space_meeting_starts_idx ON space_meeting (starts_at) WHERE cancelled_at IS NULL;

-- Reminded under the old rule (20 minutes before): not again at 10 minutes.
UPDATE space_meeting SET reminded = '{10}' WHERE reminded_at IS NOT NULL;

-- ---------- Each person's own reminder times ----------

CREATE TABLE space_meeting_reminder (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  church_id  uuid NOT NULL REFERENCES church(id),
  person_id  uuid NOT NULL REFERENCES person(id) ON DELETE CASCADE,
  -- One meeting, or every date of a series.
  meeting_id uuid REFERENCES space_meeting(id) ON DELETE CASCADE,
  series_id  uuid REFERENCES space_meeting_series(id) ON DELETE CASCADE,
  -- Empty: no reminders.
  minutes    integer[] NOT NULL CHECK (minutes <@ ARRAY[0, 10, 60, 1440]),
  CHECK (num_nonnulls(meeting_id, series_id) = 1),
  UNIQUE (meeting_id, person_id),
  UNIQUE (series_id, person_id)
);

-- ---------- Breakout rooms ----------

ALTER TABLE call_session
  -- How many rooms are open. 0: everyone is together.
  ADD COLUMN breakout_rooms integer NOT NULL DEFAULT 0 CHECK (breakout_rooms BETWEEN 0 AND 20),
  -- Goes up each time rooms open, and is part of their names, so an old token cannot open a new room.
  ADD COLUMN breakout_round integer NOT NULL DEFAULT 0;

-- Who belongs in which room, only while rooms are open.
CREATE TABLE call_breakout (
  call_id   uuid NOT NULL REFERENCES call_session(id) ON DELETE CASCADE,
  church_id uuid NOT NULL REFERENCES church(id),
  person_id uuid NOT NULL REFERENCES person(id) ON DELETE CASCADE,
  room      integer NOT NULL CHECK (room BETWEEN 1 AND 20),
  PRIMARY KEY (call_id, person_id)
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['space_meeting_series', 'space_meeting_reminder', 'call_breakout'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (church_id = current_setting(''app.church_id'', true)::uuid) WITH CHECK (church_id = current_setting(''app.church_id'', true)::uuid)',
      t);
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON space_meeting_series TO daveup_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON space_meeting_reminder, call_breakout TO daveup_app;
