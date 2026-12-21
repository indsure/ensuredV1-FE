-- Copied from migrations/053_earnings_redesign.sql (feat/broker-tagging-2026-12-16).
-- BEGIN/COMMIT removed: the Supabase CLI runs each migration file in its own transaction.
-- 053: Earnings redesign (docs/plans/2026-12-16-broker-commission-earnings.md, section 21).
-- Entirely manual: every value is typed or picked by the advisor.
--
-- It adds columns, and it changes four existing things: a new trigger on clients, a new version of
-- clients_broker_log, a wider brokers.source check, and one default. No data is changed or removed.
-- The server running before this keeps working: no advisor has a broker of their own until the new
-- server lets them add one. The two clients triggers also run when indsure.in saves a policy; the
-- new one runs only when the policy has a broker, which indsure.in never sends.

-- An advisor's own broker (not on the IRDAI list): agent_id set, seen by that advisor alone.
-- No foreign key to agents, exactly like clients.agent_id: a cascade would meet clients.broker_id
-- ON DELETE RESTRICT and stop Ops from deleting an advisor.
ALTER TABLE public.brokers ADD COLUMN IF NOT EXISTS agent_id uuid;
ALTER TABLE public.brokers DROP CONSTRAINT IF EXISTS brokers_source_check;
ALTER TABLE public.brokers ADD CONSTRAINT brokers_source_check CHECK (source IN ('irdai', 'ops', 'advisor'));
-- A private name can never be saved as a shared one, nor the other way round.
ALTER TABLE public.brokers DROP CONSTRAINT IF EXISTS brokers_own_shape;
ALTER TABLE public.brokers ADD CONSTRAINT brokers_own_shape CHECK ((source = 'advisor') = (agent_id IS NOT NULL));
CREATE UNIQUE INDEX IF NOT EXISTS brokers_own_name_uq
  ON public.brokers (agent_id, lower(regexp_replace(name, '\s', '', 'g'))) WHERE agent_id IS NOT NULL;

-- "My brokers": starred, the contact person, archived. Taking the star off keeps the contact.
ALTER TABLE public.agent_broker_pins ADD COLUMN IF NOT EXISTS starred boolean NOT NULL DEFAULT true;
ALTER TABLE public.agent_broker_pins ADD COLUMN IF NOT EXISTS contact_name text;
ALTER TABLE public.agent_broker_pins ADD COLUMN IF NOT EXISTS contact_phone text;
ALTER TABLE public.agent_broker_pins ADD COLUMN IF NOT EXISTS archived_at timestamptz;
ALTER TABLE public.agent_broker_pins DROP CONSTRAINT IF EXISTS agent_broker_pins_contact_len;
ALTER TABLE public.agent_broker_pins ADD CONSTRAINT agent_broker_pins_contact_len
  CHECK ((contact_name IS NULL OR length(contact_name) <= 80) AND (contact_phone IS NULL OR length(contact_phone) <= 20));

-- What this partner usually gets, filled in when they are picked on a policy.
ALTER TABLE public.commission_partners ADD COLUMN IF NOT EXISTS usual_bp integer;
ALTER TABLE public.commission_partners DROP CONSTRAINT IF EXISTS commission_partners_usual_bp_check;
ALTER TABLE public.commission_partners ADD CONSTRAINT commission_partners_usual_bp_check
  CHECK (usual_bp IS NULL OR usual_bp BETWEEN 1 AND 10000);

-- When the % itself was last typed, and for which broker ("15% is what you typed last time").
-- updated_at cannot say it: every payment moves that one.
ALTER TABLE public.policy_commissions ADD COLUMN IF NOT EXISTS pct_typed_at timestamptz;
ALTER TABLE public.policy_commissions ADD COLUMN IF NOT EXISTS pct_typed_for text;
-- The last Save's own key: a second try after a lost reply is answered "saved", not "someone changed this".
ALTER TABLE public.policy_commissions ADD COLUMN IF NOT EXISTS last_save_key text;
ALTER TABLE public.policy_commissions DROP CONSTRAINT IF EXISTS policy_commissions_keys_len;
ALTER TABLE public.policy_commissions ADD CONSTRAINT policy_commissions_keys_len
  CHECK ((pct_typed_for IS NULL OR length(pct_typed_for) <= 200) AND (last_save_key IS NULL OR length(last_save_key) <= 80));

ALTER TABLE public.commission_settings ALTER COLUMN expected_days SET DEFAULT 60;

-- A policy may name a shared broker or its own advisor's broker, never another advisor's.
-- Browsers can write their own clients rows directly, so the server's check alone is not enough.
CREATE OR REPLACE FUNCTION public.clients_broker_owner() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.brokers b
              WHERE b.id = NEW.broker_id AND b.agent_id IS NOT NULL AND b.agent_id IS DISTINCT FROM NEW.agent_id) THEN
    RAISE EXCEPTION 'That broker is not in the list.' USING ERRCODE = 'foreign_key_violation';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.clients_broker_owner() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS clients_broker_owner_ins ON public.clients;
CREATE TRIGGER clients_broker_owner_ins BEFORE INSERT ON public.clients
  FOR EACH ROW WHEN (NEW.broker_id IS NOT NULL) EXECUTE FUNCTION public.clients_broker_owner();
DROP TRIGGER IF EXISTS clients_broker_owner_upd ON public.clients;
CREATE TRIGGER clients_broker_owner_upd BEFORE UPDATE OF broker_id, agent_id ON public.clients
  FOR EACH ROW WHEN (NEW.broker_id IS NOT NULL) EXECUTE FUNCTION public.clients_broker_owner();

-- The broker history (050) also keeps the broker's name at the time, so it still reads after an
-- advisor deletes a broker of their own. Everything else in it is as it was.
CREATE OR REPLACE FUNCTION public.clients_broker_log() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  -- A setting that was used earlier on a pooled connection reads '' afterwards, never null:
  -- nullif keeps ''::uuid from aborting the policy write.
  v_actor uuid := coalesce(auth.uid(), nullif(current_setting('indsure.actor_id', true), '')::uuid, NEW.agent_id);
  v_kind text := coalesce(nullif(current_setting('indsure.actor_kind', true), ''), 'advisor');
  v_bulk uuid := nullif(current_setting('indsure.bulk_id', true), '')::uuid;
  v_old jsonb := NULL;
  v_action text := 'set';
BEGIN
  IF TG_OP = 'UPDATE' THEN
    v_old := jsonb_build_object('sold_via', OLD.sold_via, 'broker_id', OLD.broker_id,
                                'broker_other_name', OLD.broker_other_name, 'broker_ref', OLD.broker_ref,
                                'broker_name', (SELECT b.name FROM public.brokers b WHERE b.id = OLD.broker_id));
    v_action := CASE WHEN OLD.sold_via IS NULL THEN 'set' WHEN NEW.sold_via IS NULL THEN 'remove' ELSE 'change' END;
  END IF;
  INSERT INTO public.policy_change_log
    (agent_id, client_id, policy_label, area, action, old_value, new_value, actor_kind, actor_id, bulk_id)
  VALUES (
    NEW.agent_id, NEW.id,
    left(concat_ws(', ', nullif(btrim(NEW.policyholder_name), ''),
                   nullif(btrim(coalesce(NEW.policy_identifier, NEW.extracted_data->>'policy_number')), '')), 160),
    'broker', v_action, v_old,
    jsonb_build_object('sold_via', NEW.sold_via, 'broker_id', NEW.broker_id,
                       'broker_other_name', NEW.broker_other_name, 'broker_ref', NEW.broker_ref,
                       'broker_name', (SELECT b.name FROM public.brokers b WHERE b.id = NEW.broker_id)),
    v_kind, v_actor, v_bulk
  );
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.clients_broker_log() FROM PUBLIC, anon, authenticated;

