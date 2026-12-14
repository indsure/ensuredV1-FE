-- Undo 046. Drops only the prompt columns; the stored answers go with them.
BEGIN;
ALTER TABLE public.individual_profiles DROP COLUMN IF EXISTS advisor_prompt_count;
ALTER TABLE public.individual_profiles DROP COLUMN IF EXISTS advisor_prompt_at;
ALTER TABLE public.individual_profiles DROP COLUMN IF EXISTS advisor_prompt;
COMMIT;
