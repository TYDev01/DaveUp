-- One weekly brief per leader, per organization. The row is claimed in the
-- same transaction that queues the brief, so several servers never send two.
CREATE TABLE leader_brief (
  church_id   uuid NOT NULL REFERENCES church(id),
  person_id   uuid NOT NULL REFERENCES person(id),
  -- the Monday
  week        date NOT NULL,
  -- false: there was nothing to tell them, or they turned it off
  sent        boolean NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (church_id, person_id, week)
);

ALTER TABLE leader_brief ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON leader_brief
  USING (church_id = current_setting('app.church_id', true)::uuid)
  WITH CHECK (church_id = current_setting('app.church_id', true)::uuid);
GRANT SELECT, INSERT ON leader_brief TO daveup_app;
