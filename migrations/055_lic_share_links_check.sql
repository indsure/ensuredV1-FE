-- 055 check. Changes nothing. Run AFTER 055: both rows must say ok = true.
SELECT 1 AS n, 'lic_share_links has its 8 columns' AS step,
       (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'lic_share_links') = 8 AS ok
UNION ALL
SELECT 2, 'lic_share_links is server-only',
       COALESCE((SELECT c.relrowsecurity AND NOT has_table_privilege('authenticated', c.oid, 'SELECT')
                        AND NOT has_table_privilege('anon', c.oid, 'SELECT')
                   FROM pg_class c JOIN pg_namespace ns ON ns.oid = c.relnamespace
                  WHERE ns.nspname = 'public' AND c.relname = 'lic_share_links'), false)
ORDER BY 1;
