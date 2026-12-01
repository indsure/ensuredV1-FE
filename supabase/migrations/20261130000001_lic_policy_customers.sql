-- Copied from migrations/045_lic_policy_customers.sql (pr-6), already applied on prod 2026-11-30.
-- BEGIN/COMMIT removed: the Supabase CLI runs each migration file in its own transaction.
-- LIC policy -> customer links (045, after 044). Adds only; the server running before this keeps
-- working. LIC policies live in lic_due_rows / lic_paid_rows, which are replaced by every new
-- sheet and removed with their upload, so the link is kept in its own table keyed on the policy
-- number: it survives next month's sheet and a removed upload.
--
-- Server-only, like the other LIC tables: RLS on with no policies. The server checks that the
-- customer and the policy both belong to the signed-in advisor before writing.

CREATE TABLE IF NOT EXISTS public.lic_policy_customers (
  agent_id uuid NOT NULL REFERENCES public.agents(id) ON DELETE CASCADE,
  policy_no text NOT NULL CHECK (policy_no ~ '^\d{6,12}$'),
  customer_id uuid NOT NULL REFERENCES public.customers(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agent_id, policy_no)
);
CREATE INDEX IF NOT EXISTS lic_policy_customers_customer_idx ON public.lic_policy_customers (customer_id);

ALTER TABLE public.lic_policy_customers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.lic_policy_customers FROM anon, authenticated;

