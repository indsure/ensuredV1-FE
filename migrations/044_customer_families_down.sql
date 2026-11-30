-- Undo 044. Deletes every family, every "Not family" choice, and the DOB / mobile / email read
-- from policies (holder_details). Customers and policies themselves stay.
BEGIN;
DROP TABLE IF EXISTS public.family_dismissals;
DROP TRIGGER IF EXISTS customers_family_same_agent ON public.customers;
DROP FUNCTION IF EXISTS public.customers_family_same_agent();
ALTER TABLE public.customers DROP COLUMN IF EXISTS relation;
ALTER TABLE public.customers DROP COLUMN IF EXISTS family_id;
DROP TABLE IF EXISTS public.families;
ALTER TABLE public.clients DROP COLUMN IF EXISTS customer_locked;
ALTER TABLE public.clients DROP COLUMN IF EXISTS holder_details;
COMMIT;
