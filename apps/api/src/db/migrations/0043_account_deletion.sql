-- Deleting an account. The person asks, waits 14 days (and can change their
-- mind), then their personal data is erased. The person row stays, without a
-- name or contact details, because organizations' records point at it.

ALTER TABLE person ADD COLUMN deleted_at timestamptz;
ALTER TABLE person DROP CONSTRAINT person_has_contact;
ALTER TABLE person ADD CONSTRAINT person_has_contact CHECK (deleted_at IS NOT NULL OR phone IS NOT NULL OR email IS NOT NULL);

-- Accounts waiting to be deleted. The row goes when they are, or when the
-- person keeps the account. No grant to daveup_app: only the account routes
-- and the clock use it.
CREATE TABLE account_deletion (
  person_id    uuid PRIMARY KEY REFERENCES person(id) ON DELETE CASCADE,
  requested_at timestamptz NOT NULL DEFAULT now(),
  due_at       timestamptz NOT NULL,
  -- When the reminder shortly before the day was sent.
  reminded_at  timestamptz
);
CREATE INDEX account_deletion_due_idx ON account_deletion (due_at);

ALTER TABLE otp_challenge DROP CONSTRAINT otp_challenge_purpose_check;
ALTER TABLE otp_challenge ADD CONSTRAINT otp_challenge_purpose_check CHECK (purpose IN ('signin', 'change_email', 'delete_account'));
ALTER TABLE otp_challenge DROP CONSTRAINT otp_change_has_person;
ALTER TABLE otp_challenge ADD CONSTRAINT otp_change_has_person CHECK (purpose = 'signin' OR person_id IS NOT NULL);
