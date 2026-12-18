-- Plans from DaveUpN.html (Dec 2026): Standard is retired. Pro is now ₦5,000
-- per leader a month (Standard's price), from 5 leaders in groups of 5.
--
-- Organizations on Standard move to Pro at the same price, keeping their seats
-- and member packs. Organizations already on Pro renew at the new, lower price
-- (the price is read from the plan at each renewal). Old payment records keep
-- 'standard', so the constraints still allow it.

UPDATE church_billing SET plan = 'pro' WHERE plan = 'standard';
UPDATE church_billing SET next_plan = 'pro' WHERE next_plan = 'standard';
UPDATE church SET plan = 'pro' WHERE plan = 'standard';
