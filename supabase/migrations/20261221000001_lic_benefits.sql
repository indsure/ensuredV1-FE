-- Copied from migrations/054_lic_benefits.sql (feat/lic-pension-2026-12-21).
-- BEGIN/COMMIT removed: the Supabase CLI runs each migration file in its own transaction.
-- 054: what an LIC policy pays (docs/plans/2026-12-21-lic-pension-illustrator.md, sections 4 and 14).
-- Pension, yearly income, money back, lump sum or cover only: how much, how often, from when, and
-- what is paid on death. Typed by the agent. Builds on 047 and 052 (lic_policy_bonds).
--
-- Adds empty columns only. No row is changed and nothing is required, so the server running before
-- this keeps working. Each CHECK looks at its own column: drafts are saved one box at a time, so a
-- rule across two columns would refuse a half-typed entry.
-- 053 belongs to the Earnings redesign and does not have to be run first.

ALTER TABLE public.lic_policy_bonds
  ADD COLUMN IF NOT EXISTS benefit_kind text CHECK (benefit_kind IN ('pension', 'income', 'money_back', 'lump_sum', 'cover_only')),
  ADD COLUMN IF NOT EXISTS annuity_option text CHECK (char_length(annuity_option) <= 60),
  ADD COLUMN IF NOT EXISTS deferment_years int CHECK (deferment_years BETWEEN 0 AND 40),
  ADD COLUMN IF NOT EXISTS payout_amount numeric(14, 2) CHECK (payout_amount >= 0),
  ADD COLUMN IF NOT EXISTS payout_every_months int CHECK (payout_every_months IN (1, 3, 6, 12, 24, 36, 48, 60)),
  ADD COLUMN IF NOT EXISTS payout_start date,
  ADD COLUMN IF NOT EXISTS payout_until text CHECK (payout_until IN ('life', 'date')),
  ADD COLUMN IF NOT EXISTS payout_end date,
  ADD COLUMN IF NOT EXISTS guaranteed_years int CHECK (guaranteed_years BETWEEN 0 AND 40),
  -- Simple, not compound: LIC's rising pension adds the same amount every year.
  ADD COLUMN IF NOT EXISTS yearly_increase_pct numeric(4, 2) CHECK (yearly_increase_pct BETWEEN 0 AND 20),
  ADD COLUMN IF NOT EXISTS second_name text CHECK (char_length(second_name) <= 120),
  ADD COLUMN IF NOT EXISTS second_share int CHECK (second_share IN (50, 100)),
  ADD COLUMN IF NOT EXISTS death_kind text CHECK (death_kind IN ('none', 'exact', 'at_least')),
  ADD COLUMN IF NOT EXISTS death_amount numeric(14, 2) CHECK (death_amount >= 0),
  ADD COLUMN IF NOT EXISTS maturity_kind text CHECK (maturity_kind IN ('exact', 'at_least')),
  ADD COLUMN IF NOT EXISTS maturity_amount numeric(14, 2) CHECK (maturity_amount >= 0),
  ADD COLUMN IF NOT EXISTS accrued_kind text CHECK (accrued_kind IN ('additions', 'bonus', 'income_left')),
  ADD COLUMN IF NOT EXISTS accrued_amount numeric(14, 2) CHECK (accrued_amount >= 0),
  ADD COLUMN IF NOT EXISTS accrued_as_of date,
  -- NULL = running.
  ADD COLUMN IF NOT EXISTS policy_state text CHECK (policy_state IN ('paid_up', 'surrendered', 'claimed')),
  ADD COLUMN IF NOT EXISTS state_date date;

