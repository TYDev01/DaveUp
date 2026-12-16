-- Resources (redesign): the daily verse, the Academy (enrolment, lesson types,
-- quizzes, assignments, classes with check-in, certificates, instructors) and
-- message guides. Like 0010, content is DaveUp's (church_id NULL) or one
-- organization's, and is read through the owner connection with explicit checks.

-- ---------- The daily verse ----------
ALTER TABLE person
  ADD COLUMN verse_named  boolean NOT NULL DEFAULT true,
  ADD COLUMN verse_name   text CHECK (char_length(verse_name) BETWEEN 1 AND 40),
  ADD COLUMN verse_topics text[] NOT NULL DEFAULT '{}';
-- An organization can show verses in their original wording only.
ALTER TABLE church ADD COLUMN personal_verse boolean NOT NULL DEFAULT true;

-- ---------- Courses ----------
CREATE TABLE church_instructor (
  church_id   uuid NOT NULL REFERENCES church(id) ON DELETE CASCADE,
  person_id   uuid NOT NULL REFERENCES person(id) ON DELETE CASCADE,
  added_by    uuid NOT NULL REFERENCES person(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (church_id, person_id)
);

CREATE TABLE certificate_design (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  church_id   uuid REFERENCES church(id) ON DELETE CASCADE,
  name        text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
  is_default  boolean NOT NULL DEFAULT false,
  -- layout, accent, heading, line, showDate, showSteps, signers
  config      jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX certificate_design_default ON certificate_design (church_id) NULLS NOT DISTINCT WHERE is_default;

ALTER TABLE course
  ADD COLUMN format       text NOT NULL DEFAULT 'online' CHECK (format IN ('online', 'in_person', 'both')),
  ADD COLUMN outcomes     text NOT NULL DEFAULT '' CHECK (char_length(outcomes) <= 1000),
  -- Approval for instructors' courses: none, pending or returned (with a note).
  ADD COLUMN review       text NOT NULL DEFAULT 'none' CHECK (review IN ('none', 'pending', 'returned')),
  ADD COLUMN review_note  text CHECK (char_length(review_note) <= 1000),
  ADD COLUMN enrol_closed boolean NOT NULL DEFAULT false,
  ADD COLUMN archived_at  timestamptz,
  ADD COLUMN requires_id  uuid REFERENCES course(id) ON DELETE SET NULL,
  -- What finishing takes (see CourseRulesSchema).
  ADD COLUMN rules        jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN certificate  boolean NOT NULL DEFAULT false,
  ADD COLUMN design_id    uuid REFERENCES certificate_design(id) ON DELETE SET NULL;

ALTER TABLE lesson
  ADD COLUMN kind       text NOT NULL DEFAULT 'reading' CHECK (kind IN ('video', 'reading', 'quiz', 'assignment', 'live')),
  ADD COLUMN module     text NOT NULL DEFAULT '' CHECK (char_length(module) <= 120),
  ADD COLUMN minutes    integer CHECK (minutes BETWEEN 1 AND 600),
  ADD COLUMN transcript text NOT NULL DEFAULT '' CHECK (char_length(transcript) <= 50000),
  -- Quiz questions, assignment due date, live session time and link.
  ADD COLUMN content    jsonb NOT NULL DEFAULT '{}'::jsonb;
UPDATE lesson SET kind = 'video' WHERE video_url IS NOT NULL;

CREATE TABLE course_intake (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  course_id   uuid NOT NULL REFERENCES course(id) ON DELETE CASCADE,
  name        text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  venue       text NOT NULL CHECK (char_length(venue) BETWEEN 1 AND 160),
  places      integer NOT NULL CHECK (places BETWEEN 1 AND 2000),
  enrol_by    date,
  self_checkin boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX course_intake_course_idx ON course_intake (course_id);

CREATE TABLE course_enrolment (
  course_id    uuid NOT NULL REFERENCES course(id) ON DELETE CASCADE,
  person_id    uuid NOT NULL REFERENCES person(id) ON DELETE CASCADE,
  intake_id    uuid REFERENCES course_intake(id) ON DELETE SET NULL,
  status       text NOT NULL CHECK (status IN ('requested', 'enrolled', 'waiting', 'declined', 'left', 'completed')),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  PRIMARY KEY (course_id, person_id)
);
CREATE INDEX course_enrolment_person_idx ON course_enrolment (person_id);
-- People already part-way through a course stay in it.
INSERT INTO course_enrolment (course_id, person_id, status)
  SELECT DISTINCT l.course_id, p.person_id, 'enrolled' FROM lesson_progress p JOIN lesson l ON l.id = p.lesson_id;

-- A meeting people attend: one in-person class of an intake, or a live lesson.
CREATE TABLE class_session (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  course_id     uuid NOT NULL REFERENCES course(id) ON DELETE CASCADE,
  intake_id     uuid REFERENCES course_intake(id) ON DELETE CASCADE,
  lesson_id     uuid UNIQUE REFERENCES lesson(id) ON DELETE CASCADE,
  title         text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 160),
  starts_at     timestamptz NOT NULL,
  checkin_until timestamptz,
  CHECK ((intake_id IS NULL) <> (lesson_id IS NULL))
);
CREATE INDEX class_session_course_idx ON class_session (course_id, starts_at);

CREATE TABLE class_attendance (
  session_id  uuid NOT NULL REFERENCES class_session(id) ON DELETE CASCADE,
  person_id   uuid NOT NULL REFERENCES person(id) ON DELETE CASCADE,
  present     boolean NOT NULL,
  method      text NOT NULL CHECK (method IN ('code', 'instructor')),
  marked_by   uuid REFERENCES person(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (session_id, person_id)
);

CREATE TABLE quiz_attempt (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lesson_id   uuid NOT NULL REFERENCES lesson(id) ON DELETE CASCADE,
  person_id   uuid NOT NULL REFERENCES person(id) ON DELETE CASCADE,
  correct     integer NOT NULL,
  total       integer NOT NULL,
  passed      boolean NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX quiz_attempt_idx ON quiz_attempt (lesson_id, person_id);

-- Read only by the learner and the people who teach the course.
CREATE TABLE lesson_submission (
  lesson_id    uuid NOT NULL REFERENCES lesson(id) ON DELETE CASCADE,
  person_id    uuid NOT NULL REFERENCES person(id) ON DELETE CASCADE,
  body         text NOT NULL CHECK (char_length(body) <= 20000),
  status       text NOT NULL CHECK (status IN ('draft', 'submitted', 'changes', 'accepted')),
  comment      text CHECK (char_length(comment) <= 2000),
  submitted_at timestamptz,
  updated_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (lesson_id, person_id)
);

-- What was true when it was issued: later edits to names or courses do not
-- change a certificate. Anyone with the code can check it.
CREATE TABLE certificate (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code           text NOT NULL UNIQUE,
  church_id      uuid REFERENCES church(id) ON DELETE CASCADE,
  course_id      uuid REFERENCES course(id) ON DELETE SET NULL,
  person_id      uuid NOT NULL REFERENCES person(id) ON DELETE CASCADE,
  person_name    text NOT NULL,
  course_title   text NOT NULL,
  issuer         text NOT NULL,
  design         jsonb NOT NULL DEFAULT '{}'::jsonb,
  steps          integer NOT NULL DEFAULT 0,
  completed_on   date NOT NULL,
  issued_by      uuid REFERENCES person(id),
  created_at     timestamptz NOT NULL DEFAULT now(),
  revoked_at     timestamptz,
  revoked_by     uuid REFERENCES person(id),
  revoke_reason  text CHECK (char_length(revoke_reason) <= 500)
);
CREATE INDEX certificate_person_idx ON certificate (person_id);
CREATE INDEX certificate_church_idx ON certificate (church_id, created_at DESC);
CREATE UNIQUE INDEX certificate_one_valid ON certificate (course_id, person_id) WHERE revoked_at IS NULL;

-- ---------- Message guides ----------
CREATE TABLE message_guide (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  church_id    uuid NOT NULL REFERENCES church(id) ON DELETE CASCADE,
  title        text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 160),
  scripture    text NOT NULL CHECK (char_length(scripture) BETWEEN 1 AND 160),
  preached_on  date NOT NULL,
  summary      text NOT NULL CHECK (char_length(summary) BETWEEN 1 AND 2000),
  reflect      text[] NOT NULL CHECK (cardinality(reflect) BETWEEN 1 AND 2),
  practice     text NOT NULL CHECK (char_length(practice) BETWEEN 1 AND 1000),
  status       text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'returned', 'published')),
  note         text CHECK (char_length(note) <= 1000),
  created_by   uuid NOT NULL REFERENCES person(id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX message_guide_church_idx ON message_guide (church_id, preached_on DESC);
