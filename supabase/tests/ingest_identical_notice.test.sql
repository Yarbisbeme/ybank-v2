-- A notice with neither number nor time, identical to one already recorded, is asked about instead
-- of recorded (doc 06 §5.11, scenarios I1-I10, migration 20261216300000). Run against a LOCAL
-- database only; rolled back. Fictitious data.

BEGIN;

CREATE FUNCTION pg_temp.eq(actual anyelement, expected anyelement, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'FAIL %: expected %, got %', label, expected, actual; END IF;
  RAISE NOTICE 'ok  %', label;
END $$;

INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-0000-0000-0000000000d1', 'identical@test.local'),
  ('00000000-0000-0000-0000-0000000000d2', 'identical-other@test.local');
INSERT INTO public.accounts (id, user_id, name, type, currency, initial_balance, current_balance, last_4_digits) VALUES
  ('d1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000d1', '1 cash', 'cash', 'DOP', 9000, 9000, NULL),
  ('d1000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000d1', '2 bank', 'savings', 'DOP', 5000, 5000, '2222'),
  ('d2000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000d2', '2 bank', 'savings', 'DOP', 5000, 5000, '2222');
INSERT INTO public.ingestion_addresses (user_id, alias) VALUES
  ('00000000-0000-0000-0000-0000000000d1', 'dddddddddddd'),
  ('00000000-0000-0000-0000-0000000000d2', 'dddddddddd22');

CREATE FUNCTION pg_temp.login() RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000d1","role":"authenticated"}', true),
         set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d1', true) $$;

-- A cash deposit at a branch: the bank says the amount, the day, the branch and the account.
CREATE FUNCTION pg_temp.notice(p_key text, extra jsonb DEFAULT '{}', p_alias text DEFAULT 'dddddddddddd') RETURNS text LANGUAGE plpgsql AS $$
DECLARE
  v_id uuid;
  v_status text;
  ev jsonb := jsonb_strip_nulls('{"bankId":"demo","eventType":"transfer_in","amount":"1000.00","currency":"DOP","occurredOn":"2026-12-08","accountLast4":"2222","merchant":"Depósito en sucursal · OFICINA DEMO"}'::jsonb || extra);
BEGIN
  SELECT r.email_id INTO v_id FROM public.ingestion_receive(p_alias, p_key, 'alertas@demo-bank.test', 's', now(), 'raw/' || p_key) r;
  v_status := public.ingest_bank_transaction(v_id, jsonb_build_object('status', 'parsed', 'confidence', 0.95, 'parserVersion', 'core-test',
    'bankId', 'demo', 'templateId', 'branch-deposit', 'trace', '[]'::jsonb, 'event', ev, 'bodyText', 'texto'));
  PERFORM pg_temp.login();
  RETURN v_status;
END $$;

CREATE FUNCTION pg_temp.byhand(p jsonb DEFAULT '{}') RETURNS uuid LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_temp.login();
  RETURN public.save_transaction('{"type":"transfer","account_id":"d1000000-0000-0000-0000-000000000001","transfer_to_account_id":"d1000000-0000-0000-0000-000000000002","amount":1000,"date":"2026-12-08","description":"a mano","payment_method":"cash"}'::jsonb || p);
END $$;

CREATE FUNCTION pg_temp.movements() RETURNS bigint LANGUAGE sql AS $$ SELECT count(*) FROM public.transactions WHERE user_id = '00000000-0000-0000-0000-0000000000d1' $$;
CREATE FUNCTION pg_temp.balances() RETURNS text LANGUAGE sql AS $$
  SELECT string_agg(current_balance::numeric(12,2)::text, ' ' ORDER BY name) FROM public.accounts WHERE user_id = '00000000-0000-0000-0000-0000000000d1' AND name IN ('1 cash', '2 bank') $$;
CREATE FUNCTION pg_temp.mail(p_key text) RETURNS uuid LANGUAGE sql AS $$ SELECT id FROM public.inbound_emails WHERE dedupe_key = p_key $$;
CREATE FUNCTION pg_temp.tx(p_key text) RETURNS uuid LANGUAGE sql AS $$ SELECT transaction_id FROM public.inbound_emails WHERE dedupe_key = p_key $$;
CREATE FUNCTION pg_temp.offered(p_key text) RETURNS uuid[] LANGUAGE sql AS $$ SELECT coalesce(array_agg(m.transaction_id), '{}') FROM public.inbox_matches(pg_temp.mail(p_key)) m $$;
CREATE FUNCTION pg_temp.reset() RETURNS void LANGUAGE sql AS $$
  DELETE FROM public.inbound_emails WHERE user_id = '00000000-0000-0000-0000-0000000000d1';
  DELETE FROM public.transactions WHERE user_id = '00000000-0000-0000-0000-0000000000d1' $$;

DO $$
DECLARE t uuid; t2 uuid; v_detail text;
BEGIN
  -- I1. The real case: written by hand, and the bank sends the same notice twice.
  t := pg_temp.byhand();
  PERFORM pg_temp.eq(pg_temp.notice('i1-1'), 'recorded', 'I1 the first notice joins the one by hand');
  PERFORM pg_temp.eq(pg_temp.notice('i1-2'), 'needs_review', 'I1 the identical one waits in the Buzón');
  PERFORM pg_temp.eq((SELECT reason_code FROM public.inbound_emails WHERE dedupe_key = 'i1-2'), 'identical_notice', 'I1 and says why');
  PERFORM pg_temp.eq(pg_temp.movements(), 1::bigint, 'I1 nothing is created');
  PERFORM pg_temp.eq(pg_temp.balances(), '8000.00 6000.00', 'I1 the money moved once');
  PERFORM pg_temp.eq(pg_temp.offered('i1-2'), ARRAY[t], 'I1 the Buzón offers the movement');

  -- I2. "Yes, it is the same", and Undo.
  PERFORM public.link_inbound_email(pg_temp.mail('i1-2'), t);
  PERFORM pg_temp.eq(pg_temp.tx('i1-2'), t, 'I2 yes: it joins that movement');
  PERFORM pg_temp.eq(pg_temp.balances(), '8000.00 6000.00', 'I2 and no balance changes');
  PERFORM public.unlink_inbound_email(pg_temp.mail('i1-2'));
  PERFORM pg_temp.eq((SELECT status || ' ' || reason_code FROM public.inbound_emails WHERE dedupe_key = 'i1-2'), 'needs_review identical_notice', 'I2 Undo: it waits again');

  -- I3. "No, it is another one": recorded apart; confirming without having been asked is refused.
  BEGIN
    PERFORM public.confirm_inbound_email(pg_temp.mail('i1-2'), '{"type":"income","account_id":"d1000000-0000-0000-0000-000000000002","amount":1000,"date":"2026-12-08","description":"otro"}', true);
    RAISE EXCEPTION 'FAIL I3: it did not ask';
  EXCEPTION WHEN unique_violation THEN
    GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL;
    PERFORM pg_temp.eq(v_detail::jsonb->>'code', 'ybank.already_recorded', 'I3 confirming looks first');
  END;
  t2 := public.confirm_inbound_email(pg_temp.mail('i1-2'), '{"type":"income","account_id":"d1000000-0000-0000-0000-000000000002","amount":1000,"date":"2026-12-08","description":"otro"}', false);
  PERFORM pg_temp.eq(pg_temp.movements(), 2::bigint, 'I3 no: it is recorded apart');
  PERFORM pg_temp.eq(pg_temp.balances(), '8000.00 7000.00', 'I3 and that money counts');
  -- I4. A third identical one offers both.
  PERFORM pg_temp.eq(pg_temp.notice('i4'), 'needs_review', 'I4 a third identical one waits too');
  PERFORM pg_temp.eq(cardinality(pg_temp.offered('i4')), 2, 'I4 and offers both');
  PERFORM pg_temp.reset();

  -- I5. Nothing by hand: the first is recorded as income, the second is asked about.
  PERFORM pg_temp.eq(pg_temp.notice('i5-1'), 'recorded', 'I5 the first is recorded on its own');
  PERFORM pg_temp.eq(pg_temp.notice('i5-2'), 'needs_review', 'I5 the identical one waits');
  PERFORM pg_temp.eq(pg_temp.offered('i5-2'), ARRAY[pg_temp.tx('i5-1')], 'I5 and offers it');
  PERFORM pg_temp.eq(pg_temp.balances(), '9000.00 6000.00', 'I5 the money counts once');
  PERFORM pg_temp.reset();

  -- I6. Two real deposits, both written by hand: each notice takes its own, nobody is asked.
  PERFORM pg_temp.byhand(); PERFORM pg_temp.byhand();
  PERFORM pg_temp.notice('i6-1');
  PERFORM pg_temp.eq(pg_temp.notice('i6-2'), 'recorded', 'I6 the second notice joins the second by hand');
  PERFORM pg_temp.eq(pg_temp.tx('i6-1') <> pg_temp.tx('i6-2'), true, 'I6 each notice on its own movement');
  PERFORM pg_temp.eq(pg_temp.movements(), 2::bigint, 'I6 two movements');
  PERFORM pg_temp.reset();

  -- I7. Anything that tells them apart: recorded, as before.
  PERFORM pg_temp.notice('i7-1');
  PERFORM pg_temp.eq(pg_temp.notice('i7-2', '{"occurredOn":"2026-12-09"}'), 'recorded', 'I7 another day');
  PERFORM pg_temp.eq(pg_temp.notice('i7-3', '{"amount":"1000.01"}'), 'recorded', 'I7 another amount');
  PERFORM pg_temp.eq(pg_temp.notice('i7-4', '{"merchant":"Depósito en sucursal · OTRA OFICINA"}'), 'recorded', 'I7 another branch');
  PERFORM pg_temp.eq(pg_temp.notice('i7-5', '{"reference":"A1"}'), 'recorded', 'I7 with a number');
  PERFORM pg_temp.eq(pg_temp.notice('i7-6', '{"reference":"A2"}'), 'recorded', 'I7 with another number');
  PERFORM pg_temp.eq(pg_temp.notice('i7-7', '{"occurredAt":"10:15"}'), 'recorded', 'I7 with a time');
  PERFORM pg_temp.eq(pg_temp.notice('i7-8', '{"occurredAt":"10:40"}'), 'recorded', 'I7 with another time');
  PERFORM pg_temp.eq(pg_temp.movements(), 8::bigint, 'I7 eight movements');
  PERFORM pg_temp.reset();

  -- I8. The person deleted the movement: the repeated notice does not bring it back.
  PERFORM pg_temp.notice('i8-1');
  DELETE FROM public.transactions WHERE id = pg_temp.tx('i8-1');
  PERFORM pg_temp.eq(pg_temp.notice('i8-2'), 'needs_review', 'I8 after deleting, the identical one waits');
  PERFORM pg_temp.eq(pg_temp.balances(), '9000.00 5000.00', 'I8 the balances stay as the person left them');
  PERFORM pg_temp.eq(cardinality(pg_temp.offered('i8-2')), 0, 'I8 there is nothing to offer');
  PERFORM pg_temp.reset();

  -- I9. Two equal purchases the same day, with nothing to tell them apart: asked, not decided.
  PERFORM pg_temp.notice('i9-1', '{"eventType":"purchase","merchant":"CAFETERIA DEMO"}');
  PERFORM pg_temp.eq(pg_temp.notice('i9-2', '{"eventType":"purchase","merchant":"CAFETERIA DEMO"}'), 'needs_review', 'I9 an equal purchase waits');
  PERFORM pg_temp.eq(pg_temp.offered('i9-2'), ARRAY[pg_temp.tx('i9-1')], 'I9 and offers the first');
  PERFORM pg_temp.reset();

  -- I10. Another person's identical notice says nothing about this one.
  PERFORM pg_temp.notice('i10-1', '{}', 'dddddddddd22');
  PERFORM pg_temp.eq(pg_temp.notice('i10-2'), 'recorded', 'I10 another person: recorded');

  PERFORM pg_temp.eq((SELECT count(*) FROM public.accounts a JOIN public.account_balance_check() c ON c.account_id = a.id
    WHERE a.user_id = '00000000-0000-0000-0000-0000000000d1' AND abs(c.difference) > 0.005), 0::bigint, 'balances match the history');
END $$;

ROLLBACK;
