-- Check 048 ran: expect three rows.
SELECT column_name, data_type, column_default
  FROM information_schema.columns
 WHERE table_schema = 'public' AND table_name = 'individual_profiles'
   AND column_name IN ('advisor_prompt', 'advisor_prompt_at', 'advisor_prompt_count')
 ORDER BY column_name;
