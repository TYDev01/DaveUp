-- Care and community (V3 Tools): birthdays for Celebrations, how someone likes
-- to be addressed, and when they last opened Activity (for the unread dot).
-- Only the day and month of a birthday: DaveUp never asks for the year.
ALTER TABLE person
  ADD COLUMN birth_month      smallint CHECK (birth_month BETWEEN 1 AND 12),
  ADD COLUMN birth_day        smallint CHECK (birth_day BETWEEN 1 AND 31),
  ADD COLUMN birthday_visible boolean NOT NULL DEFAULT true,
  ADD COLUMN preferred_name   text CHECK (char_length(preferred_name) <= 40),
  ADD COLUMN title            text CHECK (char_length(title) <= 30),
  ADD COLUMN activity_seen_at timestamptz;
ALTER TABLE person ADD CONSTRAINT person_birthday_pair CHECK ((birth_month IS NULL) = (birth_day IS NULL));
