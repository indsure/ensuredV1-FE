-- 057 check. Changes nothing. Run AFTER 057: every row must say ok = true.
SELECT 1 AS n, 'the 5 columns are there' AS step,
       (SELECT count(*) FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = 'agent_connect_requests'
           AND column_name IN ('advisor_alerted_for', 'advisor_alerted_at', 'advisor_alert_claimed_at',
                               'advisor_wa_alerted_for', 'advisor_wa_alerted_at')) = 5 AS ok
UNION ALL
SELECT 2, 'the database sets the assign time',
       EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'agent_connect_requests_assigned_at'
                  AND tgrelid = 'public.agent_connect_requests'::regclass)
UNION ALL
SELECT 3, 'browsers cannot write requests',
       NOT has_table_privilege('authenticated', 'public.agent_connect_requests', 'INSERT, UPDATE, DELETE')
       AND NOT has_table_privilege('anon', 'public.agent_connect_requests', 'INSERT, UPDATE, DELETE')
ORDER BY 1;
