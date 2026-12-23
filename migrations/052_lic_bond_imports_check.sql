-- 052 check. Changes nothing. Run BEFORE 052: row 1 must be 0 (else 052 stops by design).
-- Run AFTER 052: every row must say ok = true.
SELECT 1 AS n, 'saved LIC details with no name (must be 0 before 052)' AS step,
       (SELECT count(*) FROM public.lic_policy_bonds WHERE status = 'saved' AND (holder_name IS NULL OR btrim(holder_name) = ''))::text AS value,
       (SELECT count(*) FROM public.lic_policy_bonds WHERE status = 'saved' AND (holder_name IS NULL OR btrim(holder_name) = '')) = 0 AS ok
UNION ALL
SELECT 2, 'lic_bond_imports exists and is server-only', NULL,
       COALESCE((SELECT c.relrowsecurity
                        AND NOT has_table_privilege('anon', c.oid, 'SELECT')
                        AND NOT has_table_privilege('authenticated', c.oid, 'SELECT')
                        AND NOT has_table_privilege('authenticated', c.oid, 'INSERT')
                   FROM pg_class c JOIN pg_namespace ns ON ns.oid = c.relnamespace
                  WHERE ns.nspname = 'public' AND c.relname = 'lic_bond_imports'), false)
UNION ALL
SELECT 3, 'lic_policy_bonds.import_id exists', NULL,
       EXISTS (SELECT 1 FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name = 'lic_policy_bonds' AND column_name = 'import_id')
UNION ALL
SELECT 4, 'source allows excel', NULL,
       EXISTS (SELECT 1 FROM pg_constraint
                WHERE conrelid = 'public.lic_policy_bonds'::regclass AND conname = 'lic_policy_bonds_source_check'
                  AND pg_get_constraintdef(oid) ILIKE '%excel%')
UNION ALL
SELECT 5, 'saved rows need a name', NULL,
       EXISTS (SELECT 1 FROM pg_constraint
                WHERE conrelid = 'public.lic_policy_bonds'::regclass AND conname = 'lic_policy_bonds_saved_name_check')
UNION ALL
SELECT 6, 'lic_policy_bonds still server-only (047)', NULL,
       COALESCE((SELECT c.relrowsecurity AND NOT has_table_privilege('authenticated', c.oid, 'SELECT')
                   FROM pg_class c JOIN pg_namespace ns ON ns.oid = c.relnamespace
                  WHERE ns.nspname = 'public' AND c.relname = 'lic_policy_bonds'), false)
ORDER BY 1;
