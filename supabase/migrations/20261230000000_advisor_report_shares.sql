-- Copied from migrations/056_advisor_report_shares.sql. BEGIN/COMMIT removed: the Supabase CLI runs each
-- migration file in its own transaction.
-- 056: the report a person sends along when they ask for an advisor
-- (docs/plans/2026-12-30-advisor-gets-report.md, section 3.1). Builds on 006, 007 and 048.
-- Adds one table and one trigger. No existing row is changed; the server running before this keeps working.
--
-- One row per choice, never overwritten: what the person was shown (wording_id), what they chose
-- (shared) and for which policy. The report itself is not copied: the advisor's page reads it live,
-- and only while the row is open (ended_at is null, not expired).
--
-- The trigger ends the open row whenever a request is closed, by the person or in the admin app.
-- Setting a closed request back to "new" never brings the report back.
--
-- Server-only: RLS on with no policies, no rights for anon or authenticated.

CREATE TABLE IF NOT EXISTS public.advisor_report_shares (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL REFERENCES public.agent_connect_requests(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.individual_profiles(id) ON DELETE CASCADE,
  -- SET NULL: a person can always delete a policy, and that ends the advisor's access to it.
  policy_id uuid REFERENCES public.individual_policies(id) ON DELETE SET NULL,
  shared boolean NOT NULL,
  -- The exact sentence they saw: a key of CONSENT_WORDINGS in shared/advisorShare.ts.
  wording_id text NOT NULL CHECK (char_length(wording_id) BETWEEN 1 AND 60),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz,
  ended_at timestamptz,
  ended_reason text CHECK (ended_reason IS NULL OR ended_reason IN ('cancelled', 'closed', 'replaced')),
  CHECK (NOT shared OR expires_at IS NOT NULL)
);
-- One open choice per request.
CREATE UNIQUE INDEX IF NOT EXISTS advisor_report_shares_open_idx
  ON public.advisor_report_shares (request_id) WHERE ended_at IS NULL;
CREATE INDEX IF NOT EXISTS advisor_report_shares_user_idx ON public.advisor_report_shares (user_id);
CREATE INDEX IF NOT EXISTS advisor_report_shares_policy_idx ON public.advisor_report_shares (policy_id);
ALTER TABLE public.advisor_report_shares ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.advisor_report_shares FROM anon, authenticated;
-- The admin app closes requests as service_role, and the trigger runs with its rights.
GRANT SELECT, INSERT, UPDATE, DELETE ON public.advisor_report_shares TO service_role;

CREATE OR REPLACE FUNCTION public.end_advisor_report_share() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  UPDATE public.advisor_report_shares
     SET ended_at = now(), ended_reason = 'closed'
   WHERE request_id = NEW.id AND ended_at IS NULL;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS agent_connect_requests_end_share ON public.agent_connect_requests;
CREATE TRIGGER agent_connect_requests_end_share
  AFTER UPDATE OF status ON public.agent_connect_requests
  FOR EACH ROW WHEN (NEW.status = 'closed')
  EXECUTE FUNCTION public.end_advisor_report_share();

-- A signed-in person could edit their own request row straight from the browser. Nothing uses that:
-- the website goes through the server and the admin app uses service_role.
REVOKE INSERT, UPDATE, DELETE ON public.agent_connect_requests FROM anon, authenticated;

