-- A leader can lock a group call. People who come after that wait until a
-- leader lets them in. Anyone who was already in the call can come back.
ALTER TABLE call_session ADD COLUMN locked_at timestamptz;

CREATE TABLE call_waiting (
  call_id    uuid NOT NULL REFERENCES call_session(id) ON DELETE CASCADE,
  church_id  uuid NOT NULL REFERENCES church(id),
  person_id  uuid NOT NULL REFERENCES person(id),
  asked_at   timestamptz NOT NULL DEFAULT now(),
  -- the browser asks again every few seconds, so a closed tab drops off the list
  seen_at    timestamptz NOT NULL DEFAULT now(),
  -- null until a leader answers
  let_in     boolean,
  PRIMARY KEY (call_id, person_id)
);

ALTER TABLE call_waiting ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON call_waiting
  USING (church_id = current_setting('app.church_id', true)::uuid)
  WITH CHECK (church_id = current_setting('app.church_id', true)::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON call_waiting TO daveup_app;
