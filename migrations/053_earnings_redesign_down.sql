-- Undo 053. Put the server back first ONLY to a build made after 053: an older brokerStore.ts lists
-- every broker without looking at whose it is.
-- Order matters: private broker names are taken off policies and deleted BEFORE agent_id goes,
-- because without agent_id a private name looks like a shared one to every advisor.
-- Loses: contact persons, usual shares, typed-% dates. A policy with a private broker keeps the
-- name as a typed "Other" name (cut to 120 letters).
BEGIN;
DROP TRIGGER IF EXISTS clients_broker_owner_ins ON public.clients;
DROP TRIGGER IF EXISTS clients_broker_owner_upd ON public.clients;
DROP FUNCTION IF EXISTS public.clients_broker_owner();

SELECT set_config('indsure.actor_kind', 'system', true);
UPDATE public.clients c
   SET sold_via = 'other', broker_id = NULL, broker_other_name = left(btrim(b.name), 120)
  FROM public.brokers b
 WHERE b.id = c.broker_id AND b.agent_id IS NOT NULL;
SELECT set_config('indsure.actor_kind', '', true);
DELETE FROM public.commission_rates r USING public.brokers b WHERE b.id = r.broker_id AND b.agent_id IS NOT NULL;
DELETE FROM public.brokers WHERE agent_id IS NOT NULL;

DROP INDEX IF EXISTS public.brokers_own_name_uq;
ALTER TABLE public.brokers DROP CONSTRAINT IF EXISTS brokers_own_shape;
ALTER TABLE public.brokers DROP CONSTRAINT IF EXISTS brokers_source_check;
ALTER TABLE public.brokers ADD CONSTRAINT brokers_source_check CHECK (source IN ('irdai', 'ops'));
ALTER TABLE public.brokers DROP COLUMN IF EXISTS agent_id;

-- An un-starred or archived row existed only to hold a contact.
DELETE FROM public.agent_broker_pins WHERE NOT starred OR archived_at IS NOT NULL;
ALTER TABLE public.agent_broker_pins DROP CONSTRAINT IF EXISTS agent_broker_pins_contact_len;
ALTER TABLE public.agent_broker_pins DROP COLUMN IF EXISTS starred;
ALTER TABLE public.agent_broker_pins DROP COLUMN IF EXISTS contact_name;
ALTER TABLE public.agent_broker_pins DROP COLUMN IF EXISTS contact_phone;
ALTER TABLE public.agent_broker_pins DROP COLUMN IF EXISTS archived_at;
ALTER TABLE public.commission_partners DROP COLUMN IF EXISTS usual_bp;
ALTER TABLE public.policy_commissions DROP CONSTRAINT IF EXISTS policy_commissions_keys_len;
ALTER TABLE public.policy_commissions DROP COLUMN IF EXISTS pct_typed_at;
ALTER TABLE public.policy_commissions DROP COLUMN IF EXISTS pct_typed_for;
ALTER TABLE public.policy_commissions DROP COLUMN IF EXISTS last_save_key;
ALTER TABLE public.commission_settings ALTER COLUMN expected_days SET DEFAULT 45;
-- clients_broker_log keeps storing the broker's name: it is harmless and needs no undoing.
COMMIT;
