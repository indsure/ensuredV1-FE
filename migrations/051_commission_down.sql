-- Undo 051. Deletes every commission rate, partner, record, share and payment advisors entered,
-- and the history rows only 051 allows. Run only to take Phase 2 out entirely.
BEGIN;
DROP TRIGGER IF EXISTS clients_commission_delete_log ON public.clients;
DROP FUNCTION IF EXISTS public.clients_commission_delete_log();
DROP TABLE IF EXISTS public.commission_payments;
DROP TABLE IF EXISTS public.commission_shares;
DROP TABLE IF EXISTS public.policy_commissions;
DROP TABLE IF EXISTS public.commission_partners;
DROP TABLE IF EXISTS public.commission_rates;
DROP TABLE IF EXISTS public.commission_settings;

DELETE FROM public.policy_change_log
 WHERE area = 'rates' OR action IN ('freeze', 'unfreeze', 'policy_deleted', 'archive', 'restore');
ALTER TABLE public.policy_change_log DROP CONSTRAINT IF EXISTS policy_change_log_area_check;
ALTER TABLE public.policy_change_log ADD CONSTRAINT policy_change_log_area_check
  CHECK (area IN ('broker', 'commission', 'line', 'payment', 'partner'));
ALTER TABLE public.policy_change_log DROP CONSTRAINT IF EXISTS policy_change_log_action_check;
ALTER TABLE public.policy_change_log ADD CONSTRAINT policy_change_log_action_check
  CHECK (action IN ('set', 'change', 'remove', 'add', 'write_off', 'undo_write_off', 'undo_bulk'));
COMMIT;
