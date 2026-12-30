-- 056 check. Changes nothing. Run AFTER 056: all four rows must say ok = true.
SELECT 1 AS n, 'advisor_report_shares has its 10 columns' AS step,
       (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'advisor_report_shares') = 10 AS ok
UNION ALL
SELECT 2, 'advisor_report_shares is server-only',
       COALESCE((SELECT c.relrowsecurity AND NOT has_table_privilege('authenticated', c.oid, 'SELECT')
                        AND NOT has_table_privilege('anon', c.oid, 'SELECT')
                   FROM pg_class c JOIN pg_namespace ns ON ns.oid = c.relnamespace
                  WHERE ns.nspname = 'public' AND c.relname = 'advisor_report_shares'), false)
UNION ALL
SELECT 3, 'closing a request ends the share',
       EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'agent_connect_requests_end_share' AND NOT tgisinternal AND tgenabled = 'O')
UNION ALL
SELECT 4, 'requests cannot be edited from the browser',
       NOT has_table_privilege('authenticated', 'public.agent_connect_requests', 'UPDATE')
       AND NOT has_table_privilege('anon', 'public.agent_connect_requests', 'UPDATE')
ORDER BY 1;
