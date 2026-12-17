-- Undo 047. Deletes every LIC policy detail read from photos or typed by agents (the sheets stay).
BEGIN;
DROP TABLE IF EXISTS public.lic_policy_bonds;
COMMIT;
