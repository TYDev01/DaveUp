-- Inviting people from a list. Nobody is added to an organization without
-- agreeing: each person gets an email, and becomes a member when they accept.
CREATE TABLE member_invite (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  church_id       uuid NOT NULL REFERENCES church(id) ON DELETE CASCADE,
  -- Only while the invitation waits. Cleared once it is answered or cancelled.
  email           text CHECK (char_length(email) <= 254),
  full_name       text CHECK (char_length(full_name) <= 120),
  department      text CHECK (char_length(department) <= 60),
  -- Keeps "do not invite me again" without keeping the address.
  email_hash      text NOT NULL,
  status          text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','declined','cancelled')),
  -- The email itself, sent in the background.
  delivery        text NOT NULL DEFAULT 'queued' CHECK (delivery IN ('queued','sent','failed')),
  attempts        integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  queued_at       timestamptz NOT NULL DEFAULT now(),
  created_by      uuid NOT NULL REFERENCES person(id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  expires_at      timestamptz NOT NULL,
  CHECK ((status = 'pending') = (email IS NOT NULL))
);
CREATE UNIQUE INDEX member_invite_waiting_idx ON member_invite (church_id, email_hash) WHERE status = 'pending';
CREATE INDEX member_invite_church_idx ON member_invite (church_id, queued_at);
CREATE INDEX member_invite_queue_idx ON member_invite (next_attempt_at) WHERE delivery = 'queued' AND status = 'pending';

ALTER TABLE member_invite ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON member_invite
  USING (church_id = current_setting('app.church_id', true)::uuid)
  WITH CHECK (church_id = current_setting('app.church_id', true)::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON member_invite TO daveup_app;

-- The activity screen reads an organization's log newest first, by id.
CREATE INDEX audit_log_church_id_idx ON audit_log (church_id, id DESC);
