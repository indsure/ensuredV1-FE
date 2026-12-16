-- Undo 050. Forgets which broker every policy was sold through, the advisors' starred brokers,
-- the broker list and the change history. Policies themselves are untouched.
-- Turn the feature off on the server first (COMMISSION_PILOT_AGENT_IDS empty), or its routes
-- will fail until it is.
BEGIN;
DROP TRIGGER IF EXISTS clients_broker_log_ins ON public.clients;
DROP TRIGGER IF EXISTS clients_broker_log_upd ON public.clients;
DROP FUNCTION IF EXISTS public.clients_broker_log();
DROP TABLE IF EXISTS public.policy_change_log;
ALTER TABLE public.clients DROP CONSTRAINT IF EXISTS clients_sold_via_shape;
ALTER TABLE public.clients DROP CONSTRAINT IF EXISTS clients_broker_ref_len;
DROP INDEX IF EXISTS public.clients_broker_id_idx;
ALTER TABLE public.clients DROP COLUMN IF EXISTS broker_ref;
ALTER TABLE public.clients DROP COLUMN IF EXISTS broker_other_name;
ALTER TABLE public.clients DROP COLUMN IF EXISTS broker_id;
ALTER TABLE public.clients DROP COLUMN IF EXISTS sold_via;
DROP TABLE IF EXISTS public.agent_broker_pins;
DROP TABLE IF EXISTS public.brokers;
COMMIT;
