-- After 044: expect families + family_dismissals with rls = true, and 4 new columns.
SELECT c.relname AS table_name, c.relrowsecurity AS rls
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE n.nspname = 'public' AND c.relname IN ('families', 'family_dismissals')
 ORDER BY c.relname;

SELECT table_name, column_name, data_type
  FROM information_schema.columns
 WHERE table_schema = 'public'
   AND ((table_name = 'clients' AND column_name IN ('holder_details', 'customer_locked'))
     OR (table_name = 'customers' AND column_name IN ('family_id', 'relation')))
 ORDER BY table_name, column_name;
