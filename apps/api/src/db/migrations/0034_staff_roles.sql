-- DaveUp staff roles (V3 prototype, Release 7 and Release 39; developer notes
-- section 11). Staff used to be one flag (person.is_super_admin) that opened
-- everything. Now each staff member has one role, and a role is a set of
-- permissions:
--
--   tickets  support inbox          mod      reports about people and content
--   acct     organizations, people  ideas    community ideas
--   plans    plans, seats, leads    learn    DaveUp training and library
--   billing  coupons, payments      draft    write announcements
--   safety   suspend, reinstate     approve  approve announcements
--   verify   verify organizations   ads      sponsored items
--   stats    figures and reports    music    playlists
--   roles    staff and roles        tech     technical tools
--
-- Built-in roles (key set) cannot be changed; staff with `roles` can add
-- custom ones. No permission opens journals, prayer requests, assessment
-- answers or chats. SUPER_ADMIN_EMAILS still makes someone a Super Admin.
-- Owner connection only.

CREATE TABLE staff_role (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key          text UNIQUE,
  name         text NOT NULL UNIQUE CHECK (char_length(name) BETWEEN 2 AND 60),
  description  text CHECK (description IS NULL OR char_length(description) <= 200),
  permissions  text[] NOT NULL CHECK (
    cardinality(permissions) > 0 AND
    permissions <@ ARRAY['tickets','acct','plans','billing','safety','verify','mod','ideas','learn','draft','approve','ads','music','tech','stats','roles']::text[]
  ),
  created_by   uuid REFERENCES person(id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

INSERT INTO staff_role (key, name, description, permissions) VALUES
  ('super_admin', 'Super Admin', 'Everything, including staff roles.',
     ARRAY['tickets','acct','plans','billing','safety','verify','mod','ideas','learn','draft','approve','ads','music','tech','stats','roles']),
  ('support_agent', 'Support Agent', 'Answers support messages and looks up accounts.', ARRAY['tickets','acct','stats']),
  ('support_lead', 'Support Lead', 'Support, plus plans and approving announcements.', ARRAY['tickets','acct','plans','approve','stats']),
  ('billing_finance', 'Billing and Finance', 'Plans, seats, coupons, payments and sales leads.', ARRAY['acct','plans','billing','stats']),
  ('safety', 'Safety', 'Verifies, suspends and reinstates organizations, and handles reports.', ARRAY['acct','safety','verify','mod','stats']),
  ('community_manager', 'Community Manager', 'Moderation, ideas, training and announcements.', ARRAY['mod','ideas','learn','draft']),
  ('moderator', 'Moderator', 'Reports about people and content.', ARRAY['mod']),
  ('technical', 'Technical', 'Technical tools and figures.', ARRAY['tech','draft','stats']),
  ('content', 'Content', 'DaveUp training, library and music.', ARRAY['learn','music','draft']),
  ('partnerships', 'Partnerships', 'Sponsored items (a second person approves).', ARRAY['ads','draft']),
  ('analyst', 'Analyst', 'Figures and reports only.', ARRAY['stats']);

ALTER TABLE person ADD COLUMN staff_role_id uuid REFERENCES staff_role(id);
CREATE INDEX person_staff_role_idx ON person (staff_role_id) WHERE staff_role_id IS NOT NULL;

-- Everyone who had staff access keeps all of it.
UPDATE person SET staff_role_id = (SELECT id FROM staff_role WHERE key = 'super_admin') WHERE is_super_admin;
ALTER TABLE person DROP COLUMN is_super_admin;
