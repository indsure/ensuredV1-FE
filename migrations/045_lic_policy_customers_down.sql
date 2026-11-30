-- Undo 045. Forgets which customer each LIC policy was linked to (the sheets stay).
BEGIN;
DROP TABLE IF EXISTS public.lic_policy_customers;
COMMIT;
