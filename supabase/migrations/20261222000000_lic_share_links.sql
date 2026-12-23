-- Copied from migrations/055_lic_share_links.sql. BEGIN/COMMIT removed: the Supabase CLI runs each
-- migration file in its own transaction.
-- 055: the link an advisor sends a client for one LIC policy's page
-- (docs/plans/2026-12-21-lic-pension-illustrator.md, sections 5.3 and 16). Builds on 047 and 054.
-- Adds one table. No existing row or table is changed; the server running before this keeps working.
--
-- One link per policy, tied to the saved row and not to the policy number: removing or replacing the
-- saved details ends the link by itself. "Stop sharing" deletes the row, so a stopped link can never
-- come back. The figures are not stored: the page reads the policy live.
--
-- Server-only, like the other LIC tables: RLS on with no policies, no rights for anon or authenticated.

CREATE TABLE IF NOT EXISTS public.lic_share_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_id uuid NOT NULL REFERENCES public.agents(id) ON DELETE CASCADE,
  bond_id uuid NOT NULL UNIQUE REFERENCES public.lic_policy_bonds(id) ON DELETE CASCADE,
  show_name text NOT NULL CHECK (char_length(show_name) BETWEEN 1 AND 40),
  -- An age (75 to 100), or a calendar year when the policy has no date of birth.
  lives_till int CHECK (lives_till BETWEEN 1 AND 2200),
  lang text NOT NULL DEFAULT 'en' CHECK (lang IN ('en', 'hi')),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS lic_share_links_agent_idx ON public.lic_share_links (agent_id);
ALTER TABLE public.lic_share_links ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.lic_share_links FROM anon, authenticated;

