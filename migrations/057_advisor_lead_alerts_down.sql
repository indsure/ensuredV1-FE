-- 057 undo. First turn the alerts off (LEAD_ALERT_EMAILS on the server, WA_LEAD_ALERTS=off on the bot).
-- Forgets which leads were announced. Browser writes stay off: 056 relies on that too.
BEGIN;
DROP TRIGGER IF EXISTS agent_connect_requests_assigned_at ON public.agent_connect_requests;
DROP FUNCTION IF EXISTS public.stamp_advisor_assigned_at();
ALTER TABLE public.agent_connect_requests
  DROP COLUMN IF EXISTS advisor_alerted_for,
  DROP COLUMN IF EXISTS advisor_alerted_at,
  DROP COLUMN IF EXISTS advisor_alert_claimed_at,
  DROP COLUMN IF EXISTS advisor_wa_alerted_for,
  DROP COLUMN IF EXISTS advisor_wa_alerted_at;
COMMIT;
