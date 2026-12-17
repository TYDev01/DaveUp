-- Spaces: General for everyone, departments, cells, channels and topics inside
-- them, group chats; reactions, threads, pins, saved messages, send later,
-- meetings, private check-ins, celebrations and who is online.

-- ---------- Kinds of conversation ----------

ALTER TABLE conversation DROP CONSTRAINT conversation_kind_check;
ALTER TABLE conversation ADD CONSTRAINT conversation_kind_check
  CHECK (kind IN ('direct', 'cell', 'group', 'dept', 'general', 'channel', 'topic'));
ALTER TABLE conversation
  -- channels belong to a space, topics to a channel
  ADD COLUMN parent_id    uuid REFERENCES conversation(id) ON DELETE CASCADE,
  ADD COLUMN purpose      text NOT NULL DEFAULT 'fellowship' CHECK (purpose IN ('fellowship', 'project')),
  ADD COLUMN visibility   text NOT NULL DEFAULT 'private' CHECK (visibility IN ('private', 'org')),
  ADD COLUMN ends_on      date,
  ADD COLUMN emoji        text CHECK (char_length(emoji) <= 16),
  -- channels: everyone in the space is in it; otherwise people are chosen, and may join themselves when "open"
  ADD COLUMN everyone     boolean NOT NULL DEFAULT true,
  ADD COLUMN open         boolean NOT NULL DEFAULT false,
  ADD COLUMN topics_on    boolean NOT NULL DEFAULT false,
  -- rules of a space, followed by its channels and topics
  ADD COLUMN admins_only  boolean NOT NULL DEFAULT false,
  ADD COLUMN threads_on   boolean NOT NULL DEFAULT true,
  ADD COLUMN reactions_on boolean NOT NULL DEFAULT true,
  ADD COLUMN members_add  boolean NOT NULL DEFAULT false,
  ADD COLUMN code         text UNIQUE,
  ADD CONSTRAINT conversation_parent_check CHECK ((kind IN ('channel', 'topic')) = (parent_id IS NOT NULL)),
  ADD CONSTRAINT conversation_named_check CHECK (kind IN ('direct', 'group') OR name IS NOT NULL);
CREATE UNIQUE INDEX conversation_general_unique ON conversation (church_id) WHERE kind = 'general';
CREATE UNIQUE INDEX conversation_dept_unique ON conversation (church_id, lower(name)) WHERE kind = 'dept';
CREATE INDEX conversation_parent_idx ON conversation (parent_id) WHERE parent_id IS NOT NULL;

ALTER TABLE conversation_member
  ADD COLUMN pinned_at     timestamptz,
  ADD COLUMN favourite     boolean NOT NULL DEFAULT false,
  ADD COLUMN notify        text NOT NULL DEFAULT 'all' CHECK (notify IN ('all', 'mentions', 'mute')),
  ADD COLUMN muted_until   timestamptz,
  ADD COLUMN marked_unread boolean NOT NULL DEFAULT false,
  -- "archived" by this person only, or "cleared" from their archived list
  ADD COLUMN shelf         text CHECK (shelf IN ('archived', 'cleared')),
  -- highest message that has reached one of this person's devices
  ADD COLUMN delivered_seq bigint NOT NULL DEFAULT 0;
UPDATE conversation_member SET delivered_seq = last_read_seq;

-- A picture for a space, small enough to keep here (as person_avatar).
CREATE TABLE conversation_photo (
  conversation_id uuid PRIMARY KEY REFERENCES conversation(id) ON DELETE CASCADE,
  church_id       uuid NOT NULL REFERENCES church(id),
  mime            text NOT NULL CHECK (mime IN ('image/webp', 'image/jpeg', 'image/png')),
  bytes           bytea NOT NULL CHECK (octet_length(bytes) <= 400000),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

-- Asking to join a department. Answered requests are kept, so a person knows.
CREATE TABLE space_request (
  conversation_id uuid NOT NULL REFERENCES conversation(id) ON DELETE CASCADE,
  church_id       uuid NOT NULL REFERENCES church(id),
  person_id       uuid NOT NULL REFERENCES person(id) ON DELETE CASCADE,
  status          text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'approved', 'declined')),
  created_at      timestamptz NOT NULL DEFAULT now(),
  decided_by      uuid REFERENCES person(id),
  decided_at      timestamptz,
  PRIMARY KEY (conversation_id, person_id)
);

-- ---------- Messages ----------

ALTER TABLE message
  -- a reply inside a thread: shown in the thread, not in the conversation
  ADD COLUMN thread_id uuid REFERENCES message(id) ON DELETE CASCADE,
  ADD COLUMN pinned_at timestamptz,
  ADD COLUMN pinned_by uuid REFERENCES person(id);
CREATE INDEX message_thread_idx ON message (thread_id, seq) WHERE thread_id IS NOT NULL;
CREATE INDEX message_pinned_idx ON message (conversation_id, pinned_at) WHERE pinned_at IS NOT NULL;

CREATE TABLE message_reaction (
  message_id uuid NOT NULL REFERENCES message(id) ON DELETE CASCADE,
  church_id  uuid NOT NULL REFERENCES church(id),
  person_id  uuid NOT NULL REFERENCES person(id) ON DELETE CASCADE,
  emoji      text NOT NULL CHECK (char_length(emoji) <= 16),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (message_id, person_id, emoji)
);

CREATE TABLE message_saved (
  message_id uuid NOT NULL REFERENCES message(id) ON DELETE CASCADE,
  church_id  uuid NOT NULL REFERENCES church(id),
  person_id  uuid NOT NULL REFERENCES person(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (person_id, message_id)
);

-- Written now, sent later. "plan" is the same request the app sends at once.
CREATE TABLE scheduled_message (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  church_id  uuid NOT NULL REFERENCES church(id),
  person_id  uuid NOT NULL REFERENCES person(id) ON DELETE CASCADE,
  send_at    timestamptz NOT NULL,
  label      text NOT NULL,
  plan       jsonb NOT NULL,
  status     text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'sent', 'failed')),
  error      text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX scheduled_message_due_idx ON scheduled_message (send_at) WHERE status = 'waiting';

-- ---------- Meetings ----------

CREATE TABLE space_meeting (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  church_id       uuid NOT NULL REFERENCES church(id),
  conversation_id uuid NOT NULL REFERENCES conversation(id) ON DELETE CASCADE,
  title           text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 80),
  starts_at       timestamptz NOT NULL,
  minutes         integer NOT NULL CHECK (minutes BETWEEN 5 AND 720),
  host_id         uuid NOT NULL REFERENCES person(id),
  checkin         boolean NOT NULL DEFAULT true,
  -- [{ title, minutes, personId }]
  agenda          jsonb NOT NULL DEFAULT '[]'::jsonb,
  reminded_at     timestamptz,
  nudged_at       timestamptz,
  cancelled_at    timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX space_meeting_conversation_idx ON space_meeting (conversation_id, starts_at);
CREATE INDEX space_meeting_soon_idx ON space_meeting (starts_at) WHERE reminded_at IS NULL AND cancelled_at IS NULL;

CREATE TABLE space_meeting_person (
  meeting_id uuid NOT NULL REFERENCES space_meeting(id) ON DELETE CASCADE,
  church_id  uuid NOT NULL REFERENCES church(id),
  person_id  uuid NOT NULL REFERENCES person(id) ON DELETE CASCADE,
  answer     text CHECK (answer IN ('going', 'maybe', 'no')),
  seen_at    timestamptz,
  present_at timestamptz,
  PRIMARY KEY (meeting_id, person_id)
);

-- ---------- Check-ins: a question to a space, answered privately ----------

CREATE TABLE space_question (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  church_id       uuid NOT NULL REFERENCES church(id),
  conversation_id uuid NOT NULL REFERENCES conversation(id) ON DELETE CASCADE,
  asked_by        uuid NOT NULL REFERENCES person(id),
  question        text NOT NULL CHECK (char_length(question) BETWEEN 1 AND 160),
  -- [{ text, flag }]
  options         jsonb NOT NULL,
  nudged_at       timestamptz,
  closed_at       timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX space_question_conversation_idx ON space_question (conversation_id, created_at DESC);

CREATE TABLE space_answer (
  question_id uuid NOT NULL REFERENCES space_question(id) ON DELETE CASCADE,
  church_id   uuid NOT NULL REFERENCES church(id),
  person_id   uuid NOT NULL REFERENCES person(id) ON DELETE CASCADE,
  choice      integer NOT NULL CHECK (choice BETWEEN 0 AND 3),
  note        text NOT NULL DEFAULT '' CHECK (char_length(note) <= 200),
  answered_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (question_id, person_id)
);

-- ---------- Celebrations ----------

-- How leaders of this organization address someone, for personal messages.
-- Empty: the person's own title and preferred name.
ALTER TABLE membership
  ADD COLUMN called_title text CHECK (char_length(called_title) <= 20),
  ADD COLUMN called_name  text CHECK (char_length(called_name) <= 30);

ALTER TABLE person
  ADD COLUMN wedding_on date,
  -- sounds, mentions, direct messages, meeting reminders, quiet hours, online status, read receipts
  ADD COLUMN chat_prefs jsonb NOT NULL DEFAULT '{}'::jsonb;

CREATE TABLE celebration_setting (
  church_id        uuid PRIMARY KEY REFERENCES church(id),
  birthdays        boolean NOT NULL DEFAULT false,
  anniversaries    boolean NOT NULL DEFAULT false,
  hour             integer NOT NULL DEFAULT 8 CHECK (hour BETWEEN 0 AND 23),
  general          boolean NOT NULL DEFAULT false,
  birthday_text    text NOT NULL CHECK (char_length(birthday_text) BETWEEN 1 AND 600),
  anniversary_text text NOT NULL CHECK (char_length(anniversary_text) BETWEEN 1 AND 600),
  -- greetings go out in this administrator's name
  set_by           uuid NOT NULL REFERENCES person(id),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE celebration_greeting (
  church_id  uuid NOT NULL REFERENCES church(id),
  person_id  uuid NOT NULL REFERENCES person(id) ON DELETE CASCADE,
  kind       text NOT NULL CHECK (kind IN ('birthday', 'anniversary')),
  year       integer NOT NULL,
  state      text NOT NULL CHECK (state IN ('sent', 'skipped', 'scheduled')),
  scheduled_id uuid REFERENCES scheduled_message(id) ON DELETE CASCADE,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (church_id, person_id, kind, year)
);

-- ---------- Who is online ----------

CREATE TABLE person_presence (
  person_id uuid PRIMARY KEY REFERENCES person(id) ON DELETE CASCADE,
  state     text NOT NULL CHECK (state IN ('online', 'away', 'offline')),
  seen_at   timestamptz NOT NULL DEFAULT now()
);

-- Notifications are read one at a time, or all at once.
ALTER TABLE notification ADD COLUMN read_at timestamptz;

-- ---------- Row-level security ----------

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['conversation_photo','space_request','message_reaction','message_saved','scheduled_message','space_meeting','space_meeting_person','space_question','space_answer','celebration_setting','celebration_greeting'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (church_id = current_setting(''app.church_id'', true)::uuid) WITH CHECK (church_id = current_setting(''app.church_id'', true)::uuid)',
      t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO daveup_app', t);
  END LOOP;
END $$;
GRANT DELETE ON conversation TO daveup_app;
GRANT SELECT ON person_presence TO daveup_app;
-- The app reads only these columns of a person; contact details stay out of reach.
GRANT SELECT (title, preferred_name, birth_month, birth_day, birthday_visible, wedding_on, chat_prefs) ON person TO daveup_app;

-- ---------- Keeping people in the right places ----------

-- Joining a space joins its "everyone" channels, and theirs their topics.
-- Leaving it leaves them all. Leading it leads them.
CREATE FUNCTION space_member_sync() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO conversation_member (conversation_id, church_id, person_id, role, last_read_seq, delivered_seq, added_by)
    SELECT c.id, NEW.church_id, NEW.person_id, NEW.role, s.n, s.n, NEW.added_by
    FROM conversation c
    CROSS JOIN LATERAL (SELECT coalesce(max(seq), 0) AS n FROM message WHERE conversation_id = c.id) s
    WHERE c.parent_id = NEW.conversation_id AND c.everyone
    ON CONFLICT DO NOTHING;
  ELSIF TG_OP = 'UPDATE' THEN
    UPDATE conversation_member m SET role = NEW.role
    FROM conversation c
    WHERE c.parent_id = NEW.conversation_id AND m.conversation_id = c.id AND m.person_id = NEW.person_id AND m.role <> NEW.role;
  ELSE
    DELETE FROM conversation_member m USING conversation c
    WHERE c.parent_id = OLD.conversation_id AND m.conversation_id = c.id AND m.person_id = OLD.person_id;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER space_member_sync_change AFTER INSERT OR DELETE ON conversation_member
  FOR EACH ROW EXECUTE FUNCTION space_member_sync();
CREATE TRIGGER space_member_sync_role AFTER UPDATE OF role ON conversation_member
  FOR EACH ROW WHEN (OLD.role IS DISTINCT FROM NEW.role) EXECUTE FUNCTION space_member_sync();

-- Put a person in a space, caught up: history is there to read, not unread.
CREATE FUNCTION space_put(space uuid, church uuid, person uuid, as_role text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  INSERT INTO conversation_member (conversation_id, church_id, person_id, role, last_read_seq, delivered_seq)
  SELECT space, church, person, as_role, n, n FROM (SELECT coalesce(max(seq), 0) AS n FROM message WHERE conversation_id = space) s
  ON CONFLICT (conversation_id, person_id) DO NOTHING
$$;

-- General holds every approved member, led by the administrators. A department
-- space holds the people whose profile names that department.
CREATE FUNCTION membership_spaces() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  g uuid;
  d uuid;
  lead text := CASE WHEN NEW.is_admin THEN 'leader' ELSE 'member' END;
BEGIN
  IF NEW.status = 'approved' THEN
    INSERT INTO conversation (church_id, kind, name, description, created_by)
      SELECT c.id, 'general', 'General', 'News and updates for everyone in the organization.', c.created_by FROM church c WHERE c.id = NEW.church_id
      ON CONFLICT (church_id) WHERE kind = 'general' DO NOTHING;
    SELECT id INTO g FROM conversation WHERE church_id = NEW.church_id AND kind = 'general';
    PERFORM space_put(g, NEW.church_id, NEW.person_id, lead);
    UPDATE conversation_member SET role = lead WHERE conversation_id = g AND person_id = NEW.person_id AND role <> lead;
    IF TG_OP = 'UPDATE' AND OLD.department IS NOT NULL AND lower(OLD.department) IS DISTINCT FROM lower(NEW.department) THEN
      DELETE FROM conversation_member m USING conversation c
        WHERE m.conversation_id = c.id AND m.person_id = NEW.person_id AND c.church_id = NEW.church_id AND c.kind = 'dept' AND lower(c.name) = lower(OLD.department);
    END IF;
    IF NEW.department IS NOT NULL THEN
      SELECT id INTO d FROM conversation WHERE church_id = NEW.church_id AND kind = 'dept' AND archived_at IS NULL AND lower(name) = lower(NEW.department);
      IF d IS NOT NULL THEN PERFORM space_put(d, NEW.church_id, NEW.person_id, 'member'); END IF;
    END IF;
  ELSIF TG_OP = 'UPDATE' AND OLD.status = 'approved' THEN
    DELETE FROM conversation_member m USING conversation c
      WHERE m.conversation_id = c.id AND m.person_id = NEW.person_id AND c.church_id = NEW.church_id AND c.kind IN ('general', 'dept');
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER membership_spaces_new AFTER INSERT ON membership FOR EACH ROW EXECUTE FUNCTION membership_spaces();
CREATE TRIGGER membership_spaces_change AFTER UPDATE OF status, is_admin, department ON membership FOR EACH ROW EXECUTE FUNCTION membership_spaces();

-- A department on the list has a space; taking it off the list archives it.
CREATE FUNCTION department_space() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE d uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    UPDATE conversation SET archived_at = now() WHERE church_id = OLD.church_id AND kind = 'dept' AND archived_at IS NULL AND lower(name) = lower(OLD.name);
    RETURN NULL;
  END IF;
  INSERT INTO conversation (church_id, kind, name, visibility, created_by) VALUES (NEW.church_id, 'dept', left(NEW.name, 80), 'org', NEW.created_by)
    ON CONFLICT (church_id, lower(name)) WHERE kind = 'dept' DO UPDATE SET archived_at = NULL
    RETURNING id INTO d;
  PERFORM space_put(d, m.church_id, m.person_id, 'member') FROM membership m
    WHERE m.church_id = NEW.church_id AND m.status = 'approved' AND lower(m.department) = lower(NEW.name);
  RETURN NULL;
END $$;
CREATE TRIGGER department_space_change AFTER INSERT OR DELETE ON department FOR EACH ROW EXECUTE FUNCTION department_space();

REVOKE EXECUTE ON FUNCTION space_put(uuid, uuid, uuid, text) FROM PUBLIC;

-- ---------- Organizations already here ----------

INSERT INTO conversation (church_id, kind, name, description, created_by)
  SELECT id, 'general', 'General', 'News and updates for everyone in the organization.', created_by FROM church;
INSERT INTO conversation_member (conversation_id, church_id, person_id, role)
  SELECT c.id, c.church_id, m.person_id, CASE WHEN m.is_admin THEN 'leader' ELSE 'member' END
  FROM conversation c JOIN membership m ON m.church_id = c.church_id AND m.status = 'approved' WHERE c.kind = 'general'
  ON CONFLICT DO NOTHING;
INSERT INTO conversation (church_id, kind, name, visibility, created_by)
  SELECT DISTINCT ON (church_id, lower(name)) church_id, 'dept', left(name, 80), 'org', created_by FROM department;
INSERT INTO conversation_member (conversation_id, church_id, person_id)
  SELECT c.id, c.church_id, m.person_id
  FROM conversation c JOIN membership m ON m.church_id = c.church_id AND m.status = 'approved' AND lower(m.department) = lower(c.name) WHERE c.kind = 'dept'
  ON CONFLICT DO NOTHING;
