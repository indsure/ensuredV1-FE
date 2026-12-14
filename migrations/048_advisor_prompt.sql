-- 048: consumer "talk to an advisor" prompt. Remember the answer so we ask once.
-- Adds only; the server running before this keeps working, and the new server keeps the
-- prompt switched off until these columns exist.
-- Plan: docs/plans/2026-12-14-consumer-advisor-connect.md
--
-- advisor_prompt: 'yes' (sent a request), 'has_advisor' and 'no' (never ask again),
--   'later' (closed with X: ask once more after 14 days). NULL = never asked.
-- advisor_prompt_count: how many times they answered. A second 'later' ends the asking.
BEGIN;
ALTER TABLE public.individual_profiles ADD COLUMN IF NOT EXISTS advisor_prompt text
  CHECK (advisor_prompt IS NULL OR advisor_prompt IN ('yes', 'has_advisor', 'no', 'later'));
ALTER TABLE public.individual_profiles ADD COLUMN IF NOT EXISTS advisor_prompt_at timestamptz;
ALTER TABLE public.individual_profiles ADD COLUMN IF NOT EXISTS advisor_prompt_count smallint NOT NULL DEFAULT 0;
COMMIT;
