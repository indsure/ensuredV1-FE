-- Undo 054. Everything typed in these boxes (pension amounts, payout dates, amount on death...) is
-- lost. The policies themselves and all their older details stay.
BEGIN;
ALTER TABLE public.lic_policy_bonds
  DROP COLUMN IF EXISTS benefit_kind, DROP COLUMN IF EXISTS annuity_option, DROP COLUMN IF EXISTS deferment_years,
  DROP COLUMN IF EXISTS payout_amount, DROP COLUMN IF EXISTS payout_every_months, DROP COLUMN IF EXISTS payout_start,
  DROP COLUMN IF EXISTS payout_until, DROP COLUMN IF EXISTS payout_end, DROP COLUMN IF EXISTS guaranteed_years,
  DROP COLUMN IF EXISTS yearly_increase_pct, DROP COLUMN IF EXISTS second_name, DROP COLUMN IF EXISTS second_share,
  DROP COLUMN IF EXISTS death_kind, DROP COLUMN IF EXISTS death_amount, DROP COLUMN IF EXISTS maturity_kind,
  DROP COLUMN IF EXISTS maturity_amount, DROP COLUMN IF EXISTS accrued_kind, DROP COLUMN IF EXISTS accrued_amount,
  DROP COLUMN IF EXISTS accrued_as_of, DROP COLUMN IF EXISTS policy_state, DROP COLUMN IF EXISTS state_date;
COMMIT;
