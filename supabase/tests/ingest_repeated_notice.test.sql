-- One transfer announced by several notices of the same bank is one movement, even when one of them
-- has no confirmation number, and a deleted movement does not come back (migration
-- 20261216100000). Run against a LOCAL database only; rolled back. Fictitious data.

BEGIN;

CREATE FUNCTION pg_temp.eq(actual anyelement, expected anyelement, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'FAIL %: expected %, got %', label, expected, actual; END IF;
  RAISE NOTICE 'ok  %', label;
END $$;

-- A notice of a transfer of 1,000 from the bank account to the user's other account. `extra`
-- changes fields; a null in it removes the field.
CREATE FUNCTION pg_temp.notice(p_key text, extra jsonb DEFAULT '{}') RETURNS text LANGUAGE plpgsql AS $$
DECLARE
  v_id uuid;
  ev jsonb := jsonb_strip_nulls('{"bankId":"demo","eventType":"transfer_out","amount":"1000.00","currency":"DOP","occurredOn":"2026-12-08","occurredAt":"16:18","accountLast4":"0025","counterpartyLast4":"4444","counterpartyName":"CLIENTE DEMO"}'::jsonb || extra);
BEGIN
  SELECT r.email_id INTO v_id FROM public.ingestion_receive('eeeeeeeeeeee', p_key, 'alertas@demo-bank.test', 's', now(), 'raw/' || p_key) r;
  RETURN public.ingest_bank_transaction(v_id, jsonb_build_object('status', 'parsed', 'confidence', 0.95, 'parserVersion', 'core-test',
    'bankId', 'demo', 'templateId', 'transfer-out', 'trace', '[]'::jsonb, 'event', ev));
END $$;

CREATE FUNCTION pg_temp.movements() RETURNS bigint LANGUAGE sql AS $$
  SELECT count(*) FROM public.transactions WHERE user_id = '00000000-0000-0000-0000-0000000000e1' $$;
CREATE FUNCTION pg_temp.tx(p_key text) RETURNS uuid LANGUAGE sql AS $$
  SELECT transaction_id FROM public.inbound_emails WHERE dedupe_key = p_key $$;
CREATE FUNCTION pg_temp.balances() RETURNS text LANGUAGE sql AS $$
  SELECT string_agg(current_balance::numeric(12,2)::text, ' ' ORDER BY name) FROM public.accounts
  WHERE user_id = '00000000-0000-0000-0000-0000000000e1' AND name IN ('1 source', '2 destination') $$;
CREATE FUNCTION pg_temp.reset() RETURNS void LANGUAGE sql AS $$
  DELETE FROM public.inbound_emails WHERE user_id = '00000000-0000-0000-0000-0000000000e1';
  DELETE FROM public.transactions WHERE user_id = '00000000-0000-0000-0000-0000000000e1' $$;

INSERT INTO auth.users (id, email) VALUES ('00000000-0000-0000-0000-0000000000e1', 'repeated@test.local');
INSERT INTO public.accounts (id, user_id, name, type, currency, initial_balance, current_balance, last_4_digits) VALUES
  ('e1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000e1', '1 source', 'savings', 'DOP', 20000, 20000, '0025'),
  ('e1000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000e1', '2 destination', 'savings', 'DOP', 0, 0, '4444'),
  ('e1000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-0000000000e1', '3 other', 'savings', 'DOP', 9000, 9000, '0026');
INSERT INTO public.ingestion_addresses (user_id, alias) VALUES ('00000000-0000-0000-0000-0000000000e1', 'eeeeeeeeeeee');

DO $$
DECLARE
  r1 jsonb := '{"reference":"M10-1"}';
  r2 jsonb := '{"reference":"M10-2"}';
  p text[];
  i int;
  kept uuid;
BEGIN
  -- N1. The real case: two notices with the number and one without it, in every order.
  FOREACH p SLICE 1 IN ARRAY ARRAY[['R','R','N'], ['R','N','R'], ['N','R','R']] LOOP
    FOR i IN 1..3 LOOP
      PERFORM pg_temp.notice('n1-' || i, CASE p[i] WHEN 'R' THEN r1 ELSE '{}' END);
    END LOOP;
    PERFORM pg_temp.eq(pg_temp.movements(), 1::bigint, 'N1 ' || array_to_string(p, ',') || ': one movement');
    PERFORM pg_temp.eq(pg_temp.balances(), '19000.00 1000.00', 'N1 ' || array_to_string(p, ',') || ': the money moved once');
    PERFORM pg_temp.eq((SELECT count(DISTINCT transaction_id) || '/' || count(transaction_id) FROM public.inbound_emails WHERE dedupe_key LIKE 'n1-%'),
      '1/3', 'N1 ' || array_to_string(p, ',') || ': the three notices are kept on it');
    PERFORM pg_temp.reset();
  END LOOP;

  -- N2. Two real transfers, equal and in the same minute: their numbers tell them apart, whatever
  -- the order of the notices.
  FOREACH p SLICE 1 IN ARRAY ARRAY[['1','N','2','N'], ['N','N','1','2'], ['1','2','N','N'], ['N','1','N','2']] LOOP
    FOR i IN 1..4 LOOP
      PERFORM pg_temp.notice('n2-' || i, CASE p[i] WHEN '1' THEN r1 WHEN '2' THEN r2 ELSE '{}' END);
    END LOOP;
    PERFORM pg_temp.eq(pg_temp.movements(), 2::bigint, 'N2 ' || array_to_string(p, ',') || ': two movements');
    PERFORM pg_temp.eq(pg_temp.balances(), '18000.00 2000.00', 'N2 ' || array_to_string(p, ',') || ': the money moved twice');
    PERFORM pg_temp.reset();
  END LOOP;

  -- N3. A notice that does not name the source account still matches; another source account, another
  -- destination, minute, day or amount does not.
  PERFORM pg_temp.notice('n3-1', r1);
  PERFORM pg_temp.eq(pg_temp.notice('n3-2', '{"reference":"M10-1","accountLast4":null}'), 'recorded', 'N3 without the source account it is recorded…');
  PERFORM pg_temp.eq(pg_temp.movements(), 1::bigint, 'N3 …as the same movement');
  PERFORM pg_temp.notice('n3-3', '{"accountLast4":"0026"}');
  PERFORM pg_temp.eq(pg_temp.movements(), 2::bigint, 'N3 another source account is another movement');
  PERFORM pg_temp.notice('n3-4', '{"occurredAt":"16:40"}');
  PERFORM pg_temp.eq(pg_temp.movements(), 3::bigint, 'N3 another time is another movement');
  PERFORM pg_temp.notice('n3-5', '{"occurredOn":"2026-12-01"}');
  PERFORM pg_temp.eq(pg_temp.movements(), 4::bigint, 'N3 another day is another movement');
  PERFORM pg_temp.notice('n3-6', '{"amount":"1000.01"}');
  PERFORM pg_temp.eq(pg_temp.movements(), 5::bigint, 'N3 another amount is another movement');
  PERFORM pg_temp.notice('n3-7', '{"counterpartyLast4":"9999"}');
  PERFORM pg_temp.eq(pg_temp.movements(), 6::bigint, 'N3 another destination is another movement');
  PERFORM pg_temp.reset();

  -- N4. Without a time, or with no number on either side, there is no proof: nothing is joined. Two
  -- identical ones without a number are asked about (ingest_ask_before_recording.test.sql, J11).
  PERFORM pg_temp.notice('n4-1', '{"reference":"M10-1","occurredAt":null}');
  PERFORM pg_temp.notice('n4-2', '{"occurredAt":null}');
  PERFORM pg_temp.eq(pg_temp.movements(), 2::bigint, 'N4 without a time they are not joined');
  PERFORM pg_temp.reset();
  PERFORM pg_temp.notice('n4-3');
  PERFORM pg_temp.eq(pg_temp.notice('n4-4'), 'needs_review', 'N4 with no number on either side they are not joined: the second waits');
  PERFORM pg_temp.eq(pg_temp.movements(), 1::bigint, 'N4 and it creates nothing');
  PERFORM pg_temp.reset();

  -- N5. A deleted movement does not come back with another notice of it, with or without the number.
  PERFORM pg_temp.notice('n5-1', r1);
  DELETE FROM public.transactions WHERE id = pg_temp.tx('n5-1');
  PERFORM pg_temp.eq(pg_temp.notice('n5-2', r1), 'ignored', 'N5 the same number after deleting: ignored');
  PERFORM pg_temp.eq(pg_temp.notice('n5-3'), 'ignored', 'N5 without the number after deleting: ignored');
  PERFORM pg_temp.eq((SELECT string_agg(DISTINCT reason_code, ',') FROM public.inbound_emails WHERE dedupe_key IN ('n5-2', 'n5-3')),
    'repeat_of_deleted_movement', 'N5 and it says why');
  PERFORM pg_temp.eq(pg_temp.movements(), 0::bigint, 'N5 nothing is created');
  PERFORM pg_temp.eq(pg_temp.balances(), '20000.00 0.00', 'N5 the balances stay as the person left them');
  -- …but another transfer, with its own number, is recorded.
  PERFORM pg_temp.eq(pg_temp.notice('n5-4', r2), 'recorded', 'N5 another number after deleting is recorded');
  PERFORM pg_temp.eq(pg_temp.movements(), 1::bigint, 'N5 …as its own movement');
  PERFORM pg_temp.reset();

  -- N6. Of two duplicates already recorded the person deletes one: a late notice goes to the other.
  PERFORM pg_temp.notice('n6-1', r1);
  DELETE FROM public.transactions WHERE id = pg_temp.tx('n6-1');
  PERFORM pg_temp.notice('n6-2', '{"occurredAt":"16:40"}');
  UPDATE public.inbound_emails SET event = event || '{"occurredAt":"16:18"}' WHERE dedupe_key = 'n6-2';
  kept := pg_temp.tx('n6-2');
  PERFORM pg_temp.eq(pg_temp.notice('n6-3', r1), 'recorded', 'N6 a late notice is recorded…');
  PERFORM pg_temp.eq(pg_temp.tx('n6-3'), kept, 'N6 …on the movement that was kept');
  PERFORM pg_temp.eq(pg_temp.movements(), 1::bigint, 'N6 and creates nothing');
  PERFORM pg_temp.reset();

  -- N7. Two equal purchases may be two real ones: this rule does not touch them.
  PERFORM pg_temp.notice('n7-1', '{"eventType":"purchase","merchant":"TIENDA","counterpartyLast4":null,"counterpartyName":null,"reference":"A1"}');
  PERFORM pg_temp.notice('n7-2', '{"eventType":"purchase","merchant":"TIENDA","counterpartyLast4":null,"counterpartyName":null}');
  PERFORM pg_temp.eq(pg_temp.movements(), 2::bigint, 'N7 two equal purchases stay two');
  PERFORM pg_temp.reset();

  -- N8. A transfer to somebody else, not to an own account, follows the same rule.
  PERFORM pg_temp.notice('n8-1', '{"reference":"M10-8","counterpartyLast4":"7777"}');
  PERFORM pg_temp.notice('n8-2', '{"counterpartyLast4":"7777"}');
  PERFORM pg_temp.eq(pg_temp.movements(), 1::bigint, 'N8 a third-party transfer announced twice is one movement');

  PERFORM pg_temp.eq((SELECT count(*) FROM public.account_balance_check() c JOIN public.accounts a ON a.id = c.account_id
    WHERE a.user_id = '00000000-0000-0000-0000-0000000000e1' AND abs(c.difference) > 0.005), 0::bigint, 'balances match the history');
END $$;

ROLLBACK;
