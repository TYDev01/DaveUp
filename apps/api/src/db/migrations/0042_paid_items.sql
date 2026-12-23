-- Paid Library items and courses. Buyers pay the organization's own account,
-- like a fee to join (0041), so access_payment now holds every kind of
-- payment from a member.

ALTER TABLE resource
  ADD COLUMN price_kobo    integer CHECK (price_kobo > 0),
  -- How long one payment lasts. Null: no end date.
  ADD COLUMN access_months integer CHECK (access_months BETWEEN 1 AND 60),
  ADD COLUMN refund_terms  text CHECK (char_length(refund_terms) <= 600),
  -- Taken off sale: hidden from everyone but its buyers.
  ADD COLUMN off_sale      boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT resource_price_check CHECK (price_kobo IS NULL OR (church_id IS NOT NULL AND refund_terms IS NOT NULL));

ALTER TABLE course
  ADD COLUMN price_kobo    integer CHECK (price_kobo > 0),
  ADD COLUMN access_months integer CHECK (access_months BETWEEN 1 AND 60),
  ADD COLUMN refund_terms  text CHECK (char_length(refund_terms) <= 600),
  ADD CONSTRAINT course_price_check CHECK (price_kobo IS NULL OR (church_id IS NOT NULL AND refund_terms IS NOT NULL));

-- Open to people who have not bought the course.
ALTER TABLE lesson ADD COLUMN free_preview boolean NOT NULL DEFAULT false;

ALTER TABLE access_payment
  ADD COLUMN kind          text NOT NULL DEFAULT 'join' CHECK (kind IN ('join', 'course', 'resource')),
  ADD COLUMN course_id     uuid REFERENCES course(id) ON DELETE SET NULL,
  ADD COLUMN resource_id   uuid REFERENCES resource(id) ON DELETE SET NULL,
  -- The class chosen when buying.
  ADD COLUMN intake_id     uuid REFERENCES course_intake(id) ON DELETE SET NULL,
  -- What was bought, as it was then: later edits do not change a receipt.
  ADD COLUMN item_title    text,
  ADD COLUMN access_months integer,
  -- When this purchase ends. Null: it does not.
  ADD COLUMN access_until  timestamptz;
CREATE INDEX access_payment_course_idx ON access_payment (course_id, person_id) WHERE course_id IS NOT NULL;
CREATE INDEX access_payment_resource_idx ON access_payment (resource_id, person_id) WHERE resource_id IS NOT NULL;

-- The purchase behind a place in a course. Null: enrolled while it was free,
-- and stays in without paying.
ALTER TABLE course_enrolment ADD COLUMN payment_id uuid REFERENCES access_payment(id) ON DELETE SET NULL;
