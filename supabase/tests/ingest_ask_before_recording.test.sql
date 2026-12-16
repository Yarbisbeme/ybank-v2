-- A notice that looks like a movement already there is asked about before another one is recorded,
-- and a card payment is one movement whoever tells of it (doc 06 §5.12, scenarios J1-J12, migration
-- 20261216400000). Run against a LOCAL database only; rolled back. Fictitious data.

BEGIN;

CREATE FUNCTION pg_temp.eq(actual anyelement, expected anyelement, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'FAIL %: expected %, got %', label, expected, actual; END IF;
  RAISE NOTICE 'ok  %', label;
END $$;

INSERT INTO auth.users (id, email) VALUES ('00000000-0000-0000-0000-0000000000c9', 'ask@test.local');
INSERT INTO public.accounts (id, user_id, name, type, currency, credit_limit, initial_balance, current_balance, last_4_digits) VALUES
  ('c9000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000c9', '1 bank', 'savings', 'DOP', NULL, 50000, 50000, '1111'),
  ('c9000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000c9', '2 other', 'savings', 'DOP', NULL, 0, 0, '2222'),
  ('c9000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-0000000000c9', '3 card', 'credit_card', 'DOP', 50000, -5000, -5000, '3333');
INSERT INTO public.ingestion_addresses (user_id, alias) VALUES ('00000000-0000-0000-0000-0000000000c9', 'c9c9c9c9c9c9');

CREATE FUNCTION pg_temp.login() RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c9","role":"authenticated"}', true),
         set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000c9', true) $$;
CREATE FUNCTION pg_temp.notice(p_key text, extra jsonb) RETURNS text LANGUAGE plpgsql AS $$
DECLARE
  v_id uuid;
  ev jsonb := jsonb_strip_nulls('{"bankId":"demo","amount":"350.00","currency":"DOP","occurredOn":"2026-12-08","occurredAt":"10:10","accountLast4":"1111"}'::jsonb || extra);
BEGIN
  SELECT r.email_id INTO v_id FROM public.ingestion_receive('c9c9c9c9c9c9', p_key, 'alertas@demo-bank.test', 's', now(), 'raw/' || p_key) r;
  PERFORM public.ingest_bank_transaction(v_id, jsonb_build_object('status', 'parsed', 'confidence', 0.95, 'parserVersion', 'core-test',
    'bankId', ev->>'bankId', 'templateId', 't', 'trace', '[]'::jsonb, 'event', ev, 'bodyText', 'texto'));
  PERFORM pg_temp.login();
  RETURN (SELECT e.status || coalesce(' ' || e.reason_code, '') FROM public.inbound_emails e WHERE e.id = v_id);
END $$;
CREATE FUNCTION pg_temp.byhand(p jsonb DEFAULT '{}') RETURNS uuid LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_temp.login();
  RETURN public.save_transaction('{"type":"expense","account_id":"c9000000-0000-0000-0000-000000000001","amount":350,"date":"2026-12-07","description":"a mano"}'::jsonb || p);
END $$;
CREATE FUNCTION pg_temp.movements() RETURNS bigint LANGUAGE sql AS $$ SELECT count(*) FROM public.transactions WHERE user_id = '00000000-0000-0000-0000-0000000000c9' $$;
CREATE FUNCTION pg_temp.balances() RETURNS text LANGUAGE sql AS $$
  SELECT string_agg(current_balance::numeric(12,2)::text, ' ' ORDER BY name) FROM public.accounts
  WHERE user_id = '00000000-0000-0000-0000-0000000000c9' AND name IN ('1 bank', '3 card') $$;
-- The card alone: what leaves the bank may carry the DGII tax.
CREATE FUNCTION pg_temp.debt() RETURNS text LANGUAGE sql AS $$ SELECT current_balance::numeric(12,2)::text FROM public.accounts WHERE id = 'c9000000-0000-0000-0000-000000000003' $$;
CREATE FUNCTION pg_temp.mail(p_key text) RETURNS uuid LANGUAGE sql AS $$ SELECT id FROM public.inbound_emails WHERE dedupe_key = p_key $$;
CREATE FUNCTION pg_temp.tx(p_key text) RETURNS uuid LANGUAGE sql AS $$ SELECT transaction_id FROM public.inbound_emails WHERE dedupe_key = p_key $$;
CREATE FUNCTION pg_temp.offered(p_key text) RETURNS uuid[] LANGUAGE sql AS $$ SELECT coalesce(array_agg(m.transaction_id), '{}') FROM public.inbox_matches(pg_temp.mail(p_key)) m $$;
CREATE FUNCTION pg_temp.reset() RETURNS void LANGUAGE sql AS $$
  DELETE FROM public.inbound_emails WHERE user_id = '00000000-0000-0000-0000-0000000000c9';
  DELETE FROM public.transactions WHERE user_id = '00000000-0000-0000-0000-0000000000c9' $$;

DO $$
DECLARE
  t uuid; k text; before text; r record;
  buy jsonb := '{"eventType":"purchase","merchant":"TIENDA DEMO"}';
  from_bank jsonb := '{"eventType":"card_payment","accountLast4":"1111","counterpartyLast4":"3333"}';
  from_card jsonb := '{"eventType":"card_payment","accountLast4":"3333","counterpartyLast4":"1111","bankId":"issuer"}';
  by_hand_payment jsonb := '{"type":"transfer","transfer_to_account_id":"c9000000-0000-0000-0000-000000000003","payment_method":"transfer"}';
BEGIN
  -- J1. Written by hand, then its notice: every kind waits and offers it, and no money moves.
  FOR r IN SELECT * FROM (VALUES
    ('purchase', '{}'::jsonb, buy),
    ('fee', '{}', '{"eventType":"fee"}'),
    ('bill', '{}', '{"eventType":"bill_payment","merchant":"LUZ DEMO"}'),
    ('withdrawal', '{}', '{"eventType":"cash_withdrawal"}'),
    ('income', '{"type":"income"}', '{"eventType":"transfer_in"}'),
    ('refund', '{"type":"income"}', '{"eventType":"reversal"}'),
    ('third party', '{"type":"transfer","payment_method":"transfer"}', '{"eventType":"transfer_out","counterpartyName":"PEDRO DEMO","counterpartyLast4":"9999"}'))
    AS x(label, hand, ev) LOOP
    t := pg_temp.byhand(r.hand);
    k := pg_temp.balances();
    PERFORM pg_temp.eq(pg_temp.notice('j1', r.ev), 'needs_review alike_movement', 'J1 ' || r.label || ': it waits');
    PERFORM pg_temp.eq(pg_temp.offered('j1'), ARRAY[t], 'J1 ' || r.label || ': and offers the one by hand');
    PERFORM public.link_inbound_email(pg_temp.mail('j1'), t);
    PERFORM pg_temp.eq(pg_temp.movements() || ' ' || pg_temp.balances(), '1 ' || k, 'J1 ' || r.label || ': joined, one movement and the same balances');
    PERFORM pg_temp.reset();
  END LOOP;

  -- J2. "No, it is another one": recorded apart.
  t := pg_temp.byhand();
  PERFORM pg_temp.notice('j2', buy);
  PERFORM public.confirm_inbound_email(pg_temp.mail('j2'), '{"type":"expense","account_id":"c9000000-0000-0000-0000-000000000001","amount":350,"date":"2026-12-08","description":"otro"}', false);
  PERFORM pg_temp.eq(pg_temp.movements() || ' ' || pg_temp.balances(), '2 49300.00 -5000.00', 'J2 another one: both count');
  -- J3. Both have a notice or an owner's word now: a third purchase matches the one still by hand.
  PERFORM pg_temp.eq(pg_temp.notice('j3', buy || '{"occurredAt":"18:00"}'), 'needs_review alike_movement', 'J3 the one by hand still has no notice: asked again');
  PERFORM pg_temp.eq(pg_temp.offered('j3'), ARRAY[t], 'J3 and only that one is offered');
  PERFORM public.link_inbound_email(pg_temp.mail('j3'), t);
  PERFORM pg_temp.eq(pg_temp.notice('j3-2', buy || '{"occurredAt":"19:00"}'), 'recorded', 'J3 with every movement taken, the next is recorded');
  PERFORM pg_temp.reset();

  -- J4. Nothing alike: recorded on its own, as before.
  PERFORM pg_temp.byhand('{"amount":351}');
  PERFORM pg_temp.eq(pg_temp.notice('j4-1', buy), 'recorded', 'J4 another amount');
  PERFORM pg_temp.reset();
  PERFORM pg_temp.byhand('{"date":"2026-12-04"}');
  PERFORM pg_temp.eq(pg_temp.notice('j4-2', buy), 'recorded', 'J4 four days before');
  PERFORM pg_temp.reset();
  PERFORM pg_temp.byhand('{"account_id":"c9000000-0000-0000-0000-000000000002"}');
  PERFORM pg_temp.eq(pg_temp.notice('j4-3', buy), 'recorded', 'J4 another account');
  PERFORM pg_temp.reset();
  PERFORM pg_temp.byhand('{"type":"income"}');
  PERFORM pg_temp.eq(pg_temp.notice('j4-4', buy), 'recorded', 'J4 money that came in is not a purchase');
  PERFORM pg_temp.reset();

  -- J5. A transfer between the person's accounts is not a purchase, nor a transfer to another account.
  PERFORM pg_temp.byhand('{"type":"transfer","transfer_to_account_id":"c9000000-0000-0000-0000-000000000002","payment_method":"transfer"}');
  PERFORM pg_temp.eq(pg_temp.notice('j5-1', buy), 'recorded', 'J5 a purchase is not that transfer');
  PERFORM pg_temp.eq(pg_temp.notice('j5-2', from_bank), 'recorded', 'J5 a card payment is not that transfer');
  PERFORM pg_temp.eq(pg_temp.movements(), 3::bigint, 'J5 three movements');
  PERFORM pg_temp.reset();

  -- J6. A transfer between own accounts by hand still joins on its own.
  t := pg_temp.byhand('{"type":"transfer","transfer_to_account_id":"c9000000-0000-0000-0000-000000000002","payment_method":"transfer"}');
  PERFORM pg_temp.eq(pg_temp.notice('j6', '{"eventType":"transfer_out","counterpartyLast4":"2222"}'), 'recorded paired_with_existing_movement', 'J6 joined without asking');
  PERFORM pg_temp.reset();

  -- J7. A card payment by hand, then its notice from either side: one movement, nobody is asked.
  FOREACH k IN ARRAY ARRAY['bank', 'card'] LOOP
    t := pg_temp.byhand(by_hand_payment);
    before := pg_temp.balances();
    PERFORM pg_temp.eq(pg_temp.notice('j7', CASE k WHEN 'bank' THEN from_bank ELSE from_card END), 'recorded paired_with_existing_movement', 'J7 notice from the ' || k || ': joined');
    PERFORM pg_temp.eq(pg_temp.tx('j7'), t, 'J7 ' || k || ': to the one by hand');
    PERFORM pg_temp.eq(pg_temp.movements() || ' ' || pg_temp.balances(), '1 ' || before, 'J7 ' || k || ': no balance changes');
    PERFORM pg_temp.reset();
  END LOOP;

  -- J8. Both banks tell of the payment, in either order: one movement.
  PERFORM pg_temp.notice('j8-1', from_bank);
  PERFORM pg_temp.eq(pg_temp.notice('j8-2', from_card || '{"occurredOn":"2026-12-09"}'), 'recorded paired_with_existing_movement', 'J8 bank, then card: joined');
  PERFORM pg_temp.eq(pg_temp.movements() || ' ' || pg_temp.debt(), '1 -4650.00', 'J8 the debt goes down once');
  PERFORM pg_temp.reset();
  PERFORM pg_temp.notice('j8-3', from_card);
  PERFORM pg_temp.eq(pg_temp.notice('j8-4', from_bank), 'recorded paired_with_existing_movement', 'J8 card, then bank: joined');
  PERFORM pg_temp.eq(pg_temp.movements(), 1::bigint, 'J8 paid once');
  PERFORM pg_temp.reset();

  -- J9. Two real payments of the same amount, each told by both banks: two movements.
  PERFORM pg_temp.notice('j9-1', from_bank || '{"reference":"P1"}');
  PERFORM pg_temp.notice('j9-2', from_bank || '{"reference":"P2"}');
  PERFORM pg_temp.notice('j9-3', from_card || '{"reference":"C1"}');
  PERFORM pg_temp.notice('j9-4', from_card || '{"reference":"C2"}');
  PERFORM pg_temp.eq(pg_temp.movements() || ' ' || pg_temp.debt(), '2 -4300.00', 'J9 two payments stay two');
  PERFORM pg_temp.eq(pg_temp.tx('j9-3') <> pg_temp.tx('j9-4'), true, 'J9 each card notice on its own payment');
  PERFORM pg_temp.reset();

  -- J10. Another amount or too far apart: another payment.
  PERFORM pg_temp.notice('j10-1', from_bank);
  PERFORM pg_temp.notice('j10-2', from_card || '{"amount":"351.00"}');
  PERFORM pg_temp.notice('j10-3', from_card || '{"occurredOn":"2026-12-12"}');
  PERFORM pg_temp.eq(pg_temp.movements(), 3::bigint, 'J10 three payments');
  PERFORM pg_temp.reset();

  -- J11. Identical notices with the same time and no number are asked about; another time is not.
  PERFORM pg_temp.notice('j11-1', buy);
  PERFORM pg_temp.eq(pg_temp.notice('j11-2', buy), 'needs_review identical_notice', 'J11 the same minute: it waits');
  PERFORM pg_temp.eq(pg_temp.offered('j11-2'), ARRAY[pg_temp.tx('j11-1')], 'J11 and offers it');
  PERFORM pg_temp.eq(pg_temp.notice('j11-3', buy || '{"occurredAt":"10:11"}'), 'recorded', 'J11 another minute is another purchase');
  PERFORM pg_temp.reset();

  -- J12. A scheduled expense recorded by the app, then its notice: asked too.
  INSERT INTO public.scheduled_transactions (client_id, user_id, type, account_id, amount, description, mode, frequency, month_day, starts_on, generate_from)
  VALUES (gen_random_uuid(), '00000000-0000-0000-0000-0000000000c9', 'expense', 'c9000000-0000-0000-0000-000000000001', 350, 'Suscripción', 'auto', 'monthly', 8, '2026-12-08', '2026-12-08');
  PERFORM public.scheduled_tick('2026-12-08');
  PERFORM pg_temp.eq((SELECT string_agg(origin, ',') FROM public.transactions WHERE user_id = '00000000-0000-0000-0000-0000000000c9'), 'scheduled', 'J12 the app recorded it on its day');
  PERFORM pg_temp.eq(pg_temp.notice('j12', buy), 'needs_review alike_movement', 'J12 its notice waits');
  PERFORM pg_temp.eq(pg_temp.movements(), 1::bigint, 'J12 one movement');

  PERFORM pg_temp.eq((SELECT count(*) FROM public.account_balance_check() c JOIN public.accounts a ON a.id = c.account_id
    WHERE a.user_id = '00000000-0000-0000-0000-0000000000c9' AND abs(c.difference) > 0.005), 0::bigint, 'balances match the history');
END $$;

ROLLBACK;
