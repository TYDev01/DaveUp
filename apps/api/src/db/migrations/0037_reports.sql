-- Organization reports count messages in a church over a period.
CREATE INDEX message_church_created_idx ON message (church_id, created_at);
