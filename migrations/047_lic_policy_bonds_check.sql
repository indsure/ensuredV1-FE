-- After 047: expect 1 row with rls = true and our_indexes = 3 (primary key + 2).
SELECT c.relname AS table_name, c.relrowsecurity AS rls,
       (SELECT count(*) FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'lic_policy_bonds' AND indexname LIKE 'lic_policy_bonds_%') AS our_indexes
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE n.nspname = 'public' AND c.relname = 'lic_policy_bonds';
