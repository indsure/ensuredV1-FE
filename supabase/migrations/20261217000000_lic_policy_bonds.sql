-- Copied from migrations/047_lic_policy_bonds.sql (feat/lic-add-policies-2026-12-17).
-- BEGIN/COMMIT removed: the Supabase CLI runs each migration file in its own transaction.
-- LIC policy details read from a photo of the bond (047, after 046). Adds only; the server
-- running before this keeps working (the photo routes answer "not switched on yet" until then).
-- Plan: docs/plans/2026-12-07-lic-photo-free-ocr.md
--
-- One row per photo read or typed entry. 'reading' = OCR running, 'draft' = waiting for the
-- agent's check, 'failed' = could not be read, 'saved' = the policy's details. Keyed on policy
-- number like 045: LIC sheets are replaced every month, these details must outlive them.
-- Drafts (not saved) are deleted after 7 days by the server's retention job.
--
-- Server-only, like the other LIC tables: RLS on with no policies.

CREATE TABLE IF NOT EXISTS public.lic_policy_bonds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_id uuid NOT NULL REFERENCES public.agents(id) ON DELETE CASCADE,
  status text NOT NULL CHECK (status IN ('reading', 'draft', 'failed', 'saved')),
  source text NOT NULL CHECK (source IN ('photo', 'typed')),
  photo_count int NOT NULL DEFAULT 0 CHECK (photo_count BETWEEN 0 AND 3),
  policy_no text CHECK (policy_no ~ '^\d{6,12}$'),
  holder_name text CHECK (char_length(holder_name) <= 120),
  plan_no int CHECK (plan_no BETWEEN 1 AND 9999),
  term int CHECK (term BETWEEN 1 AND 100),
  paying_term int CHECK (paying_term BETWEEN 1 AND 100),
  sum_assured numeric(14, 2) CHECK (sum_assured >= 0),
  mode text CHECK (mode IN ('Y', 'H', 'Q', 'M', 'S')),
  premium numeric(12, 2) CHECK (premium >= 0),
  commencement date,
  maturity date,
  dob date,
  nominee_name text CHECK (char_length(nominee_name) <= 120),
  nominee_relation text CHECK (char_length(nominee_relation) <= 40),
  -- Where each value came from and what the reader found ({field: {from, note}}). Kept.
  marks jsonb NOT NULL DEFAULT '{}'::jsonb,
  -- Read candidates and small photo crops for the check screen. Cleared on save.
  read_raw jsonb,
  crops jsonb,
  error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  confirmed_at timestamptz,
  CHECK (status <> 'saved' OR policy_no IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS lic_policy_bonds_saved_uq ON public.lic_policy_bonds (agent_id, policy_no) WHERE status = 'saved';
CREATE INDEX IF NOT EXISTS lic_policy_bonds_agent_idx ON public.lic_policy_bonds (agent_id, status, created_at);

ALTER TABLE public.lic_policy_bonds ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.lic_policy_bonds FROM anon, authenticated;

