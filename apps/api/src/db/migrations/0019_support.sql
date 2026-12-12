-- DaveUp Support (V3): one private thread per person with the DaveUp team.
-- A thread belongs to a person, not an organization, so these tables are
-- owner-only (no RLS, no grant to daveup_app), like the notification queue.

CREATE TABLE support_thread (
  person_id uuid PRIMARY KEY REFERENCES person(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  last_message_at timestamptz NOT NULL DEFAULT now(),
  -- The person has seen staff replies up to here.
  person_read_at timestamptz NOT NULL DEFAULT now(),
  -- Staff have seen the person's messages up to here (null: never opened).
  staff_read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX support_thread_recent ON support_thread (last_message_at DESC);

CREATE TABLE support_message (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  person_id uuid NOT NULL REFERENCES support_thread(person_id) ON DELETE CASCADE,
  from_staff boolean NOT NULL,
  -- Who wrote it: the person, or the staff member who replied.
  author_id uuid REFERENCES person(id) ON DELETE SET NULL,
  -- The organization the person had open when they wrote, for context.
  church_id uuid REFERENCES church(id) ON DELETE SET NULL,
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 2000),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX support_message_thread ON support_message (person_id, created_at);
