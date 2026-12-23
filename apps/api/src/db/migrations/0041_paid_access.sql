-- Paid access to join: an organization charges new members once, straight to
-- its own bank account (a Paystack subaccount). Payments arrive by webhook
-- without a church context, so like billing these tables are only touched
-- through the owner connection and the app role gets no access to them.

CREATE TABLE payout_account (
  church_id       uuid PRIMARY KEY REFERENCES church(id),
  bank_code       text NOT NULL,
  bank_name       text NOT NULL,
  account_name    text NOT NULL,
  -- The full account number is kept by Paystack, not here.
  last4           text NOT NULL CHECK (last4 ~ '^[0-9]{4}$'),
  subaccount_code text NOT NULL,
  updated_by      uuid REFERENCES person(id),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE paid_access (
  church_id    uuid PRIMARY KEY REFERENCES church(id),
  enabled      boolean NOT NULL DEFAULT false,
  amount_kobo  integer NOT NULL CHECK (amount_kobo > 0),
  refund_terms text NOT NULL,
  updated_by   uuid REFERENCES person(id),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

-- The fee someone was shown when they asked to join. Null: nothing to pay
-- (no fee then, paid before, or an administrator waived it).
ALTER TABLE membership ADD COLUMN access_fee_kobo integer CHECK (access_fee_kobo > 0);

CREATE TABLE access_payment (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  church_id         uuid NOT NULL REFERENCES church(id),
  person_id         uuid NOT NULL REFERENCES person(id),
  reference         text NOT NULL UNIQUE,
  amount_kobo       integer NOT NULL CHECK (amount_kobo > 0),
  platform_fee_kobo integer NOT NULL DEFAULT 0 CHECK (platform_fee_kobo >= 0 AND platform_fee_kobo < amount_kobo),
  -- The account it was paid to, which may have changed since.
  subaccount_code   text NOT NULL,
  payout_last4      text NOT NULL,
  checkout_url      text,
  status            text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','success','failed','abandoned')),
  channel           text,
  paystack_id       bigint,
  failure           text,
  paid_at           timestamptz,
  -- Refunds are made by the organization from its own account and recorded here.
  refunded_at       timestamptz,
  refunded_by       uuid REFERENCES person(id),
  refund_note       text,
  created_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX access_payment_church_idx ON access_payment (church_id, paid_at DESC) WHERE status = 'success';
CREATE INDEX access_payment_person_idx ON access_payment (person_id, church_id);
CREATE INDEX access_payment_pending_idx ON access_payment (created_at) WHERE status = 'pending';
