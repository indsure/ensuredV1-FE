-- Copied from migrations/050_broker_tagging.sql (feat/broker-tagging-2026-12-16).
-- BEGIN/COMMIT removed: the Supabase CLI runs each migration file in its own transaction.
-- 050: which broker each policy was sold through (Phase 1 of
-- docs/plans/2026-12-16-broker-commission-earnings.md). Entirely manual: every value is picked or
-- typed by the advisor, or by Ops for the broker list.
--
-- Adds only. The server running before this keeps working: the four new columns on clients are
-- nullable (null = "Not set"), and nothing reads the new tables until the new server is deployed.
-- Run 050_broker_seed.sql after this one to load the IRDAI register.
--
-- brokers, agent_broker_pins and policy_change_log are server-only, like the LIC tables:
-- RLS on with no policies, and no rights for anon or authenticated.
--
-- The browser can write its own clients rows (RLS "Agent: own clients"), so a server route alone
-- cannot promise a history. Two triggers on clients log every change to the four broker columns,
-- whoever makes it. Who made it: the signed-in user for a browser write; otherwise the
-- indsure.actor_id / indsure.actor_kind settings when the server sets them (Ops, bulk); otherwise
-- the policy's own advisor. indsure.bulk_id ties a bulk change together so it can be undone.

CREATE TABLE IF NOT EXISTS public.brokers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 160),
  legal_name text CHECK (legal_name IS NULL OR length(legal_name) <= 200),
  irdai_reg_no text UNIQUE CHECK (irdai_reg_no IS NULL OR irdai_reg_no ~ '^[0-9A-Za-z/. -]{1,20}$'),
  category text CHECK (category IS NULL OR length(category) <= 80),
  aliases text[] NOT NULL DEFAULT '{}' CHECK (cardinality(aliases) <= 20),
  active boolean NOT NULL DEFAULT true,
  source text NOT NULL DEFAULT 'ops' CHECK (source IN ('irdai', 'ops')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.brokers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.brokers FROM anon, authenticated;

CREATE TABLE IF NOT EXISTS public.agent_broker_pins (
  agent_id uuid NOT NULL REFERENCES public.agents(id) ON DELETE CASCADE,
  broker_id uuid NOT NULL REFERENCES public.brokers(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agent_id, broker_id)
);
ALTER TABLE public.agent_broker_pins ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.agent_broker_pins FROM anon, authenticated;

ALTER TABLE public.clients ADD COLUMN IF NOT EXISTS sold_via text;
ALTER TABLE public.clients ADD COLUMN IF NOT EXISTS broker_id uuid REFERENCES public.brokers(id) ON DELETE RESTRICT;
ALTER TABLE public.clients ADD COLUMN IF NOT EXISTS broker_other_name text;
ALTER TABLE public.clients ADD COLUMN IF NOT EXISTS broker_ref text;

-- Every existing row has all four null, which passes, so these validate at once.
ALTER TABLE public.clients DROP CONSTRAINT IF EXISTS clients_sold_via_shape;
ALTER TABLE public.clients ADD CONSTRAINT clients_sold_via_shape CHECK (
     (sold_via IS NULL AND broker_id IS NULL AND broker_other_name IS NULL AND broker_ref IS NULL)
  OR (sold_via = 'broker' AND broker_id IS NOT NULL AND broker_other_name IS NULL)
  OR (sold_via = 'direct' AND broker_id IS NULL AND broker_other_name IS NULL)
  OR (sold_via = 'other' AND broker_id IS NULL AND length(btrim(broker_other_name)) BETWEEN 1 AND 120)
);
ALTER TABLE public.clients DROP CONSTRAINT IF EXISTS clients_broker_ref_len;
ALTER TABLE public.clients ADD CONSTRAINT clients_broker_ref_len CHECK (broker_ref IS NULL OR length(broker_ref) <= 60);
CREATE INDEX IF NOT EXISTS clients_broker_id_idx ON public.clients (broker_id) WHERE broker_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.policy_change_log (
  id bigserial PRIMARY KEY,
  agent_id uuid NOT NULL REFERENCES public.agents(id) ON DELETE CASCADE,
  client_id uuid REFERENCES public.clients(id) ON DELETE SET NULL,
  -- Holder and policy number at the time, so the history still reads after the policy is deleted.
  policy_label text,
  area text NOT NULL CHECK (area IN ('broker', 'commission', 'line', 'payment', 'partner')),
  action text NOT NULL CHECK (action IN ('set', 'change', 'remove', 'add', 'write_off', 'undo_write_off', 'undo_bulk')),
  old_value jsonb,
  new_value jsonb,
  actor_kind text NOT NULL DEFAULT 'advisor' CHECK (actor_kind IN ('advisor', 'ops', 'system')),
  actor_id uuid,
  bulk_id uuid,
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS policy_change_log_client_idx ON public.policy_change_log (client_id, at DESC);
CREATE INDEX IF NOT EXISTS policy_change_log_agent_idx ON public.policy_change_log (agent_id, at DESC);
CREATE INDEX IF NOT EXISTS policy_change_log_bulk_idx ON public.policy_change_log (bulk_id) WHERE bulk_id IS NOT NULL;
ALTER TABLE public.policy_change_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.policy_change_log FROM anon, authenticated;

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
                                'broker_other_name', OLD.broker_other_name, 'broker_ref', OLD.broker_ref);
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
                       'broker_other_name', NEW.broker_other_name, 'broker_ref', NEW.broker_ref),
    v_kind, v_actor, v_bulk
  );
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.clients_broker_log() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS clients_broker_log_ins ON public.clients;
CREATE TRIGGER clients_broker_log_ins AFTER INSERT ON public.clients
  FOR EACH ROW WHEN (NEW.sold_via IS NOT NULL)
  EXECUTE FUNCTION public.clients_broker_log();

DROP TRIGGER IF EXISTS clients_broker_log_upd ON public.clients;
CREATE TRIGGER clients_broker_log_upd AFTER UPDATE OF sold_via, broker_id, broker_other_name, broker_ref ON public.clients
  FOR EACH ROW WHEN ((OLD.sold_via, OLD.broker_id, OLD.broker_other_name, OLD.broker_ref)
             IS DISTINCT FROM (NEW.sold_via, NEW.broker_id, NEW.broker_other_name, NEW.broker_ref))
  EXECUTE FUNCTION public.clients_broker_log();

