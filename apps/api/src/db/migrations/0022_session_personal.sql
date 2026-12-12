-- "Personal use" (V3 organization sheet): a session can look at no organization
-- at all, even for someone who belongs to some. Only the journal and other
-- personal pages work then; switching to an organization turns it off.
ALTER TABLE session ADD COLUMN personal boolean NOT NULL DEFAULT false;
