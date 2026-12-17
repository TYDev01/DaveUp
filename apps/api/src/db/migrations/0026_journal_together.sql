-- Journal (redesign): materials, projects, vision boards, team notes, sharing
-- with people and Spaces, comments, official events and saved look-backs.
-- Like the rest of the Journal, everything is read through the owner
-- connection with explicit person checks (lib/together.ts).

-- ---------- Files people add to their own Journal and to events ----------
CREATE TABLE journal_file (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  person_id   uuid NOT NULL REFERENCES person(id) ON DELETE CASCADE,
  name        text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 200),
  mime        text NOT NULL,
  size_bytes  bigint NOT NULL CHECK (size_bytes > 0),
  storage_key text NOT NULL UNIQUE,
  status      text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'ready')),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX journal_file_person_idx ON journal_file (person_id, created_at DESC);

-- ---------- Projects, vision boards and team notes ----------
CREATE TABLE collab_item (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  type        text NOT NULL CHECK (type IN ('project', 'board', 'note')),
  owner_id    uuid NOT NULL REFERENCES person(id) ON DELETE CASCADE,
  -- Set when it belongs to an organization. Only its members can be added.
  church_id   uuid REFERENCES church(id) ON DELETE CASCADE,
  title       text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
  -- Type-specific settings (ProjectConfig, BoardConfig, NoteConfig).
  config      jsonb NOT NULL DEFAULT '{}'::jsonb,
  -- A team note can belong to a project.
  project_id  uuid REFERENCES collab_item(id) ON DELETE SET NULL,
  archived_at timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX collab_item_owner_idx ON collab_item (owner_id, type, updated_at DESC);
CREATE INDEX collab_item_project_idx ON collab_item (project_id) WHERE project_id IS NOT NULL;

-- Who besides the owner can open an item or a journal entry: a person, or
-- everyone in a Space. It counts only while they belong to the organization.
CREATE TABLE collab_access (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id         uuid REFERENCES collab_item(id) ON DELETE CASCADE,
  entry_id        uuid REFERENCES journal_entry(id) ON DELETE CASCADE,
  person_id       uuid REFERENCES person(id) ON DELETE CASCADE,
  conversation_id uuid REFERENCES conversation(id) ON DELETE CASCADE,
  church_id       uuid NOT NULL REFERENCES church(id) ON DELETE CASCADE,
  level           text NOT NULL CHECK (level IN ('view', 'comment', 'edit')),
  -- They asked to edit and are waiting for an answer.
  wants_edit      boolean NOT NULL DEFAULT false,
  added_by        uuid NOT NULL REFERENCES person(id) ON DELETE CASCADE,
  created_at      timestamptz NOT NULL DEFAULT now(),
  CHECK (num_nonnulls(item_id, entry_id) = 1),
  CHECK (num_nonnulls(person_id, conversation_id) = 1)
);
CREATE UNIQUE INDEX collab_access_unique ON collab_access (item_id, entry_id, person_id, conversation_id) NULLS NOT DISTINCT;
CREATE INDEX collab_access_person_idx ON collab_access (person_id) WHERE person_id IS NOT NULL;
CREATE INDEX collab_access_space_idx ON collab_access (conversation_id) WHERE conversation_id IS NOT NULL;
CREATE INDEX collab_access_entry_idx ON collab_access (entry_id) WHERE entry_id IS NOT NULL;

-- Someone who left a shared Space item on their own. The Space's access stays.
CREATE TABLE collab_left (
  person_id uuid NOT NULL REFERENCES person(id) ON DELETE CASCADE,
  access_id uuid NOT NULL REFERENCES collab_access(id) ON DELETE CASCADE,
  PRIMARY KEY (person_id, access_id)
);

-- Journal entries the owner added to a project: its members can read them.
CREATE TABLE project_entry (
  project_id uuid NOT NULL REFERENCES collab_item(id) ON DELETE CASCADE,
  entry_id   uuid NOT NULL REFERENCES journal_entry(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, entry_id)
);
CREATE INDEX project_entry_entry_idx ON project_entry (entry_id);

-- A project's files and links.
CREATE TABLE project_file (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES collab_item(id) ON DELETE CASCADE,
  title      text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
  file_id    uuid REFERENCES journal_file(id) ON DELETE CASCADE,
  url        text CHECK (char_length(url) <= 1000),
  added_by   uuid NOT NULL REFERENCES person(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (num_nonnulls(file_id, url) = 1)
);
CREATE INDEX project_file_project_idx ON project_file (project_id);

-- ---------- Boards ----------
CREATE TABLE board_card (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  board_id    uuid NOT NULL REFERENCES collab_item(id) ON DELETE CASCADE,
  kind        text NOT NULL CHECK (kind IN ('photo', 'statement', 'scripture', 'goal')),
  title       text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 160),
  description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 1000),
  area        text CHECK (char_length(area) <= 40),
  photo_id    uuid REFERENCES journal_file(id) ON DELETE SET NULL,
  target_on   date,
  target_year integer CHECK (target_year BETWEEN 2000 AND 2100),
  status      text NOT NULL DEFAULT 'dreaming' CHECK (status IN ('dreaming', 'doing', 'achieved')),
  achieved_on date,
  -- Left out of saved images and shared copies unless ticked.
  sensitive   boolean NOT NULL DEFAULT false,
  goal_id     uuid REFERENCES journal_entry(id) ON DELETE SET NULL,
  position    double precision NOT NULL,
  added_by    uuid NOT NULL REFERENCES person(id) ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX board_card_board_idx ON board_card (board_id, position);

-- ---------- Team notes ----------
CREATE TABLE note_section (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  note_id    uuid NOT NULL REFERENCES collab_item(id) ON DELETE CASCADE,
  name       text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  body       text NOT NULL DEFAULT '' CHECK (char_length(body) <= 20000),
  owner_id   uuid REFERENCES person(id) ON DELETE SET NULL,
  status     text NOT NULL DEFAULT 'drafting' CHECK (status IN ('drafting', 'review', 'done')),
  review_on  date,
  position   integer NOT NULL,
  -- Goes up with every change, so a save made from old text is caught.
  revision   integer NOT NULL DEFAULT 1,
  updated_by uuid REFERENCES person(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX note_section_note_idx ON note_section (note_id, position);

CREATE TABLE note_version (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  note_id    uuid NOT NULL REFERENCES collab_item(id) ON DELETE CASCADE,
  -- Null when the whole note was saved under a name.
  section_id uuid,
  name       text CHECK (char_length(name) BETWEEN 1 AND 60),
  -- [{ id, name, body }]: one section, or all of them.
  sections   jsonb NOT NULL,
  by_id      uuid REFERENCES person(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX note_version_note_idx ON note_version (note_id, created_at DESC);

CREATE TABLE note_presence (
  note_id    uuid NOT NULL REFERENCES collab_item(id) ON DELETE CASCADE,
  person_id  uuid NOT NULL REFERENCES person(id) ON DELETE CASCADE,
  section_id uuid,
  editing    boolean NOT NULL DEFAULT false,
  seen_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (note_id, person_id)
);

-- ---------- Tasks people share ----------
CREATE TABLE collab_task (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- The project, board or note it belongs to.
  item_id     uuid NOT NULL REFERENCES collab_item(id) ON DELETE CASCADE,
  card_id     uuid REFERENCES board_card(id) ON DELETE CASCADE,
  title       text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 160),
  description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 2000),
  assignee_id uuid REFERENCES person(id) ON DELETE SET NULL,
  -- Whether the assignee has answered.
  accepted    text NOT NULL DEFAULT 'none' CHECK (accepted IN ('none', 'waiting', 'accepted', 'declined')),
  due_at      timestamptz,
  due_all_day boolean NOT NULL DEFAULT true,
  priority    text CHECK (priority IN ('low', 'medium', 'high')),
  status      text NOT NULL DEFAULT 'todo' CHECK (status IN ('todo', 'doing', 'done')),
  done_at     timestamptz,
  created_by  uuid NOT NULL REFERENCES person(id) ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX collab_task_item_idx ON collab_task (item_id, created_at);
CREATE INDEX collab_task_assignee_idx ON collab_task (assignee_id) WHERE assignee_id IS NOT NULL;

-- ---------- Comments ----------
CREATE TABLE collab_comment (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id     uuid REFERENCES collab_item(id) ON DELETE CASCADE,
  entry_id    uuid REFERENCES journal_entry(id) ON DELETE CASCADE,
  -- Narrower than the item: a task or a card in it.
  task_id     uuid REFERENCES collab_task(id) ON DELETE CASCADE,
  card_id     uuid REFERENCES board_card(id) ON DELETE CASCADE,
  -- A reply belongs to the comment that started the thread.
  parent_id   uuid REFERENCES collab_comment(id) ON DELETE CASCADE,
  author_id   uuid NOT NULL REFERENCES person(id) ON DELETE CASCADE,
  -- The words it is about.
  quote       text CHECK (char_length(quote) <= 300),
  body        text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 2000),
  resolved_at timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CHECK (num_nonnulls(item_id, entry_id) = 1)
);
CREATE INDEX collab_comment_item_idx ON collab_comment (item_id, created_at) WHERE item_id IS NOT NULL;
CREATE INDEX collab_comment_entry_idx ON collab_comment (entry_id, created_at) WHERE entry_id IS NOT NULL;

-- Reports go to DaveUp staff, and to the organization's administrators when
-- the reporter asks (never to the person reported).
CREATE TABLE content_report (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reporter_id   uuid NOT NULL REFERENCES person(id) ON DELETE CASCADE,
  about_id      uuid REFERENCES person(id) ON DELETE SET NULL,
  church_id     uuid REFERENCES church(id) ON DELETE SET NULL,
  reason        text NOT NULL CHECK (reason IN ('harassment', 'child', 'spam', 'private', 'other')),
  details       text NOT NULL DEFAULT '' CHECK (char_length(details) <= 2000),
  -- What it is about: "entry", "project", "comment" and so on, with its id.
  target_type   text NOT NULL,
  target_id     uuid,
  tell_admins   boolean NOT NULL DEFAULT false,
  handled_at    timestamptz,
  handled_by    uuid REFERENCES person(id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX content_report_open_idx ON content_report (created_at DESC) WHERE handled_at IS NULL;

-- ---------- Official events ----------
CREATE TABLE event (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  church_id   uuid NOT NULL REFERENCES church(id) ON DELETE CASCADE,
  name        text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  kind        text NOT NULL CHECK (kind IN ('conference', 'seminar', 'workshop', 'training')),
  venue       text NOT NULL DEFAULT '' CHECK (char_length(venue) <= 160),
  starts_on   date NOT NULL,
  ends_on     date NOT NULL,
  code        text NOT NULL UNIQUE,
  code_until  date,
  capacity    integer NOT NULL DEFAULT 200 CHECK (capacity BETWEEN 1 AND 5000),
  approval    boolean NOT NULL DEFAULT false,
  -- Attendees may offer files to the shared library, for approval.
  uploads     boolean NOT NULL DEFAULT false,
  created_by  uuid NOT NULL REFERENCES person(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_on >= starts_on)
);
CREATE INDEX event_church_idx ON event (church_id, starts_on DESC);

CREATE TABLE event_member (
  event_id   uuid NOT NULL REFERENCES event(id) ON DELETE CASCADE,
  person_id  uuid NOT NULL REFERENCES person(id) ON DELETE CASCADE,
  role       text NOT NULL CHECK (role IN ('organizer', 'facilitator', 'attendee')),
  status     text NOT NULL CHECK (status IN ('joined', 'requested', 'invited', 'declined', 'left')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (event_id, person_id)
);
CREATE INDEX event_member_person_idx ON event_member (person_id);

CREATE TABLE event_session (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id      uuid NOT NULL REFERENCES event(id) ON DELETE CASCADE,
  title         text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
  host          text NOT NULL DEFAULT '' CHECK (char_length(host) <= 120),
  starts_at     timestamptz NOT NULL,
  minutes       integer NOT NULL CHECK (minutes BETWEEN 5 AND 720),
  place         text NOT NULL CHECK (place IN ('online', 'in_person', 'both')),
  venue         text NOT NULL DEFAULT '' CHECK (char_length(venue) <= 160),
  -- Online: the waiting room, cameras, and the share of the session that counts as present.
  waiting_room  boolean NOT NULL DEFAULT false,
  video         boolean NOT NULL DEFAULT true,
  attendance    boolean NOT NULL DEFAULT true,
  min_percent   integer NOT NULL DEFAULT 50 CHECK (min_percent BETWEEN 1 AND 100),
  self_checkin  boolean NOT NULL DEFAULT true,
  checkin_until timestamptz,
  facilitator_id uuid REFERENCES person(id) ON DELETE SET NULL,
  -- The host ended the online meeting.
  ended_at      timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX event_session_event_idx ON event_session (event_id, starts_at);

CREATE TABLE event_attendance (
  session_id  uuid NOT NULL REFERENCES event_session(id) ON DELETE CASCADE,
  person_id   uuid NOT NULL REFERENCES person(id) ON DELETE CASCADE,
  -- Null until it is marked, or until enough time online.
  present     boolean,
  method      text CHECK (method IN ('code', 'online', 'organizer')),
  seconds     integer NOT NULL DEFAULT 0,
  -- The online meeting: waiting to be let in, let in, and last heard from.
  room        text CHECK (room IN ('waiting', 'in', 'removed')),
  seen_at     timestamptz,
  reason      text CHECK (char_length(reason) <= 300),
  marked_by   uuid REFERENCES person(id) ON DELETE SET NULL,
  -- "Something wrong?" from the attendee.
  mistake     text CHECK (char_length(mistake) <= 500),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (session_id, person_id)
);

CREATE TABLE event_material (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id    uuid NOT NULL REFERENCES event(id) ON DELETE CASCADE,
  -- Null: for the whole event.
  session_id  uuid REFERENCES event_session(id) ON DELETE SET NULL,
  title       text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
  presenter   text NOT NULL DEFAULT '' CHECK (char_length(presenter) <= 120),
  file_id     uuid REFERENCES journal_file(id) ON DELETE SET NULL,
  -- A file already in Resources: linked, not copied.
  library_id  uuid REFERENCES library_file(id) ON DELETE SET NULL,
  url         text CHECK (char_length(url) <= 1000),
  status      text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'offered')),
  -- Null once published: open now.
  opens_at    timestamptz,
  download    boolean NOT NULL DEFAULT false,
  version     integer NOT NULL DEFAULT 1,
  added_by    uuid NOT NULL REFERENCES person(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX event_material_event_idx ON event_material (event_id, created_at DESC);

CREATE TABLE event_material_version (
  material_id uuid NOT NULL REFERENCES event_material(id) ON DELETE CASCADE,
  version     integer NOT NULL,
  file_id     uuid REFERENCES journal_file(id) ON DELETE SET NULL,
  library_id  uuid REFERENCES library_file(id) ON DELETE SET NULL,
  url         text,
  note        text NOT NULL DEFAULT '' CHECK (char_length(note) <= 300),
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (material_id, version)
);

-- ---------- Materials in a person's own entries, and notes on any material ----------
CREATE TABLE journal_material (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entry_id   uuid NOT NULL REFERENCES journal_entry(id) ON DELETE CASCADE,
  -- A session inside a conference or seminar entry (details.sessions[].id).
  session_id uuid,
  kind       text NOT NULL CHECK (kind IN ('file', 'audio', 'video', 'link')),
  title      text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
  speaker    text NOT NULL DEFAULT '' CHECK (char_length(speaker) <= 120),
  file_id    uuid REFERENCES journal_file(id) ON DELETE CASCADE,
  library_id uuid REFERENCES library_file(id) ON DELETE CASCADE,
  url        text CHECK (char_length(url) <= 1000),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (num_nonnulls(file_id, library_id, url) = 1)
);
CREATE INDEX journal_material_entry_idx ON journal_material (entry_id, created_at);

CREATE TABLE material_note (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  person_id         uuid NOT NULL REFERENCES person(id) ON DELETE CASCADE,
  material_id       uuid REFERENCES journal_material(id) ON DELETE CASCADE,
  event_material_id uuid REFERENCES event_material(id) ON DELETE CASCADE,
  -- Which version of an event material it was written on.
  version           integer,
  page              integer CHECK (page BETWEEN 1 AND 5000),
  seconds           integer CHECK (seconds BETWEEN 0 AND 86400),
  quote             text CHECK (char_length(quote) <= 1000),
  body              text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 4000),
  created_at        timestamptz NOT NULL DEFAULT now(),
  CHECK (num_nonnulls(material_id, event_material_id) = 1)
);
CREATE INDEX material_note_material_idx ON material_note (material_id) WHERE material_id IS NOT NULL;
CREATE INDEX material_note_event_idx ON material_note (event_material_id, person_id) WHERE event_material_id IS NOT NULL;

-- ---------- Monthly look-backs ----------
CREATE TABLE journal_lookback (
  person_id  uuid NOT NULL REFERENCES person(id) ON DELETE CASCADE,
  month      text NOT NULL CHECK (month ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  -- [{ type, id, title }], at most five.
  highlights jsonb NOT NULL DEFAULT '[]'::jsonb,
  well       text NOT NULL DEFAULT '' CHECK (char_length(well) <= 4000),
  learned    text NOT NULL DEFAULT '' CHECK (char_length(learned) <= 4000),
  next       text NOT NULL DEFAULT '' CHECK (char_length(next) <= 4000),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (person_id, month)
);
