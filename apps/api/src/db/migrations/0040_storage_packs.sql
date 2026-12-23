-- Storage limits, and extra storage in packs of 30 GB (packages/shared/src/billing.ts).
-- Packs belong to the subscription, like leader seats. church.storage_packs is
-- the copy the upload checks read.
ALTER TABLE church ADD COLUMN storage_packs integer NOT NULL DEFAULT 0 CHECK (storage_packs >= 0);
-- When administrators were last told that storage is almost full.
ALTER TABLE church ADD COLUMN storage_warned_at timestamptz;

ALTER TABLE church_billing ADD COLUMN storage_packs integer NOT NULL DEFAULT 0 CHECK (storage_packs >= 0);
ALTER TABLE church_billing ADD COLUMN next_storage integer;
ALTER TABLE billing_payment ADD COLUMN storage_packs integer NOT NULL DEFAULT 0;

-- Each upload adds up what its organization keeps.
CREATE INDEX shared_file_church_idx ON shared_file (church_id) INCLUDE (size_bytes) WHERE status <> 'deleted';
CREATE INDEX library_file_church_idx ON library_file (church_id) INCLUDE (size_bytes);
