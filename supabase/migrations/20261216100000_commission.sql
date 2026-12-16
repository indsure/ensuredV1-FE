-- Copied from migrations/051_commission.sql (feat/broker-tagging-2026-12-16).
-- BEGIN/COMMIT removed: the Supabase CLI runs each migration file in its own transaction.
-- 051: commission, partners, money in and out (Phases 2 and 3 of
-- docs/plans/2026-12-16-broker-commission-earnings.md, section 18; 18.11 wins).
-- Entirely manual: every value is typed or picked by the advisor. Nothing is read off a document.
--
-- Adds only. The server running before this keeps working, and prod's portal sends nothing new:
-- policy add, upload, renewal and delete behave exactly as today. A delete of a policy that has a
-- commission record removes that record (cascade) after one log row keeps its history.
--
-- All six tables are server-only, like the LIC and broker tables: RLS on with no policies, and
-- no rights for anon or authenticated. Money in whole paise, percentages in basis points
-- (15% = 1500), dates as dates.

-- The change log (050) gains the "rates" area and the actions Phase 2 writes.
ALTER TABLE public.policy_change_log DROP CONSTRAINT IF EXISTS policy_change_log_area_check;
ALTER TABLE public.policy_change_log ADD CONSTRAINT policy_change_log_area_check
  CHECK (area IN ('broker', 'commission', 'line', 'payment', 'partner', 'rates'));
ALTER TABLE public.policy_change_log DROP CONSTRAINT IF EXISTS policy_change_log_action_check;
ALTER TABLE public.policy_change_log ADD CONSTRAINT policy_change_log_action_check
  CHECK (action IN ('set', 'change', 'remove', 'add', 'write_off', 'undo_write_off', 'undo_bulk',
                    'freeze', 'unfreeze', 'policy_deleted', 'archive', 'restore'));

-- One row per advisor: the sharing defaults and when money is expected.
CREATE TABLE IF NOT EXISTS public.commission_settings (
  agent_id uuid PRIMARY KEY REFERENCES public.agents(id) ON DELETE CASCADE,
  posp_bp integer CHECK (posp_bp IS NULL OR posp_bp BETWEEN 1 AND 10000),
  partner_bp integer CHECK (partner_bp IS NULL OR partner_bp BETWEEN 1 AND 10000),
  default_payer text NOT NULL DEFAULT 'me' CHECK (default_payer IN ('me', 'partner')),
  expected_days smallint NOT NULL DEFAULT 45 CHECK (expected_days BETWEEN 0 AND 365),
  -- Lines expected before this day with no money recorded read "Before tracking" (D18).
  track_from date,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.commission_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.commission_settings FROM anon, authenticated;

-- "My rates": % per (broker, Direct or Any other) x type of insurance.
CREATE TABLE IF NOT EXISTS public.commission_rates (
  id bigserial PRIMARY KEY,
  agent_id uuid NOT NULL REFERENCES public.agents(id) ON DELETE CASCADE,
  row_kind text NOT NULL CHECK (row_kind IN ('broker', 'direct', 'any_other')),
  broker_id uuid REFERENCES public.brokers(id) ON DELETE RESTRICT,
  type_group text NOT NULL CHECK (type_group IN ('health', 'motor', 'life', 'term', 'travel', 'others')),
  bp integer NOT NULL CHECK (bp BETWEEN 0 AND 10000),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT commission_rates_broker_shape CHECK ((row_kind = 'broker') = (broker_id IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS commission_rates_broker_uq
  ON public.commission_rates (agent_id, broker_id, type_group) WHERE row_kind = 'broker';
CREATE UNIQUE INDEX IF NOT EXISTS commission_rates_row_uq
  ON public.commission_rates (agent_id, row_kind, type_group) WHERE row_kind <> 'broker';
ALTER TABLE public.commission_rates ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.commission_rates FROM anon, authenticated;

-- POSPs and partner agents the advisor shares with (personal data the advisor enters).
CREATE TABLE IF NOT EXISTS public.commission_partners (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_id uuid NOT NULL REFERENCES public.agents(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  kind text NOT NULL CHECK (kind IN ('posp', 'agent')),
  phone text CHECK (phone IS NULL OR length(phone) <= 20),
  email text CHECK (email IS NULL OR length(email) <= 200),
  code text CHECK (code IS NULL OR length(code) <= 40),
  note text CHECK (note IS NULL OR length(note) <= 500),
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS commission_partners_agent_idx ON public.commission_partners (agent_id);
ALTER TABLE public.commission_partners ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.commission_partners FROM anon, authenticated;

-- The advisor's own entry for one policy. Exists only once they acted on its commission; a
-- policy without one follows the rates. Frozen on the first payment or write-off.
CREATE TABLE IF NOT EXISTS public.policy_commissions (
  client_id uuid PRIMARY KEY REFERENCES public.clients(id) ON DELETE CASCADE,
  agent_id uuid NOT NULL REFERENCES public.agents(id) ON DELETE CASCADE,
  basis text NOT NULL DEFAULT 'rate' CHECK (basis IN ('rate', 'percent', 'amount')),
  bp integer CHECK (bp IS NULL OR bp BETWEEN 0 AND 10000),
  amount_paise bigint CHECK (amount_paise IS NULL OR amount_paise >= 0),
  -- NO ACTION, not RESTRICT, for both partner links: a partner on a policy still cannot be deleted,
  -- but deleting an advisor (which cascades to everything here) never depends on cascade order.
  holder_partner_id uuid REFERENCES public.commission_partners(id),
  earned_on date,
  expected_on date,
  written_off_at timestamptz,
  frozen_total_paise bigint CHECK (frozen_total_paise IS NULL OR frozen_total_paise >= 0),
  note text CHECK (note IS NULL OR length(note) <= 500),
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT policy_commissions_basis_shape CHECK (
       (basis = 'rate' AND bp IS NULL AND amount_paise IS NULL)
    OR (basis = 'percent' AND bp IS NOT NULL AND amount_paise IS NULL)
    OR (basis = 'amount' AND bp IS NULL AND amount_paise IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS policy_commissions_agent_idx ON public.policy_commissions (agent_id);
ALTER TABLE public.policy_commissions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.policy_commissions FROM anon, authenticated;

-- A partner's part of one policy's commission.
CREATE TABLE IF NOT EXISTS public.commission_shares (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.policy_commissions(client_id) ON DELETE CASCADE,
  agent_id uuid NOT NULL REFERENCES public.agents(id) ON DELETE CASCADE,
  partner_id uuid NOT NULL REFERENCES public.commission_partners(id),
  part_kind text NOT NULL CHECK (part_kind IN ('percent', 'amount')),
  bp integer CHECK (bp IS NULL OR bp BETWEEN 1 AND 10000),
  amount_paise bigint CHECK (amount_paise IS NULL OR amount_paise > 0),
  written_off_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT commission_shares_part_shape CHECK (
       (part_kind = 'percent' AND bp IS NOT NULL AND amount_paise IS NULL)
    OR (part_kind = 'amount' AND bp IS NULL AND amount_paise IS NOT NULL)),
  CONSTRAINT commission_shares_one_per_partner UNIQUE (client_id, partner_id)
);
CREATE INDEX IF NOT EXISTS commission_shares_agent_idx ON public.commission_shares (agent_id);
CREATE INDEX IF NOT EXISTS commission_shares_partner_idx ON public.commission_shares (partner_id);
ALTER TABLE public.commission_shares ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.commission_shares FROM anon, authenticated;

-- Money that came in or went out, as the advisor recorded it. share_id null = the policy's
-- source line. share_id is NO ACTION (not RESTRICT): a share with payments cannot be removed on
-- its own, but deleting the whole record removes both in one statement.
CREATE TABLE IF NOT EXISTS public.commission_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.policy_commissions(client_id) ON DELETE CASCADE,
  agent_id uuid NOT NULL REFERENCES public.agents(id) ON DELETE CASCADE,
  share_id uuid REFERENCES public.commission_shares(id),
  amount_paise bigint NOT NULL CHECK (amount_paise > 0),
  paid_on date NOT NULL,
  mode text NOT NULL CHECK (mode IN ('upi', 'bank', 'cheque', 'cash', 'other')),
  reference text CHECK (reference IS NULL OR length(reference) <= 80),
  note text CHECK (note IS NULL OR length(note) <= 500),
  bulk_id uuid,
  -- Made by the page for each tap: a double tap or a retry saves once.
  idem_key text CHECK (idem_key IS NULL OR length(idem_key) <= 80),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT commission_payments_idem UNIQUE (agent_id, idem_key)
);
CREATE INDEX IF NOT EXISTS commission_payments_client_idx ON public.commission_payments (client_id);
CREATE INDEX IF NOT EXISTS commission_payments_share_idx ON public.commission_payments (share_id) WHERE share_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS commission_payments_bulk_idx ON public.commission_payments (bulk_id) WHERE bulk_id IS NOT NULL;
ALTER TABLE public.commission_payments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.commission_payments FROM anon, authenticated;

-- A policy deleted by any path (the server route, prod's portal, a browser): when it has a
-- commission record, keep one history row with what it held, BEFORE the cascade removes it.
-- client_id is null on purpose: the policy row is about to go.
CREATE OR REPLACE FUNCTION public.clients_commission_delete_log() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_rec public.policy_commissions%ROWTYPE;
BEGIN
  SELECT * INTO v_rec FROM public.policy_commissions WHERE client_id = OLD.id;
  IF NOT FOUND THEN RETURN OLD; END IF;
  INSERT INTO public.policy_change_log
    (agent_id, client_id, policy_label, area, action, old_value, new_value, actor_kind, actor_id)
  VALUES (
    OLD.agent_id, NULL,
    left(concat_ws(', ', nullif(btrim(OLD.policyholder_name), ''),
                   nullif(btrim(coalesce(OLD.policy_identifier, OLD.extracted_data->>'policy_number')), '')), 160),
    'commission', 'policy_deleted',
    jsonb_build_object(
      'record', to_jsonb(v_rec),
      'shares', coalesce((SELECT jsonb_agg(to_jsonb(s)) FROM public.commission_shares s WHERE s.client_id = OLD.id), '[]'::jsonb),
      'payments', coalesce((SELECT jsonb_agg(to_jsonb(p)) FROM public.commission_payments p WHERE p.client_id = OLD.id), '[]'::jsonb)),
    NULL,
    coalesce(nullif(current_setting('indsure.actor_kind', true), ''), 'advisor'),
    coalesce(auth.uid(), nullif(current_setting('indsure.actor_id', true), '')::uuid, OLD.agent_id)
  );
  RETURN OLD;
END;
$$;
REVOKE ALL ON FUNCTION public.clients_commission_delete_log() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS clients_commission_delete_log ON public.clients;
CREATE TRIGGER clients_commission_delete_log BEFORE DELETE ON public.clients
  FOR EACH ROW EXECUTE FUNCTION public.clients_commission_delete_log();
