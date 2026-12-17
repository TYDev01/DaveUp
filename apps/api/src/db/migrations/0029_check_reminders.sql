-- Reminders for a monthly check that is late: the person who has not finished
-- is reminded 3 and 7 days after it was due, and the other person is told at
-- 14 days (the end of the grace period). Each step is sent once.
-- 0: none yet, 1: 3 days, 2: 7 days, 3: the other person told.
ALTER TABLE assessment_cycle
  ADD COLUMN reminder_step smallint NOT NULL DEFAULT 0 CHECK (reminder_step BETWEEN 0 AND 3);

-- Checks already late when this runs count as reminded up to where they are,
-- so the first run does not send a burst of old reminders.
UPDATE assessment_cycle
SET reminder_step = CASE
  WHEN (now() AT TIME ZONE 'UTC')::date - due_on >= 14 THEN 3
  WHEN (now() AT TIME ZONE 'UTC')::date - due_on >= 7 THEN 2
  WHEN (now() AT TIME ZONE 'UTC')::date - due_on >= 3 THEN 1
  ELSE 0
END
WHERE completed_at IS NULL;

CREATE INDEX assessment_cycle_remind_idx ON assessment_cycle (due_on) WHERE completed_at IS NULL AND reminder_step < 3;
