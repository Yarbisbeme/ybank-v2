-- The debit card of an account (docs/propuestas/tarjetas-de-debito.md): one per savings or checking
-- account, and the digits a card had stay as history that ingestion still matches. save_account_card,
-- remove_account_card and the trigger that keeps an account's replaced digits.
-- Run against a LOCAL database (npm run test:sql). Rolled back. Fictitious data.

BEGIN;

CREATE FUNCTION pg_temp.eq(actual anyelement, expected anyelement, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'FAIL %: expected %, got %', label, expected, actual; END IF;
  RAISE NOTICE 'ok  %', label;
END $$;

-- Runs the statement and checks it fails with the given error key (app_error's DETAIL code, or SQLSTATE).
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

-- source|network|expiry|card-or-history of one set of digits of the account; NULL if it has none.
CREATE FUNCTION pg_temp.card(p_account uuid, p_last4 text) RETURNS text LANGUAGE sql SECURITY DEFINER AS $$
  SELECT d.source || '|' || coalesce(d.network, '-') || '|' || coalesce(d.expiry_date, '-') || '|'
         || CASE WHEN d.is_current THEN 'card' ELSE 'history' END
  FROM public.account_digit_aliases d WHERE d.account_id = p_account AND d.last4 = p_last4
$$;
-- The digits of the account's debit card, or NULL.
CREATE FUNCTION pg_temp.current(p_account uuid) RETURNS text LANGUAGE sql SECURITY DEFINER AS $$
  SELECT string_agg(d.last4, ',') FROM public.account_digit_aliases d WHERE d.account_id = p_account AND d.is_current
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

-- Digits learned from the inbox: they answer to the account but are not its card until the person says so.
SELECT 1 FROM public.ingest_learn_digits('00000000-0000-0000-0000-0000000000d1', 'd1000000-0000-0000-0000-000000000002', '8888', 'learned');
DO $$ BEGIN
  PERFORM pg_temp.eq(pg_temp.card('d1000000-0000-0000-0000-000000000002', '8888'), 'learned|-|-|history', 'learned digits are not a card');
END $$;

SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000d1","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
CREATE TEMP TABLE before_cards AS SELECT pg_temp.balances() AS b;

DO $$ BEGIN
  -- D1: adding the card stores its technical data; the pending email with its digits keeps waiting.
  PERFORM pg_temp.eq(public.save_account_card('d1000000-0000-0000-0000-000000000001', '7777', 'Visa', '03/28'), 1,
                     'D1 add card: reports the pending email with its digits');
  PERFORM pg_temp.eq(pg_temp.card('d1000000-0000-0000-0000-000000000001', '7777'), 'manual|visa|03/28|card', 'D1 card stored (network lowercased)');
  PERFORM pg_temp.eq(pg_temp.status('dc1'), 'needs_review', 'D1 the email keeps waiting for confirmation');
  PERFORM pg_temp.eq(pg_temp.find('7777', 'DOP'),
                     'd1000000-0000-0000-0000-000000000001'::uuid, 'D1 ingestion finds the account by the card digits');

  -- D2: saving the same digits again edits the card; blanks mean "not known".
  PERFORM public.save_account_card('d1000000-0000-0000-0000-000000000001', '7777', '', ' ');
  PERFORM pg_temp.eq(pg_temp.card('d1000000-0000-0000-0000-000000000001', '7777'), 'manual|-|-|card', 'D2 card edited to digits only');

  -- D3: a replacement. The account still has one card; the old digits are history and still match.
  PERFORM public.save_account_card('d1000000-0000-0000-0000-000000000001', '6666', 'mastercard', '04/31');
  PERFORM pg_temp.eq(pg_temp.current('d1000000-0000-0000-0000-000000000001'), '6666', 'D3 one card: the new one');
  PERFORM pg_temp.eq(pg_temp.card('d1000000-0000-0000-0000-000000000001', '7777'), 'manual|-|-|history', 'D3 old digits kept as history');
  PERFORM pg_temp.eq(pg_temp.find('7777', 'DOP'),
                     'd1000000-0000-0000-0000-000000000001'::uuid, 'D3 a late email from the old card still finds the account');
  PERFORM pg_temp.eq(pg_temp.find('6666', 'DOP'),
                     'd1000000-0000-0000-0000-000000000001'::uuid, 'D3 and so does the new card');

  -- D4: digits the account already answers to are promoted, not added twice.
  PERFORM public.save_account_card('d1000000-0000-0000-0000-000000000001', '7777', 'visa', '09/30');
  PERFORM pg_temp.eq(pg_temp.current('d1000000-0000-0000-0000-000000000001'), '7777', 'D4 history digits become the card again');
  PERFORM pg_temp.eq(pg_temp.card('d1000000-0000-0000-0000-000000000001', '7777'), 'manual|visa|09/30|card', 'D4 with the data given');
  PERFORM pg_temp.eq(pg_temp.card('d1000000-0000-0000-0000-000000000001', '6666'), 'manual|mastercard|04/31|history', 'D4 the other card is history');
  PERFORM pg_temp.eq(public.save_account_card('d1000000-0000-0000-0000-000000000002', '8888', 'mastercard', '11/29'), 0,
                     'D4 learned digits become the card');
  PERFORM pg_temp.eq(pg_temp.card('d1000000-0000-0000-0000-000000000002', '8888'), 'learned|mastercard|11/29|card', 'D4 keeping their origin');

  -- D5: only savings and checking accounts carry a debit card.
  PERFORM pg_temp.fails_with($q$SELECT public.save_account_card('d1000000-0000-0000-0000-000000000004', '5555')$q$,
                             'ybank.debit_card_account_type', 'D5 not on a credit card');
  PERFORM pg_temp.fails_with($q$SELECT public.save_account_card('d1000000-0000-0000-0000-000000000005', '5555')$q$,
                             'ybank.debit_card_account_type', 'D5 not on cash');

  -- D6: invalid technical data; a refused save leaves the card as it was.
  PERFORM pg_temp.fails_with($q$SELECT public.save_account_card('d1000000-0000-0000-0000-000000000001', '12a4')$q$,
                             'ybank.last4_required', 'D6 digits must be four numbers');
  PERFORM pg_temp.fails_with($q$SELECT public.save_account_card('d1000000-0000-0000-0000-000000000001', '5555', 'amex')$q$,
                             'ybank.card_network_invalid', 'D6 unknown network');
  PERFORM pg_temp.fails_with($q$SELECT public.save_account_card('d1000000-0000-0000-0000-000000000001', '5555', NULL, '13/28')$q$,
                             'ybank.card_expiry_invalid', 'D6 month 13');
  PERFORM pg_temp.fails_with($q$SELECT public.save_account_card('d1000000-0000-0000-0000-000000000001', '5555', NULL, '3/28')$q$,
                             'ybank.card_expiry_invalid', 'D6 expiry must be MM/YY');
  PERFORM pg_temp.eq(pg_temp.card('d1000000-0000-0000-0000-000000000001', '7777'), 'manual|visa|09/30|card', 'D6 refused saves change nothing');

  -- D7: digits must keep leading to one account in that currency, history included.
  PERFORM pg_temp.fails_with($q$SELECT public.save_account_card('d1000000-0000-0000-0000-000000000001', '2222')$q$,
                             'ybank.account_digits_taken', 'D7 another DOP account ends in those digits');
  PERFORM pg_temp.fails_with($q$SELECT public.save_account_card('d1000000-0000-0000-0000-000000000001', '8888')$q$,
                             'ybank.account_digits_taken', 'D7 another DOP account has a card with those digits');
  PERFORM pg_temp.fails_with($q$SELECT public.save_account_card('d1000000-0000-0000-0000-000000000002', '6666')$q$,
                             'ybank.account_digits_taken', 'D7 another DOP account had a card with those digits');
  PERFORM public.save_account_card('d1000000-0000-0000-0000-000000000003', '7777');
  PERFORM pg_temp.eq(pg_temp.card('d1000000-0000-0000-0000-000000000003', '7777'), 'manual|-|-|card', 'D7 the same digits are fine in USD');
  PERFORM pg_temp.eq(pg_temp.find('7777', 'USD'),
                     'd1000000-0000-0000-0000-000000000003'::uuid, 'D7 each currency finds its own account');

  -- D8: removing the card. Its digits stay as history, and saving them again is the undo.
  PERFORM public.remove_account_card('d1000000-0000-0000-0000-000000000001');
  PERFORM pg_temp.eq(pg_temp.current('d1000000-0000-0000-0000-000000000001'), NULL::text, 'D8 the account has no card');
  PERFORM pg_temp.eq(pg_temp.card('d1000000-0000-0000-0000-000000000001', '7777'), 'manual|visa|09/30|history', 'D8 its digits are history');
  PERFORM pg_temp.eq(pg_temp.find('7777', 'DOP'),
                     'd1000000-0000-0000-0000-000000000001'::uuid, 'D8 emails with them still find the account');
  PERFORM pg_temp.fails_with($q$SELECT public.remove_account_card('d1000000-0000-0000-0000-000000000001')$q$,
                             'ybank.debit_card_not_found', 'D8 removing it twice');
  PERFORM public.save_account_card('d1000000-0000-0000-0000-000000000001', '7777', 'visa', '09/30');
  PERFORM pg_temp.eq(pg_temp.card('d1000000-0000-0000-0000-000000000001', '7777'), 'manual|visa|09/30|card', 'D8 undo brings it back');

  -- D9: the account's own expiry and network are not touched.
  PERFORM pg_temp.eq((SELECT a.expiry_date || '|' || a.network FROM public.accounts a WHERE a.id = 'd1000000-0000-0000-0000-000000000001'),
                     '10/27|visa', 'D9 account keeps its own expiry and network');

  -- D10: the table still has no direct writes.
  PERFORM pg_temp.fails_with($q$INSERT INTO public.account_digit_aliases (account_id, user_id, last4, source) VALUES ('d1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000d1', '4321', 'manual')$q$,
                             '42501', 'D10 no direct INSERT');
  PERFORM pg_temp.fails_with($q$UPDATE public.account_digit_aliases SET is_current = true$q$, '42501', 'D10 no direct UPDATE');

  -- D11: an account's own digits change (a renewed credit card): the old ones become history.
  UPDATE public.accounts SET last_4_digits = '4445', expiry_date = '01/32' WHERE id = 'd1000000-0000-0000-0000-000000000004';
  PERFORM pg_temp.eq(pg_temp.card('d1000000-0000-0000-0000-000000000004', '4444'), 'replaced|-|-|history', 'D11 renewed card keeps its old digits');
  PERFORM pg_temp.eq(pg_temp.current('d1000000-0000-0000-0000-000000000004'), NULL::text, 'D11 a credit card gets no debit card');
  PERFORM pg_temp.eq(pg_temp.find('4444', 'DOP'),
                     'd1000000-0000-0000-0000-000000000004'::uuid, 'D11 a late email from the old plastic finds the card');
  PERFORM pg_temp.eq(pg_temp.find('4445', 'DOP'),
                     'd1000000-0000-0000-0000-000000000004'::uuid, 'D11 and so does the new one');
  -- Digits moved to another account are not kept: they would match two accounts.
  UPDATE public.accounts SET last_4_digits = '2222' WHERE id = 'd1000000-0000-0000-0000-000000000005';
  PERFORM pg_temp.eq(pg_temp.card('d1000000-0000-0000-0000-000000000005', '2222'), NULL::text, 'D11 digits set for the first time are no history');
  UPDATE public.accounts SET last_4_digits = '2230' WHERE id = 'd1000000-0000-0000-0000-000000000002';
  PERFORM pg_temp.eq(pg_temp.card('d1000000-0000-0000-0000-000000000002', '2222'), NULL::text, 'D11 digits now used by another account are dropped');
  PERFORM pg_temp.eq(pg_temp.find('2222', 'DOP'),
                     'd1000000-0000-0000-0000-000000000005'::uuid, 'D11 so they lead to the account that has them');
END $$;

-- D12: cards change no balance and create no movement.
DO $$ BEGIN
  PERFORM pg_temp.eq(pg_temp.balances(), (SELECT b FROM before_cards), 'D12 balances and movements unchanged');
END $$;
RESET ROLE;

-- D13: never two cards on one account, even bypassing the functions.
DO $$ BEGIN
  PERFORM pg_temp.fails_with($q$INSERT INTO public.account_digit_aliases (account_id, user_id, last4, source, is_current) VALUES ('d1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000d1', '4321', 'manual', true)$q$,
                             '23505', 'D13 a second card is refused by the table');
END $$;

-- D14: someone else cannot touch this card nor add one to these accounts.
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000d2","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
DO $$ BEGIN
  PERFORM pg_temp.fails_with($q$SELECT public.save_account_card('d1000000-0000-0000-0000-000000000001', '1234')$q$,
                             'ybank.account_not_found', 'D14 not on another person''s account');
  PERFORM pg_temp.fails_with($q$SELECT public.remove_account_card('d1000000-0000-0000-0000-000000000001')$q$,
                             'ybank.debit_card_not_found', 'D14 cannot remove another person''s card');
  PERFORM pg_temp.eq((SELECT count(*) FROM public.account_digit_aliases), 0::bigint, 'D14 sees none of them');
END $$;
RESET ROLE;

DO $$ BEGIN
  PERFORM pg_temp.eq(pg_temp.current('d1000000-0000-0000-0000-000000000001'), '7777', 'D14 the card is still there');
  PERFORM pg_temp.eq((SELECT count(*) FROM public.account_balance_check() c WHERE c.difference <> 0
                      AND c.account_id::text LIKE 'd1000000%'), 0::bigint, 'balances match their history');
END $$;

ROLLBACK;
