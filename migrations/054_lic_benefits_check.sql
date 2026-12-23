-- 054 check. Changes nothing. Run AFTER 054: every row must say ok = true.
-- Run BEFORE 054: row 1 says 0 of 21 (ok = false) and rows 2 and 3 say ok = true.
SELECT 1 AS n, 'new columns on lic_policy_bonds (21 expected)' AS step,
       (SELECT count(*) FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = 'lic_policy_bonds' AND is_nullable = 'YES'
           AND column_name IN ('benefit_kind', 'annuity_option', 'deferment_years', 'payout_amount', 'payout_every_months',
             'payout_start', 'payout_until', 'payout_end', 'guaranteed_years', 'yearly_increase_pct', 'second_name',
             'second_share', 'death_kind', 'death_amount', 'maturity_kind', 'maturity_amount', 'accrued_kind',
             'accrued_amount', 'accrued_as_of', 'policy_state', 'state_date'))::text AS value,
       (SELECT count(*) FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = 'lic_policy_bonds' AND is_nullable = 'YES'
           AND column_name IN ('benefit_kind', 'annuity_option', 'deferment_years', 'payout_amount', 'payout_every_months',
             'payout_start', 'payout_until', 'payout_end', 'guaranteed_years', 'yearly_increase_pct', 'second_name',
             'second_share', 'death_kind', 'death_amount', 'maturity_kind', 'maturity_amount', 'accrued_kind',
             'accrued_amount', 'accrued_as_of', 'policy_state', 'state_date')) = 21 AS ok
UNION ALL
SELECT 2, 'saved LIC policies (the same number before and after)',
       (SELECT count(*) FROM public.lic_policy_bonds WHERE status = 'saved')::text, true
UNION ALL
SELECT 3, 'lic_policy_bonds still server-only', NULL,
       COALESCE((SELECT c.relrowsecurity AND NOT has_table_privilege('authenticated', c.oid, 'SELECT')
                        AND NOT has_table_privilege('anon', c.oid, 'SELECT')
                   FROM pg_class c JOIN pg_namespace ns ON ns.oid = c.relnamespace
                  WHERE ns.nspname = 'public' AND c.relname = 'lic_policy_bonds'), false)
ORDER BY 1;
