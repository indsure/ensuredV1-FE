-- Undo 056. No advisor can open a shared report any more, and the record of what people agreed to is
-- deleted. Requests, leads and policies are not touched. Browser rights on requests stay closed.
BEGIN;
DROP TRIGGER IF EXISTS agent_connect_requests_end_share ON public.agent_connect_requests;
DROP FUNCTION IF EXISTS public.end_advisor_report_share();
DROP TABLE IF EXISTS public.advisor_report_shares;
COMMIT;
