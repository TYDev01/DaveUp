-- Billing follow-ups from the V3 prototype (Release 32 to 40).
--
-- 1. A coupon can be limited to some plans. An empty list means every paid plan.
-- 2. An organization can save a code in Plan and billing. It is used at the
--    next payment (checkout or renewal) and then cleared.
-- 3. A staff grant is Billed (paid outside DaveUp's checkout, under an
--    agreement) or Complimentary (free from DaveUp, left out of revenue).
--    Grants made before this were pilots, so they are Complimentary.
-- 4. Sales leads: "Talk to us" requests for Campus, Network or a large Pro
--    plan. A second request from the same organization adds a note to its open
--    lead instead of making another one.
--
-- All owner connection only, like the rest of billing.

ALTER TABLE coupon ADD COLUMN plans text[] NOT NULL DEFAULT '{}'
  CHECK (plans <@ ARRAY['pro','campus','network']::text[]);

ALTER TABLE church_billing ADD COLUMN saved_coupon_code text
  CHECK (saved_coupon_code IS NULL OR saved_coupon_code ~ '^[A-Z0-9-]{3,32}$');

ALTER TABLE church_billing ADD COLUMN granted_billed boolean NOT NULL DEFAULT false;

CREATE TABLE sales_lead (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  church_id   uuid NOT NULL REFERENCES church(id) ON DELETE CASCADE,
  plan        text NOT NULL CHECK (plan IN ('pro','campus','network')),
  status      text NOT NULL DEFAULT 'new' CHECK (status IN ('new','contacted','won','lost')),
  source      text NOT NULL DEFAULT 'in_app' CHECK (source IN ('in_app','staff')),
  created_by  uuid REFERENCES person(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
-- At most one open lead per organization.
CREATE UNIQUE INDEX sales_lead_open_idx ON sales_lead (church_id) WHERE status IN ('new','contacted');
CREATE INDEX sales_lead_list_idx ON sales_lead (status, updated_at DESC);

CREATE TABLE sales_lead_note (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id     uuid NOT NULL REFERENCES sales_lead(id) ON DELETE CASCADE,
  -- request: what the organization sent from the app. note: written by staff.
  kind        text NOT NULL CHECK (kind IN ('request','note')),
  plan        text CHECK (plan IN ('pro','campus','network')),
  body        text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 2000),
  phone       text CHECK (phone IS NULL OR char_length(phone) <= 40),
  author_id   uuid REFERENCES person(id),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sales_lead_note_lead_idx ON sales_lead_note (lead_id, created_at);
