-- 057: tell the advisor when they are given a lead (docs/plans/2026-12-30-advisor-lead-alert.md).
-- Builds on 005, 006 and 007. Does not need 056. Adds columns and one trigger; the server and the
-- admin app running before this keep working.
--
-- Each channel stores the exact assigned_at it announced (..._for) and when (..._at). A lead is due
-- while the two differ, so giving it to someone else makes it due again.
BEGIN;

ALTER TABLE public.agent_connect_requests
  ADD COLUMN IF NOT EXISTS advisor_alerted_for timestamptz,
  ADD COLUMN IF NOT EXISTS advisor_alerted_at timestamptz,
  -- Set just before the email goes. It lapses after 10 minutes, which is also the retry.
  ADD COLUMN IF NOT EXISTS advisor_alert_claimed_at timestamptz,
  ADD COLUMN IF NOT EXISTS advisor_wa_alerted_for timestamptz,
  ADD COLUMN IF NOT EXISTS advisor_wa_alerted_at timestamptz;

-- Leads already given out stay quiet. Only rows never marked, so running this again changes nothing
-- that was announced or is waiting on one channel.
UPDATE public.agent_connect_requests
   SET advisor_alerted_for = assigned_at, advisor_wa_alerted_for = assigned_at
 WHERE assigned_at IS NOT NULL AND advisor_alerted_for IS NULL AND advisor_wa_alerted_for IS NULL
   AND NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'agent_connect_requests_assigned_at'
                      AND tgrelid = 'public.agent_connect_requests'::regclass);

-- The admin app sends the time of the PC it runs on. The waits (2 minutes, 24 hours) need the
-- database's own clock.
CREATE OR REPLACE FUNCTION public.stamp_advisor_assigned_at() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.assigned_at IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.assigned_at IS DISTINCT FROM OLD.assigned_at) THEN
    NEW.assigned_at := clock_timestamp();
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS agent_connect_requests_assigned_at ON public.agent_connect_requests;
CREATE TRIGGER agent_connect_requests_assigned_at
  BEFORE INSERT OR UPDATE OF assigned_at ON public.agent_connect_requests
  FOR EACH ROW EXECUTE FUNCTION public.stamp_advisor_assigned_at();

-- A signed-in person could edit their own request row from the browser, and so make us message an
-- advisor again and again. Nothing uses that: the website goes through the server and the admin app
-- uses service_role. 056 does the same; running both is fine.
REVOKE INSERT, UPDATE, DELETE ON public.agent_connect_requests FROM anon, authenticated;

COMMIT;
