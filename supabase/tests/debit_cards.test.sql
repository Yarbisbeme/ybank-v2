-- Debit cards of an account (docs/propuestas/tarjetas-de-debito.md, phase 1): save_account_card and
-- remove_account_card. Run against a LOCAL database (npm run test:sql). Rolled back. Fictitious data.

BEGIN;

CREATE FUNCTION pg_temp.eq(actual anyelement, expected anyelement, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'FAIL %: expected %, got %', label, expected, actual; END IF;
  RAISE NOTICE 'ok  %', label;
END $$;

-- Runs the statement and checks it fails with the given error key (app_error's DETAIL code).
CREATE FUNCTION pg_temp.fails_with(sql text, expected_key text, label text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_detail text; v_key text;
BEGIN
  BEGIN
    EXECUTE sql;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL;
    v_key := CASE WHEN v_detail LIKE '{%' THEN v_detail::jsonb->>'code' ELSE SQLSTATE END;
    IF v_key IS DISTINCT FROM expected_key THEN
      RAISE EXCEPTION 'FAIL %: expected %, got % (%)', label, expected_key, v_key, SQLERRM;
    END IF;
    RAISE NOTICE 'ok  % (%)', label, v_key;
    RETURN;
  END;
  RAISE EXCEPTION 'FAIL %: expected an error', label;
END $$;

CREATE FUNCTION pg_temp.card(p_account uuid, p_last4 text) RETURNS text LANGUAGE sql SECURITY DEFINER AS $$
  SELECT d.source || '|' || coalesce(d.network, '-') || '|' || coalesce(d.expiry_date, '-')
  FROM public.account_digit_aliases d WHERE d.account_id = p_account AND d.last4 = p_last4
$$;
CREATE FUNCTION pg_temp.cards(p_account uuid) RETURNS bigint LANGUAGE sql SECURITY DEFINER AS $$
  SELECT count(*) FROM public.account_digit_aliases d WHERE d.account_id = p_account
$$;
CREATE FUNCTION pg_temp.find(p_last4 text, p_currency text) RETURNS uuid LANGUAGE sql SECURITY DEFINER AS $$
  SELECT public.ingest_find_account('00000000-0000-0000-0000-0000000000d1', p_last4, p_currency)
$$;
CREATE FUNCTION pg_temp.status(p_key text) RETURNS text LANGUAGE sql SECURITY DEFINER AS $$
  SELECT status FROM public.inbound_emails WHERE dedupe_key = p_key
$$;
CREATE FUNCTION pg_temp.balances() RETURNS text LANGUAGE sql SECURITY DEFINER AS $$
  SELECT string_agg(a.current_balance::text, ',' ORDER BY a.id) || '|' || (SELECT count(*) FROM public.transactions)
  FROM public.accounts a
$$;

INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-0000-0000-0000000000d1', 'd1@test.local'),
  ('00000000-0000-0000-0000-0000000000d2', 'd2@test.local');
INSERT INTO public.accounts (id, user_id, name, type, currency, credit_limit, initial_balance, current_balance, last_4_digits, expiry_date, network) VALUES
  ('d1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000d1', 'Ahorro', 'savings', 'DOP', NULL, 10000, 10000, '1111', '10/27', 'visa'),
  ('d1000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000d1', 'Corriente', 'checking', 'DOP', NULL, 5000, 5000, '2222', NULL, NULL),
  ('d1000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-0000000000d1', 'Dólares', 'savings', 'USD', NULL, 100, 100, '3333', NULL, NULL),
  ('d1000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-0000000000d1', 'Tarjeta', 'credit_card', 'DOP', 50000, 0, 0, '4444', '01/29', 'mastercard'),
  ('d1000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-0000000000d1', 'Efectivo', 'cash', 'DOP', NULL, 500, 500, NULL, NULL, NULL),
  ('d1000000-0000-0000-0000-000000000009', '00000000-0000-0000-0000-0000000000d2', 'Ahorro D2', 'savings', 'DOP', NULL, 1000, 1000, '9999', NULL, NULL);
INSERT INTO public.ingestion_addresses (user_id, alias) VALUES ('00000000-0000-0000-0000-0000000000d1', 'd1d1d1d1d1d1');

-- A purchase with a debit card's digits arrives before the card exists in YBank: it waits for review.
SET LOCAL ROLE service_role;
DO $$
DECLARE v_id uuid;
BEGIN
  SELECT r.email_id INTO v_id FROM public.ingestion_receive('d1d1d1d1d1d1', 'dc1', 'no-reply@demo-bank.test', 's', now(), 'raw/dc1') r;
  PERFORM pg_temp.eq(public.ingest_bank_transaction(v_id, jsonb_build_object('status', 'parsed', 'confidence', 0.95,
    'parserVersion', 'core-test', 'bankId', 'demo', 'templateId', 't', 'trace', '[]'::jsonb,
    'event', jsonb_build_object('eventType', 'purchase', 'amount', '150.00', 'currency', 'DOP', 'occurredOn', '2026-12-05',
                               'accountLast4', '7777', 'merchant', 'Tienda Demo'))), 'needs_review', 'unknown card digits wait for review');
END $$;
RESET ROLE;

-- Digits learned from the inbox before this feature: a card with digits only.
SELECT 1 FROM public.ingest_learn_digits('00000000-0000-0000-0000-0000000000d1', 'd1000000-0000-0000-0000-000000000002', '8888', 'learned');

SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000d1","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
CREATE TEMP TABLE before_cards AS SELECT pg_temp.balances() AS b;

DO $$ BEGIN
  -- D1: adding a card stores only its technical data and gives the pending email another chance.
  PERFORM pg_temp.eq(public.save_account_card('d1000000-0000-0000-0000-000000000001', '7777', 'Visa', '03/28'), 1,
                     'D1 add card: reports the pending email with its digits');
  PERFORM pg_temp.eq(pg_temp.card('d1000000-0000-0000-0000-000000000001', '7777'), 'manual|visa|03/28', 'D1 card stored (network lowercased)');
  PERFORM pg_temp.eq(pg_temp.status('dc1'), 'needs_review', 'D1 the email keeps waiting for confirmation');
  PERFORM pg_temp.eq(pg_temp.find('7777', 'DOP'),
                     'd1000000-0000-0000-0000-000000000001'::uuid, 'D1 ingestion finds the account by the card digits');

  -- D2: network and expiry are optional; blanks mean "not known".
  PERFORM public.save_account_card('d1000000-0000-0000-0000-000000000001', '6666', '', ' ');
  PERFORM pg_temp.eq(pg_temp.card('d1000000-0000-0000-0000-000000000001', '6666'), 'manual|-|-', 'D2 card with digits only');
  PERFORM pg_temp.eq(pg_temp.cards('d1000000-0000-0000-0000-000000000001'), 2::bigint, 'D2 an account can have several cards');

  -- D3: only savings and checking accounts carry debit cards.
  PERFORM pg_temp.fails_with($q$SELECT public.save_account_card('d1000000-0000-0000-0000-000000000004', '5555')$q$,
                             'ybank.debit_card_account_type', 'D3 not on a credit card');
  PERFORM pg_temp.fails_with($q$SELECT public.save_account_card('d1000000-0000-0000-0000-000000000005', '5555')$q$,
                             'ybank.debit_card_account_type', 'D3 not on cash');

  -- D4: invalid technical data.
  PERFORM pg_temp.fails_with($q$SELECT public.save_account_card('d1000000-0000-0000-0000-000000000001', '12a4')$q$,
                             'ybank.last4_required', 'D4 digits must be four numbers');
  PERFORM pg_temp.fails_with($q$SELECT public.save_account_card('d1000000-0000-0000-0000-000000000001', '5555', 'amex')$q$,
                             'ybank.card_network_invalid', 'D4 unknown network');
  PERFORM pg_temp.fails_with($q$SELECT public.save_account_card('d1000000-0000-0000-0000-000000000001', '5555', NULL, '13/28')$q$,
                             'ybank.card_expiry_invalid', 'D4 month 13');
  PERFORM pg_temp.fails_with($q$SELECT public.save_account_card('d1000000-0000-0000-0000-000000000001', '5555', NULL, '3/28')$q$,
                             'ybank.card_expiry_invalid', 'D4 expiry must be MM/YY');

  -- D5: digits must keep leading to one account in that currency.
  PERFORM pg_temp.fails_with($q$SELECT public.save_account_card('d1000000-0000-0000-0000-000000000001', '2222')$q$,
                             'ybank.account_digits_taken', 'D5 another DOP account ends in those digits');
  PERFORM pg_temp.fails_with($q$SELECT public.save_account_card('d1000000-0000-0000-0000-000000000001', '8888')$q$,
                             'ybank.account_digits_taken', 'D5 another DOP account has a card with those digits');
  PERFORM public.save_account_card('d1000000-0000-0000-0000-000000000001', '3333');
  PERFORM pg_temp.eq(pg_temp.card('d1000000-0000-0000-0000-000000000001', '3333'), 'manual|-|-', 'D5 the USD account''s digits are fine in DOP');
  PERFORM pg_temp.fails_with($q$SELECT public.save_account_card('d1000000-0000-0000-0000-000000000001', '7777')$q$,
                             'ybank.card_already_added', 'D5 the same card twice');

  -- D6: editing a learned card keeps its origin; changing its digits makes it a manual one.
  PERFORM public.save_account_card('d1000000-0000-0000-0000-000000000002', '8888', 'mastercard', '11/29', '8888');
  PERFORM pg_temp.eq(pg_temp.card('d1000000-0000-0000-0000-000000000002', '8888'), 'learned|mastercard|11/29', 'D6 learned card completed');
  PERFORM public.save_account_card('d1000000-0000-0000-0000-000000000002', '8889', 'mastercard', '11/29', '8888');
  PERFORM pg_temp.eq(pg_temp.card('d1000000-0000-0000-0000-000000000002', '8888'), NULL::text, 'D6 old digits gone');
  PERFORM pg_temp.eq(pg_temp.card('d1000000-0000-0000-0000-000000000002', '8889'), 'manual|mastercard|11/29', 'D6 new digits stored');
  PERFORM pg_temp.fails_with($q$SELECT public.save_account_card('d1000000-0000-0000-0000-000000000002', '8890', NULL, NULL, '8888')$q$,
                             'ybank.card_not_found', 'D6 editing a card that is gone');
  -- A failed edit leaves the card as it was.
  PERFORM pg_temp.fails_with($q$SELECT public.save_account_card('d1000000-0000-0000-0000-000000000002', '1111', NULL, NULL, '8889')$q$,
                             'ybank.account_digits_taken', 'D6 edit to digits of another account');
  PERFORM pg_temp.eq(pg_temp.card('d1000000-0000-0000-0000-000000000002', '8889'), 'manual|mastercard|11/29', 'D6 refused edit changes nothing');

  -- D7: removing a card.
  PERFORM public.remove_account_card('d1000000-0000-0000-0000-000000000001', '6666');
  PERFORM pg_temp.eq(pg_temp.card('d1000000-0000-0000-0000-000000000001', '6666'), NULL::text, 'D7 card removed');
  PERFORM pg_temp.fails_with($q$SELECT public.remove_account_card('d1000000-0000-0000-0000-000000000001', '6666')$q$,
                             'ybank.card_not_found', 'D7 removing it twice');

  -- D8: the account's own expiry and network are not touched.
  PERFORM pg_temp.eq((SELECT a.expiry_date || '|' || a.network FROM public.accounts a WHERE a.id = 'd1000000-0000-0000-0000-000000000001'),
                     '10/27|visa', 'D8 account keeps its own expiry and network');

  -- D9: the table still has no direct writes.
  PERFORM pg_temp.fails_with($q$INSERT INTO public.account_digit_aliases (account_id, user_id, last4, source) VALUES ('d1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000d1', '4321', 'manual')$q$,
                             '42501', 'D9 no direct INSERT');
  PERFORM pg_temp.fails_with($q$UPDATE public.account_digit_aliases SET network = 'visa'$q$, '42501', 'D9 no direct UPDATE');
END $$;

-- D10: cards change no balance and create no movement.
DO $$ BEGIN
  PERFORM pg_temp.eq(pg_temp.balances(), (SELECT b FROM before_cards), 'D10 balances and movements unchanged');
END $$;
RESET ROLE;

-- D11: someone else cannot touch these cards nor add one to these accounts.
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000d2","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
DO $$ BEGIN
  PERFORM pg_temp.fails_with($q$SELECT public.save_account_card('d1000000-0000-0000-0000-000000000001', '1234')$q$,
                             'ybank.account_not_found', 'D11 not on another person''s account');
  PERFORM pg_temp.fails_with($q$SELECT public.remove_account_card('d1000000-0000-0000-0000-000000000001', '7777')$q$,
                             'ybank.card_not_found', 'D11 cannot remove another person''s card');
  PERFORM pg_temp.eq((SELECT count(*) FROM public.account_digit_aliases), 0::bigint, 'D11 sees none of them');
END $$;
RESET ROLE;

DO $$ BEGIN
  PERFORM pg_temp.eq(pg_temp.card('d1000000-0000-0000-0000-000000000001', '7777'), 'manual|visa|03/28', 'D11 the card is still there');
  PERFORM pg_temp.eq((SELECT count(*) FROM public.account_balance_check() c WHERE c.difference <> 0
                      AND c.account_id::text LIKE 'd1000000%'), 0::bigint, 'balances match their history');
END $$;

ROLLBACK;
