-- After 053. Changes nothing: the tests run inside a block that is undone at its end.
-- Expect every row of the last result to say ok = true.
DROP TABLE IF EXISTS pg_temp.check_053;
CREATE TEMP TABLE check_053 (n int, step text, ok boolean);

INSERT INTO check_053
SELECT 1, 'nine new columns exist', count(*) = 9
  FROM information_schema.columns
 WHERE table_schema = 'public' AND (table_name, column_name) IN (
   ('brokers', 'agent_id'), ('agent_broker_pins', 'starred'), ('agent_broker_pins', 'contact_name'),
   ('agent_broker_pins', 'contact_phone'), ('agent_broker_pins', 'archived_at'),
   ('commission_partners', 'usual_bp'), ('policy_commissions', 'pct_typed_at'),
   ('policy_commissions', 'pct_typed_for'), ('policy_commissions', 'last_save_key'));
INSERT INTO check_053
SELECT 1, 'money is late after 60 days unless changed', column_default = '60'
  FROM information_schema.columns
 WHERE table_schema = 'public' AND table_name = 'commission_settings' AND column_name = 'expected_days';
INSERT INTO check_053
SELECT 1, 'browsers still cannot read brokers or contacts',
       NOT has_table_privilege('authenticated', 'public.brokers', 'SELECT')
   AND NOT has_table_privilege('anon', 'public.brokers', 'SELECT')
   AND NOT has_table_privilege('authenticated', 'public.agent_broker_pins', 'SELECT');
INSERT INTO check_053
SELECT 1, 'every broker in the list today is still a shared one', count(*) = 0 FROM public.brokers WHERE agent_id IS NOT NULL;
-- False with 0 means 050_broker_seed.sql was never run: advisors would search an empty list.
INSERT INTO check_053
SELECT 0, 'IRDAI brokers loaded (' || count(*) || ')', count(*) > 700 FROM public.brokers WHERE source = 'irdai' AND active;

DO $$
DECLARE
  v_agent uuid := (SELECT id FROM public.agents ORDER BY id LIMIT 1);
  v_other uuid := gen_random_uuid();
  v_mine uuid;
  v_theirs uuid;
  v_shared uuid;
  v_client uuid;
  v_n int;
  v_row record;
  v_refused boolean := false;
  r text[] := '{}';
BEGIN
  BEGIN
    -- a) A policy saved the way indsure.in saves it, with no broker columns: added, edited, deleted, nothing logged.
    INSERT INTO public.clients (agent_id, status, filename, file_size, policyholder_name, insurance_type)
    VALUES (v_agent, 'done', 'check-053', 0, 'Check 053 plain', 'health') RETURNING id INTO v_client;
    UPDATE public.clients SET policyholder_name = 'Check 053 plain 2' WHERE id = v_client;
    SELECT count(*) INTO v_n FROM public.policy_change_log WHERE client_id = v_client;
    DELETE FROM public.clients WHERE id = v_client;
    r := r || ('a|a policy without a broker saves as before|' || (v_n = 0 AND NOT EXISTS (SELECT 1 FROM public.clients WHERE id = v_client)));

    INSERT INTO public.brokers (name, source) VALUES ('Check 053 Shared Broker', 'ops') RETURNING id INTO v_shared;
    INSERT INTO public.brokers (name, source, agent_id) VALUES ('Check 053 My Broker', 'advisor', v_agent) RETURNING id INTO v_mine;
    INSERT INTO public.brokers (name, source, agent_id) VALUES ('Check 053 Their Broker', 'advisor', v_other) RETURNING id INTO v_theirs;

    -- b) A shared broker, then the advisor's own: both accepted, and the history keeps the name.
    INSERT INTO public.clients (agent_id, status, filename, file_size, policyholder_name, insurance_type, sold_via, broker_id)
    VALUES (v_agent, 'done', 'check-053', 0, 'Check 053', 'health', 'broker', v_shared) RETURNING id INTO v_client;
    UPDATE public.clients SET broker_id = v_mine WHERE id = v_client;
    SELECT * INTO v_row FROM public.policy_change_log WHERE client_id = v_client ORDER BY id DESC LIMIT 1;
    r := r || ('b|own broker accepted, name kept in history|' ||
      ((SELECT broker_id FROM public.clients WHERE id = v_client) = v_mine AND v_row.new_value->>'broker_name' = 'Check 053 My Broker'));

    -- c) Another advisor's broker is refused, on a change and on a new policy.
    BEGIN
      UPDATE public.clients SET broker_id = v_theirs WHERE id = v_client;
    EXCEPTION WHEN foreign_key_violation THEN v_refused := true;
    END;
    r := r || ('c|another advisor''s broker refused on a change|' || v_refused);
    v_refused := false;
    BEGIN
      INSERT INTO public.clients (agent_id, status, filename, file_size, insurance_type, sold_via, broker_id)
      VALUES (v_agent, 'done', 'check-053', 0, 'health', 'broker', v_theirs);
    EXCEPTION WHEN foreign_key_violation THEN v_refused := true;
    END;
    r := r || ('c|another advisor''s broker refused on a new policy|' || v_refused);

    -- d) A private broker cannot be saved as a shared one, and one name is kept once.
    v_refused := false;
    BEGIN
      INSERT INTO public.brokers (name, source, agent_id) VALUES ('Check 053 leak', 'advisor', NULL);
    EXCEPTION WHEN check_violation THEN v_refused := true;
    END;
    r := r || ('d|a private broker needs its advisor|' || v_refused);
    v_refused := false;
    BEGIN
      INSERT INTO public.brokers (name, source, agent_id) VALUES ('check 053  MYBROKER', 'advisor', v_agent);
    EXCEPTION WHEN unique_violation THEN v_refused := true;
    END;
    r := r || ('d|the same name twice is refused|' || v_refused);

    RAISE EXCEPTION 'check_053_undo';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'check_053_undo' THEN RAISE; END IF;
  END;
  INSERT INTO check_053
  SELECT 2, split_part(x, '|', 1) || ') ' || split_part(x, '|', 2), split_part(x, '|', 3)::boolean FROM unnest(r) AS x;
END $$;

INSERT INTO check_053
SELECT 3, 'test rows were undone',
       NOT EXISTS (SELECT 1 FROM public.clients WHERE filename = 'check-053')
   AND NOT EXISTS (SELECT 1 FROM public.brokers WHERE name ILIKE 'check 053%');

SELECT step, ok FROM check_053 ORDER BY n, step;
