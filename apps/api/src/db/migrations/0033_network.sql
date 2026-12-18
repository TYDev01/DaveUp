-- Network: several organizations under one owner (V3 prototype, Release 36;
-- developer notes section 4).
--
-- The owner is an organization on the Network plan. DaveUp staff set that plan
-- (Talk to us); its leader seats (church_billing.seats) are the network's seat
-- pool, 0 meaning no limit. Each organization in the network, the owner
-- included, is one network_member row holding the seats assigned to it. The
-- owner starts with the whole pool; seats given to another organization come
-- from free seats first, then from the owner's spare ones. Every
-- branch stays its own organization: members, spaces, join code and
-- administrators. The owner sees seat counts and member totals only.
--
-- All owner connection only, like billing.

CREATE TABLE network_member (
  -- The owner organization. Its own row has church_id = network_id.
  network_id          uuid NOT NULL REFERENCES church(id) ON DELETE CASCADE,
  church_id           uuid PRIMARY KEY REFERENCES church(id) ON DELETE CASCADE,
  -- Leader seats assigned from the pool. Not used while the pool has no limit.
  seats               integer NOT NULL DEFAULT 0 CHECK (seats >= 0),
  joined_at           timestamptz NOT NULL DEFAULT now(),
  -- A branch asked to leave; the owner approves or keeps it.
  leave_requested_at  timestamptz,
  leave_requested_by  uuid REFERENCES person(id),
  leave_note          text CHECK (leave_note IS NULL OR char_length(leave_note) <= 500)
);
CREATE INDEX network_member_network_idx ON network_member (network_id);

-- An invitation to join, sent to an organization's administrator by email.
-- Only a hash of the link's token is kept.
CREATE TABLE network_invite (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  network_id       uuid NOT NULL REFERENCES church(id) ON DELETE CASCADE,
  org_name         text NOT NULL CHECK (char_length(org_name) BETWEEN 2 AND 120),
  email            text NOT NULL CHECK (char_length(email) <= 200),
  -- Seats to give the organization when it joins (null: as many as its leaders).
  seats            integer CHECK (seats IS NULL OR seats > 0),
  token_hash       text NOT NULL UNIQUE,
  status           text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','cancelled')),
  accepted_church  uuid REFERENCES church(id) ON DELETE SET NULL,
  created_by       uuid REFERENCES person(id),
  created_at       timestamptz NOT NULL DEFAULT now(),
  expires_at       timestamptz NOT NULL,
  answered_at      timestamptz
);
CREATE INDEX network_invite_network_idx ON network_invite (network_id, status);

-- What changed in the network, in plain words, for its owner.
CREATE TABLE network_log (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  network_id  uuid NOT NULL REFERENCES church(id) ON DELETE CASCADE,
  actor_id    uuid REFERENCES person(id),
  text        text NOT NULL CHECK (char_length(text) <= 300),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX network_log_network_idx ON network_log (network_id, created_at DESC);

-- Networks that already exist (staff set the plan before this migration) get
-- their owner row. Every seat stays with the owner, so nothing changes for it;
-- seats given to other organizations later come out of the owner's spare seats.
INSERT INTO network_member (network_id, church_id, seats)
SELECT b.church_id, b.church_id, b.seats
FROM church_billing b
WHERE b.plan = 'network' AND b.status <> 'free'
ON CONFLICT DO NOTHING;
