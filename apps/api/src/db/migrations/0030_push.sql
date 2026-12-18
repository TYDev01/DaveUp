-- Push notifications to phones and browsers (Web Push with VAPID keys).
-- A subscription belongs to the signed-in session that turned it on: signing
-- out removes it, and a session that has expired or been revoked never
-- receives anything, so a shared phone stops showing the last person's
-- messages.

CREATE TABLE push_subscription (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  person_id   uuid NOT NULL REFERENCES person(id) ON DELETE CASCADE,
  session_id  uuid NOT NULL REFERENCES session(id) ON DELETE CASCADE,
  -- The push service's address for this browser; unique per browser and app.
  endpoint    text NOT NULL UNIQUE CHECK (char_length(endpoint) BETWEEN 10 AND 1000),
  p256dh      text NOT NULL CHECK (char_length(p256dh) <= 200),
  auth        text NOT NULL CHECK (char_length(auth) <= 100),
  user_agent  text CHECK (char_length(user_agent) <= 300),
  created_at  timestamptz NOT NULL DEFAULT now(),
  last_ok_at  timestamptz,
  -- Failed sends in a row; the subscription is dropped after several.
  failures    smallint NOT NULL DEFAULT 0
);
CREATE INDEX push_subscription_person_idx ON push_subscription (person_id);
CREATE INDEX push_subscription_session_idx ON push_subscription (session_id);

-- Pushes waiting to go out. Rows are queued in the same transaction as the
-- change, so nothing is sent for a change that rolled back.
CREATE TABLE push_outbox (
  id          bigserial PRIMARY KEY,
  person_id   uuid NOT NULL REFERENCES person(id) ON DELETE CASCADE,
  -- { title, body, url, tag, quiet, kind }
  payload     jsonb NOT NULL,
  -- Messages and calls: delivered at once, and not kept long if the phone is off.
  urgent      boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now(),
  sent_at     timestamptz
);
CREATE INDEX push_outbox_due_idx ON push_outbox (id) WHERE sent_at IS NULL;

-- Both tables are owner-only, like the notification queue: no row-level
-- security and no grant to daveup_app. The app role queues pushes through this
-- function, which adds rows only for people with a live subscription, so a
-- message to a large space does not fill the queue with rows nobody receives.
CREATE FUNCTION queue_push(p_people uuid[], p_payload jsonb, p_urgent boolean) RETURNS integer
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH ins AS (
    INSERT INTO push_outbox (person_id, payload, urgent)
    SELECT DISTINCT s.person_id, p_payload, p_urgent
    FROM push_subscription s
    JOIN session se ON se.id = s.session_id
    WHERE s.person_id = ANY (p_people) AND se.revoked_at IS NULL AND se.expires_at > now()
    RETURNING 1
  )
  SELECT count(*)::int FROM ins;
$$;
REVOKE ALL ON FUNCTION queue_push(uuid[], jsonb, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION queue_push(uuid[], jsonb, boolean) TO daveup_app;
