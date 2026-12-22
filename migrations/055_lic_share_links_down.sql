-- Undo 055. Every link sent to a client stops working. Policies are not touched.
BEGIN;
DROP TABLE IF EXISTS public.lic_share_links;
COMMIT;
