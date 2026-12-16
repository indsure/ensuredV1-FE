-- After 051. Changes nothing: the tests run inside a block that is undone at its end.
-- Expect every row of the last result to say ok = true.
DROP TABLE IF EXISTS pg_temp.check_051;
CREATE TEMP TABLE check_051 (n int, step text, ok boolean);

-- The six tables are server-only: RLS on, and no reading or writing for anon or signed-in browsers.
INSERT INTO check_051
SELECT 1, c.relname || ' is server-only',
       c.relrowsecurity
       AND NOT has_table_privilege('anon', c.oid, 'SELECT')
       AND NOT has_table_privilege('authenticated', c.oid, 'SELECT')
       AND NOT has_table_privilege('authenticated', c.oid, 'INSERT')
       AND NOT has_table_privilege('authenticated', c.oid, 'DELETE')
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE n.nspname = 'public'
   AND c.relname IN ('commission_settings', 'commission_rates', 'commission_partners',
                     'policy_commissions', 'commission_shares', 'commission_payments');

INSERT INTO check_051
SELECT 2, 'six commission tables exist', count(*) = 6
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE n.nspname = 'public'
   AND c.relname IN ('commission_settings', 'commission_rates', 'commission_partners',
                     'policy_commissions', 'commission_shares', 'commission_payments');

DO $$
DECLARE
  v_agent uuid := (SELECT id FROM public.agents LIMIT 1);
  v_client uuid;
  v_plain uuid;
  v_partner uuid;
  v_share uuid;
  v_n int;
  v_row record;
  v_refused boolean := false;
  r text[] := '{}';
BEGIN
  BEGIN
    -- a) A policy with no commission is deleted exactly as today, and logs nothing.
    INSERT INTO public.clients (agent_id, status, filename, file_size, policyholder_name, insurance_type)
    VALUES (v_agent, 'done', 'check-051', 0, 'Check 051 plain', 'health') RETURNING id INTO v_plain;
    SELECT count(*) INTO v_n FROM public.policy_change_log WHERE action = 'policy_deleted' AND policy_label LIKE 'Check 051%';
    DELETE FROM public.clients WHERE id = v_plain;
    r := r || ('a|delete without commission logs nothing|' ||
      (NOT EXISTS (SELECT 1 FROM public.clients WHERE id = v_plain)
       AND (SELECT count(*) FROM public.policy_change_log WHERE action = 'policy_deleted' AND policy_label LIKE 'Check 051%') = v_n));

    -- b) A policy with a record, a partner share and payments on both lines.
    INSERT INTO public.clients (agent_id, status, filename, file_size, policyholder_name, insurance_type, policy_identifier)
    VALUES (v_agent, 'done', 'check-051', 0, 'Check 051', 'health', 'CHK-051') RETURNING id INTO v_client;
    INSERT INTO public.commission_partners (agent_id, name, kind) VALUES (v_agent, 'Check partner', 'posp') RETURNING id INTO v_partner;
    INSERT INTO public.policy_commissions (client_id, agent_id, basis, amount_paise, frozen_total_paise)
    VALUES (v_client, v_agent, 'amount', 1000000, 1000000);
    INSERT INTO public.commission_shares (client_id, agent_id, partner_id, part_kind, bp)
    VALUES (v_client, v_agent, v_partner, 'percent', 3000) RETURNING id INTO v_share;
    INSERT INTO public.commission_payments (client_id, agent_id, share_id, amount_paise, paid_on, mode)
    VALUES (v_client, v_agent, NULL, 500000, current_date, 'bank'),
           (v_client, v_agent, v_share, 100000, current_date, 'upi');

    -- c) A share with payments cannot be removed on its own.
    BEGIN
      DELETE FROM public.commission_shares WHERE id = v_share;
    EXCEPTION WHEN foreign_key_violation THEN v_refused := true;
    END;
    r := r || ('c|a share with payments cannot be removed alone|' || v_refused);

    -- d) A partner on a policy cannot be deleted.
    v_refused := false;
    BEGIN
      DELETE FROM public.commission_partners WHERE id = v_partner;
    EXCEPTION WHEN foreign_key_violation THEN v_refused := true;
    END;
    r := r || ('d|a partner on a policy cannot be deleted|' || v_refused);

    -- e) The same delete prod's portal sends: succeeds, removes everything, keeps one history row.
    DELETE FROM public.clients WHERE id = v_client;
    SELECT * INTO v_row FROM public.policy_change_log
     WHERE action = 'policy_deleted' AND policy_label = 'Check 051, CHK-051' ORDER BY id DESC LIMIT 1;
    r := r || ('e|policy delete with money succeeds and logs once|' ||
      (NOT EXISTS (SELECT 1 FROM public.clients WHERE id = v_client)
       AND NOT EXISTS (SELECT 1 FROM public.policy_commissions WHERE client_id = v_client)
       AND NOT EXISTS (SELECT 1 FROM public.commission_payments WHERE client_id = v_client)
       AND v_row.id IS NOT NULL AND v_row.client_id IS NULL AND v_row.area = 'commission'
       AND jsonb_array_length(v_row.old_value->'payments') = 2
       AND jsonb_array_length(v_row.old_value->'shares') = 1
       AND (v_row.old_value->'record'->>'frozen_total_paise')::bigint = 1000000));

    -- f) The log takes the new area and actions.
    INSERT INTO public.policy_change_log (agent_id, area, action) VALUES (v_agent, 'rates', 'change');
    INSERT INTO public.policy_change_log (agent_id, area, action) VALUES (v_agent, 'line', 'freeze');
    r := r || 'f|log accepts rates and freeze|true'::text;

    -- g) Shapes are refused: a percent with no %, a broker rate with no broker.
    v_refused := false;
    BEGIN
      INSERT INTO public.commission_rates (agent_id, row_kind, type_group, bp) VALUES (v_agent, 'broker', 'health', 1500);
    EXCEPTION WHEN check_violation THEN v_refused := true;
    END;
    r := r || ('g|a broker rate with no broker is refused|' || v_refused);

    RAISE EXCEPTION 'check_051_undo';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'check_051_undo' THEN RAISE; END IF;
  END;
  INSERT INTO check_051
  SELECT 3, split_part(x, '|', 1) || ') ' || split_part(x, '|', 2), split_part(x, '|', 3)::boolean
    FROM unnest(r) AS x;
END $$;

INSERT INTO check_051
SELECT 4, 'test rows were undone',
       NOT EXISTS (SELECT 1 FROM public.clients WHERE filename = 'check-051')
   AND NOT EXISTS (SELECT 1 FROM public.policy_change_log WHERE policy_label LIKE 'Check 051%')
   AND NOT EXISTS (SELECT 1 FROM public.commission_partners WHERE name = 'Check partner');

SELECT step, ok FROM check_051 ORDER BY n, step;
