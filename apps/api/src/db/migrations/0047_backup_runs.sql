-- What the nightly backup did (src/backup). DaveUp's own: only the owner
-- connection reads or writes it.
CREATE TABLE backup_run (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  started_at  timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  -- Null while it runs. True: stored, and a test restore matched the database.
  ok          boolean,
  -- The encrypted copy in the backup bucket.
  name        text,
  bytes       bigint,
  error       text,
  -- When staff were last told that nothing has succeeded since this run.
  alerted_at  timestamptz
);
CREATE INDEX backup_run_started_idx ON backup_run (started_at DESC);
