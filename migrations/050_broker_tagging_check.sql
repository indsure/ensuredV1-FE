-- After 050 (and the seed). Changes nothing: the trigger tests run inside a block that is undone
-- at its end. Expect every row of the last result to say ok = true.
DROP TABLE IF EXISTS pg_temp.check_050;
CREATE TEMP TABLE check_050 (n int, step text, ok boolean);

-- The three server-only tables: RLS on, and no reading for anon or signed-in browsers.
INSERT INTO check_050
SELECT 1, c.relname || ' is server-only',
       c.relrowsecurity
       AND NOT has_table_privilege('anon', c.oid, 'SELECT')
       AND NOT has_table_privilege('authenticated', c.oid, 'SELECT')
       AND NOT has_table_privilege('authenticated', c.oid, 'INSERT')
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE n.nspname = 'public' AND c.relname IN ('brokers', 'agent_broker_pins', 'policy_change_log');

INSERT INTO check_050
SELECT 2, 'clients has the 4 broker columns', count(*) = 4
  FROM information_schema.columns
 WHERE table_schema = 'public' AND table_name = 'clients'
   AND column_name IN ('sold_via', 'broker_id', 'broker_other_name', 'broker_ref');

INSERT INTO check_050
SELECT 3, 'IRDAI brokers loaded (' || count(*) || ')', count(*) > 700 FROM public.brokers WHERE source = 'irdai';

DO $$
DECLARE
  v_agent uuid := (SELECT id FROM public.agents LIMIT 1);
  v_broker uuid;
  v_client uuid;
  v_ops uuid := gen_random_uuid();
  v_bulk uuid := gen_random_uuid();
  v_n int;
  v_row record;
  v_refused boolean := false;
  r text[] := '{}';
BEGIN
  BEGIN
    INSERT INTO public.brokers (name, source) VALUES ('Check 050 broker', 'ops') RETURNING id INTO v_broker;

    -- a) An insert shaped like today's prod server (no broker) logs nothing.
    INSERT INTO public.clients (agent_id, status, filename, file_size, policyholder_name, insurance_type)
    VALUES (v_agent, 'done', 'check-050', 0, 'Check 050', 'health') RETURNING id INTO v_client;
    SELECT count(*) INTO v_n FROM public.policy_change_log WHERE client_id = v_client;
    r := r || ('a|insert without a broker logs nothing|' || (v_n = 0));

    -- b) An update that does not touch the broker columns logs nothing.
    UPDATE public.clients SET agent_notes = 'check' WHERE id = v_client;
    SELECT count(*) INTO v_n FROM public.policy_change_log WHERE client_id = v_client;
    r := r || ('b|other edits log nothing|' || (v_n = 0));

    -- c) Setting a broker with no settings: one row, the policy's own advisor, action set.
    UPDATE public.clients SET sold_via = 'broker', broker_id = v_broker, broker_ref = 'REF-1' WHERE id = v_client;
    SELECT * INTO v_row FROM public.policy_change_log WHERE client_id = v_client ORDER BY id DESC LIMIT 1;
    r := r || ('c|first broker logged as the advisor|' ||
      (v_row.action = 'set' AND v_row.actor_kind = 'advisor' AND v_row.actor_id = v_agent
       AND v_row.old_value->>'sold_via' IS NULL AND v_row.new_value->>'broker_id' = v_broker::text
       AND v_row.policy_label = 'Check 050' AND v_row.bulk_id IS NULL));

    -- d) With the server's settings (Ops, bulk): kind, id and bulk id are recorded.
    PERFORM set_config('indsure.actor_kind', 'ops', true);
    PERFORM set_config('indsure.actor_id', v_ops::text, true);
    PERFORM set_config('indsure.bulk_id', v_bulk::text, true);
    UPDATE public.clients SET sold_via = 'direct', broker_id = NULL, broker_ref = NULL WHERE id = v_client;
    SELECT * INTO v_row FROM public.policy_change_log WHERE client_id = v_client ORDER BY id DESC LIMIT 1;
    r := r || ('d|settings recorded (ops, bulk)|' ||
      (v_row.action = 'change' AND v_row.actor_kind = 'ops' AND v_row.actor_id = v_ops AND v_row.bulk_id = v_bulk
       AND v_row.old_value->>'sold_via' = 'broker'));

    -- e) A used setting reads '' on a pooled connection: the write still works, as the advisor.
    PERFORM set_config('indsure.actor_kind', '', true);
    PERFORM set_config('indsure.actor_id', '', true);
    PERFORM set_config('indsure.bulk_id', '', true);
    UPDATE public.clients SET sold_via = 'other', broker_other_name = 'Raksha Services' WHERE id = v_client;
    SELECT * INTO v_row FROM public.policy_change_log WHERE client_id = v_client ORDER BY id DESC LIMIT 1;
    r := r || ('e|empty settings fall back to the advisor|' ||
      (v_row.actor_kind = 'advisor' AND v_row.actor_id = v_agent AND v_row.bulk_id IS NULL
       AND v_row.new_value->>'broker_other_name' = 'Raksha Services'));

    -- f) Back to Not set: action remove.
    UPDATE public.clients SET sold_via = NULL, broker_other_name = NULL WHERE id = v_client;
    SELECT * INTO v_row FROM public.policy_change_log WHERE client_id = v_client ORDER BY id DESC LIMIT 1;
    r := r || ('f|clearing logs remove|' || (v_row.action = 'remove'));

    -- g) A broken shape is refused (broker without a broker id).
    BEGIN
      UPDATE public.clients SET sold_via = 'broker' WHERE id = v_client;
    EXCEPTION WHEN check_violation THEN v_refused := true;
    END;
    r := r || ('g|broker without a broker id is refused|' || v_refused);

    -- h) An insert that sends a broker logs once.
    INSERT INTO public.clients (agent_id, status, filename, file_size, policyholder_name, insurance_type, sold_via)
    VALUES (v_agent, 'done', 'check-050', 0, 'Check 050 b', 'motor', 'direct') RETURNING id INTO v_client;
    SELECT count(*) INTO v_n FROM public.policy_change_log WHERE client_id = v_client AND action = 'set';
    r := r || ('h|insert with a broker logs once|' || (v_n = 1));

    RAISE EXCEPTION 'check_050_undo';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'check_050_undo' THEN RAISE; END IF;
  END;
  INSERT INTO check_050
  SELECT 4, split_part(x, '|', 1) || ') ' || split_part(x, '|', 2), split_part(x, '|', 3)::boolean
    FROM unnest(r) AS x;
END $$;

-- Nothing from the trigger tests was kept.
INSERT INTO check_050
SELECT 5, 'test rows were undone', NOT EXISTS (SELECT 1 FROM public.clients WHERE filename = 'check-050')
   AND NOT EXISTS (SELECT 1 FROM public.brokers WHERE name = 'Check 050 broker');

SELECT step, ok FROM check_050 ORDER BY n, step;
