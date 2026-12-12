-- Profile pictures. One small square image per person (the app crops and
-- shrinks it before upload), kept in the database so it works wherever the
-- API runs, with or without file storage. Owner-only: the API checks who may
-- see a picture (people who share an organization) before serving it.
CREATE TABLE person_avatar (
  person_id   uuid PRIMARY KEY REFERENCES person(id) ON DELETE CASCADE,
  mime        text NOT NULL CHECK (mime IN ('image/webp', 'image/jpeg', 'image/png')),
  bytes       bytea NOT NULL CHECK (octet_length(bytes) BETWEEN 1 AND 400000),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
