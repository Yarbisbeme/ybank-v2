-- Direct tests for three guard triggers on accounts/transactions:
--   validate_card_link, keep_replaced_account_digits, enforce_transaction_account_ownership.
-- Run against a LOCAL database only:
--   docker exec -i supabase_db_ybank-v2 psql -U postgres -v ON_ERROR_STOP=1 -qtA < supabase/tests/account_guards.test.sql
-- Everything runs inside a transaction that is rolled back. Statements run as the table owner on
-- purpose: the triggers must hold even when RLS and the RPCs are out of the picture.
-- Already covered elsewhere (not repeated): same currency / non-credit / chained / foreign primary links
-- (dual_currency_cards), the renewed-card history and "digits taken by another account" (debit_cards D11).

BEGIN;

CREATE FUNCTION pg_temp.eq(actual anyelement, expected anyelement, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'FAIL %: expected %, got %', label, expected, actual; END IF;
  RAISE NOTICE 'ok  %', label;
END $$;

-- Runs a statement that must be rejected with this SQLSTATE and this ybank.* error key.
CREATE FUNCTION pg_temp.rejects(stmt text, sqlstate text, code text, label text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  v_state text;
  v_detail text;
BEGIN
  BEGIN
    EXECUTE stmt;
  EXCEPTION WHEN others THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_detail = PG_EXCEPTION_DETAIL;
    IF v_state = sqlstate AND v_detail::jsonb->>'code' = code THEN
      RAISE NOTICE 'ok  % (% / %)', label, v_state, code;
      RETURN;
    END IF;
    RAISE EXCEPTION 'FAIL %: expected % / %, got % / %', label, sqlstate, code, v_state, v_detail;
  END;
  RAISE EXCEPTION 'FAIL %: statement was accepted', label;
END $$;

INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-0000-0000-0000000000a1', 'a@test.local'),
  ('00000000-0000-0000-0000-0000000000b2', 'b@test.local');

INSERT INTO public.accounts (id, user_id, name, type, currency, credit_limit, initial_balance, current_balance, last_4_digits) VALUES
  ('ac000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a1', 'Tarjeta RD', 'credit_card', 'DOP', 30000, 0, 0, NULL),
  ('ac000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000a1', 'Tarjeta US', 'credit_card', 'USD', 500, 0, 0, NULL),
  ('ac000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-0000000000a1', 'Otra RD', 'credit_card', 'DOP', 10000, 0, 0, NULL),
  ('ac000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-0000000000a1', 'Ahorros A', 'savings', 'DOP', NULL, 1000, 1000, '5555'),
  ('ac000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-0000000000a1', 'Ahorros A2', 'savings', 'DOP', NULL, 0, 0, '6666'),
  ('ac000000-0000-0000-0000-000000000006', '00000000-0000-0000-0000-0000000000a1', 'Dolares A', 'savings', 'USD', NULL, 0, 0, '6666'),
  ('ac000000-0000-0000-0000-000000000009', '00000000-0000-0000-0000-0000000000b2', 'Cuenta B', 'checking', 'DOP', NULL, 1000, 1000, NULL);

-- ---------------------------------------------------------------- validate_card_link
-- Valid link: the secondary's own limit is dropped (shared limit lives on the primary).
UPDATE public.accounts SET linked_card_id = 'ac000000-0000-0000-0000-000000000001' WHERE id = 'ac000000-0000-0000-0000-000000000002';
SELECT pg_temp.eq((SELECT credit_limit FROM public.accounts WHERE id = 'ac000000-0000-0000-0000-000000000002'), NULL::numeric, 'card link: valid DOP/USD link accepted, secondary limit dropped');
SELECT pg_temp.eq((SELECT credit_limit FROM public.accounts WHERE id = 'ac000000-0000-0000-0000-000000000001'), 30000::numeric, 'card link: primary keeps its limit');

SELECT pg_temp.rejects($q$UPDATE public.accounts SET linked_card_id = id WHERE id = 'ac000000-0000-0000-0000-000000000003'$q$,
  '23514', 'ybank.card_link_self', 'card link: a card cannot link to itself');
-- ac...01 is already a primary of ac...02, so it cannot become a secondary; the link target must be
-- an unlinked card. Here the target (ac...02) is itself a secondary.
SELECT pg_temp.rejects($q$INSERT INTO public.accounts (user_id, name, type, currency, linked_card_id) VALUES ('00000000-0000-0000-0000-0000000000a1', 'x', 'credit_card', 'DOP', 'ac000000-0000-0000-0000-000000000002')$q$,
  '23514', 'ybank.card_link_primary_is_secondary', 'card link: the primary cannot itself be a secondary');
SELECT pg_temp.rejects($q$UPDATE public.accounts SET linked_card_id = 'ac000000-0000-0000-0000-000000000003' WHERE id = 'ac000000-0000-0000-0000-000000000001'$q$,
  '23514', 'ybank.card_link_same_currency', 'card link: same currency refused (error key)');
SELECT pg_temp.rejects($q$INSERT INTO public.accounts (user_id, name, type, currency, linked_card_id) VALUES ('00000000-0000-0000-0000-0000000000b2', 'x', 'credit_card', 'USD', 'ac000000-0000-0000-0000-000000000001')$q$,
  '42501', 'ybank.primary_card_not_found', 'card link: another user''s card is not found');
SELECT pg_temp.rejects($q$INSERT INTO public.accounts (user_id, name, type, currency, linked_card_id) VALUES ('00000000-0000-0000-0000-0000000000a1', 'x', 'credit_card', 'USD', gen_random_uuid())$q$,
  '42501', 'ybank.primary_card_not_found', 'card link: unknown primary id is not found');

-- ---------------------------------------------------------------- keep_replaced_account_digits
-- Valid: changing digits keeps the old ones as 'replaced' history for that account.
UPDATE public.accounts SET last_4_digits = '5556' WHERE id = 'ac000000-0000-0000-0000-000000000004';
SELECT pg_temp.eq((SELECT string_agg(last4 || '|' || source, ',') FROM public.account_digit_aliases WHERE account_id = 'ac000000-0000-0000-0000-000000000004'), '5555|replaced', 'digits: replaced digits are kept as history');

-- Setting digits for the first time (old is NULL) keeps nothing.
UPDATE public.accounts SET last_4_digits = '7777' WHERE id = 'ac000000-0000-0000-0000-000000000003';
SELECT pg_temp.eq((SELECT count(*) FROM public.account_digit_aliases WHERE account_id = 'ac000000-0000-0000-0000-000000000003'), 0::bigint, 'digits: first-time digits create no history');

-- Old value that is not four digits is not kept.
UPDATE public.accounts SET last_4_digits = 'ab' WHERE id = 'ac000000-0000-0000-0000-000000000003';
UPDATE public.accounts SET last_4_digits = '8888' WHERE id = 'ac000000-0000-0000-0000-000000000003';
SELECT pg_temp.eq((SELECT count(*) FROM public.account_digit_aliases WHERE account_id = 'ac000000-0000-0000-0000-000000000003' AND last4 = 'ab'), 0::bigint, 'digits: a non four-digit old value is not kept');
SELECT pg_temp.eq((SELECT string_agg(last4, ',' ORDER BY last4) FROM public.account_digit_aliases WHERE account_id = 'ac000000-0000-0000-0000-000000000003'), '7777', 'digits: only the real four-digit old value is history');

-- Same digits on an active account of ANOTHER currency do not block keeping them.
UPDATE public.accounts SET last_4_digits = '6667' WHERE id = 'ac000000-0000-0000-0000-000000000005';
SELECT pg_temp.eq((SELECT count(*) FROM public.account_digit_aliases WHERE account_id = 'ac000000-0000-0000-0000-000000000005' AND last4 = '6666'), 1::bigint, 'digits: kept when only another currency shares them');

-- Rejected case: digits another active account of the same currency still has are NOT kept.
UPDATE public.accounts SET last_4_digits = '5555' WHERE id = 'ac000000-0000-0000-0000-000000000005';
UPDATE public.accounts SET last_4_digits = '6668' WHERE id = 'ac000000-0000-0000-0000-000000000005';
SELECT pg_temp.eq((SELECT count(*) FROM public.account_digit_aliases WHERE account_id = 'ac000000-0000-0000-0000-000000000005' AND last4 = '5555'), 0::bigint, 'digits: not kept when another same-currency account has them (would be ambiguous)');

-- ---------------------------------------------------------------- enforce_transaction_account_ownership
INSERT INTO public.transactions (user_id, account_id, type, amount, description, date)
VALUES ('00000000-0000-0000-0000-0000000000a1', 'ac000000-0000-0000-0000-000000000004', 'expense', 10, 'own account', '2026-11-10');
SELECT pg_temp.eq((SELECT count(*) FROM public.transactions WHERE description = 'own account'), 1::bigint, 'ownership: a transaction on the user''s own account is accepted');
INSERT INTO public.transactions (user_id, account_id, transfer_to_account_id, type, amount, target_amount, description, date)
VALUES ('00000000-0000-0000-0000-0000000000a1', 'ac000000-0000-0000-0000-000000000004', 'ac000000-0000-0000-0000-000000000005', 'transfer', 10, 10, 'own transfer', '2026-11-11');
SELECT pg_temp.eq((SELECT count(*) FROM public.transactions WHERE description = 'own transfer'), 1::bigint, 'ownership: a transfer between the user''s own accounts is accepted');

SELECT pg_temp.rejects($q$INSERT INTO public.transactions (user_id, account_id, type, amount, description, date) VALUES ('00000000-0000-0000-0000-0000000000a1', 'ac000000-0000-0000-0000-000000000009', 'expense', 10, 'x', '2026-11-12')$q$,
  '42501', 'ybank.account_not_owned', 'ownership: INSERT on another user''s account');
SELECT pg_temp.rejects($q$INSERT INTO public.transactions (user_id, account_id, transfer_to_account_id, type, amount, target_amount, description, date) VALUES ('00000000-0000-0000-0000-0000000000a1', 'ac000000-0000-0000-0000-000000000004', 'ac000000-0000-0000-0000-000000000009', 'transfer', 10, 10, 'x', '2026-11-12')$q$,
  '42501', 'ybank.destination_account_not_owned', 'ownership: transfer to another user''s account');
SELECT pg_temp.rejects($q$UPDATE public.transactions SET account_id = 'ac000000-0000-0000-0000-000000000009' WHERE description = 'own account'$q$,
  '42501', 'ybank.account_not_owned', 'ownership: UPDATE moving a transaction to another user''s account');
SELECT pg_temp.rejects($q$UPDATE public.transactions SET user_id = '00000000-0000-0000-0000-0000000000b2' WHERE description = 'own account'$q$,
  '42501', 'ybank.account_not_owned', 'ownership: UPDATE handing a transaction to another user');

ROLLBACK;
