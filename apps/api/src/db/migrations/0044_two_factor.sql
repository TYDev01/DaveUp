-- Two-factor sign-in: an authenticator app's code after the usual sign-in.
-- No grant to daveup_app: only sign-in and the account routes use these.

CREATE TABLE two_factor (
  person_id   uuid PRIMARY KEY REFERENCES person(id) ON DELETE CASCADE,
  -- The authenticator's key, encrypted with a key made from AUTH_SECRET.
  secret      text NOT NULL,
  -- Null while it is being set up.
  enabled_at  timestamptz,
  -- The 30-second step of the last code used: a code works once.
  last_step   bigint NOT NULL DEFAULT 0,
  -- Wrong codes, counted from failed_from.
  failed      integer NOT NULL DEFAULT 0,
  failed_from timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- Recovery codes, as hashes. Each works once.
CREATE TABLE two_factor_recovery (
  person_id uuid NOT NULL REFERENCES two_factor(person_id) ON DELETE CASCADE,
  code_hash text NOT NULL,
  used_at   timestamptz,
  PRIMARY KEY (person_id, code_hash)
);

-- Signed in with email, phone or Google, and still to enter the second code.
ALTER TABLE session ADD COLUMN pending boolean NOT NULL DEFAULT false;

-- Administrators need two-factor sign-in to use their administrator powers.
ALTER TABLE church ADD COLUMN admin_two_factor boolean NOT NULL DEFAULT false;
