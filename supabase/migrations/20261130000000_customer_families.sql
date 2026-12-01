-- Copied from migrations/044_customer_families.sql (pr-6), already applied on prod 2026-11-30.
-- BEGIN/COMMIT removed: the Supabase CLI runs each migration file in its own transaction.
-- Customer details read from policies + families (044, after 043). Adds only; the server and
-- portal running before this keep working. Plan: docs/plans/2026-11-30-customer-details-and-families.md
--
-- clients.holder_details: DOB / mobile / email (and floater members) read from the policy.
--   Kept OUT of report_data on purpose: the public share link returns report_data wholesale.
-- clients.customer_locked: the advisor chose (or cleared) this policy's customer by hand, so the
--   server never re-attaches it automatically, not even on a re-run.
-- families + customers.family_id: an advisor groups customers into a family. Never automatic.
-- family_dismissals: "Not family" on a suggested pair, so it is never suggested again.

ALTER TABLE public.clients ADD COLUMN IF NOT EXISTS holder_details jsonb;
ALTER TABLE public.clients ADD COLUMN IF NOT EXISTS customer_locked boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS public.families (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  agent_id uuid NOT NULL REFERENCES public.agents(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS families_agent_idx ON public.families (agent_id);

ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS family_id uuid REFERENCES public.families(id) ON DELETE SET NULL;
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS relation text
  CHECK (relation IS NULL OR relation IN ('self', 'spouse', 'son', 'daughter', 'father', 'mother', 'brother', 'sister', 'other'));
CREATE INDEX IF NOT EXISTS customers_family_idx ON public.customers (family_id) WHERE family_id IS NOT NULL;

-- A customer may only join a family of the same advisor. The customers RLS policy only checks
-- agent_id, so without this an advisor could point a customer at another advisor's family id.
CREATE OR REPLACE FUNCTION public.customers_family_same_agent() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.family_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.families f WHERE f.id = NEW.family_id AND f.agent_id = NEW.agent_id
  ) THEN
    RAISE EXCEPTION 'family belongs to another advisor';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS customers_family_same_agent ON public.customers;
CREATE TRIGGER customers_family_same_agent
  BEFORE INSERT OR UPDATE OF family_id ON public.customers
  FOR EACH ROW EXECUTE FUNCTION public.customers_family_same_agent();

CREATE TABLE IF NOT EXISTS public.family_dismissals (
  agent_id uuid NOT NULL REFERENCES public.agents(id) ON DELETE CASCADE,
  customer_a uuid NOT NULL REFERENCES public.customers(id) ON DELETE CASCADE,
  customer_b uuid NOT NULL REFERENCES public.customers(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agent_id, customer_a, customer_b),
  CHECK (customer_a < customer_b)
);

ALTER TABLE public.families ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.family_dismissals ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "agents_own_families" ON public.families;
CREATE POLICY "agents_own_families" ON public.families
  FOR ALL TO authenticated
  USING (agent_id = auth.uid())
  WITH CHECK (agent_id = auth.uid());

DROP POLICY IF EXISTS "agents_own_family_dismissals" ON public.family_dismissals;
CREATE POLICY "agents_own_family_dismissals" ON public.family_dismissals
  FOR ALL TO authenticated
  USING (agent_id = auth.uid())
  WITH CHECK (
    agent_id = auth.uid()
    AND EXISTS (SELECT 1 FROM public.customers c WHERE c.id = customer_a AND c.agent_id = auth.uid())
    AND EXISTS (SELECT 1 FROM public.customers c WHERE c.id = customer_b AND c.agent_id = auth.uid())
  );

-- Supabase's default privileges hand anon/authenticated ALL (TRUNCATE ignores RLS).
REVOKE ALL ON public.families FROM anon, authenticated;
REVOKE ALL ON public.family_dismissals FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.families TO authenticated;
GRANT SELECT, INSERT, DELETE ON public.family_dismissals TO authenticated;
REVOKE ALL ON FUNCTION public.customers_family_same_agent() FROM PUBLIC, anon, authenticated;

