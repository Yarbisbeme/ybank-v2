-- Direct tests of the statement helper functions (migrations 20261204100000 and 20261209100000):
-- statement_line_client_id, statement_resolve_account, statement_new_account_proposal.
-- Run against a LOCAL database only; rolled back. Fictitious data.
-- Not repeated here: the end-to-end use of these helpers through statement_preview/statement_apply
-- (statements_phase_a, statement_create_account and the other statement*.test.sql files).

BEGIN;

CREATE FUNCTION pg_temp.eq(actual anyelement, expected anyelement, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'FAIL %: expected %, got %', label, expected, actual; END IF;
  RAISE NOTICE 'ok  %', label;
END $$;

INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-0000-0000-0000000000c1', 'helpers-a@test.local'),
  ('00000000-0000-0000-0000-0000000000c2', 'helpers-b@test.local');

INSERT INTO public.accounts (id, user_id, name, type, currency, initial_balance, current_balance, last_4_digits, institution_id, is_active) VALUES
  -- user A: a Scotiabank savings (7001), a Popular checking (7002), a Popular DOP card (7003)
  ('c0000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000c1', 'Scotia ahorros', 'savings', 'DOP', 0, 0, '7001',
    (SELECT id FROM public.institutions WHERE bank_code = 'scotiabank'), true),
  ('c0000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000c1', 'Popular corriente', 'checking', 'DOP', 0, 0, '7002',
    (SELECT id FROM public.institutions WHERE bank_code = 'popular'), true),
  ('c0000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-0000000000c1', 'Popular tarjeta', 'credit_card', 'DOP', 0, 0, '7003',
    (SELECT id FROM public.institutions WHERE bank_code = 'popular'), true),
  -- user A: an inactive BHD checking, and two active APAP savings (ambiguous by bank)
  ('c0000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-0000000000c1', 'BHD vieja', 'checking', 'DOP', 0, 0, '7004',
    (SELECT id FROM public.institutions WHERE bank_code = 'bhd'), false),
  ('c0000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-0000000000c1', 'APAP uno', 'savings', 'DOP', 0, 0, '7005',
    (SELECT id FROM public.institutions WHERE bank_code = 'apap'), true),
  ('c0000000-0000-0000-0000-000000000006', '00000000-0000-0000-0000-0000000000c1', 'APAP dos', 'savings', 'DOP', 0, 0, '7006',
    (SELECT id FROM public.institutions WHERE bank_code = 'apap'), true),
  -- user A: a Banreservas savings with no digits at all, and a LAFISE savings whose only digits are an alias
  ('c0000000-0000-0000-0000-000000000007', '00000000-0000-0000-0000-0000000000c1', 'Banreservas sin dígitos', 'savings', 'DOP', 0, 0, NULL,
    (SELECT id FROM public.institutions WHERE bank_code = 'banreservas'), true),
  ('c0000000-0000-0000-0000-000000000008', '00000000-0000-0000-0000-0000000000c1', 'LAFISE con alias', 'savings', 'DOP', 0, 0, NULL,
    (SELECT id FROM public.institutions WHERE bank_code = 'lafise'), true),
  -- user B: shares last 4 7001 and the Scotiabank institution
  ('c0000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-0000000000c2', 'B Scotia', 'savings', 'DOP', 0, 0, '7001',
    (SELECT id FROM public.institutions WHERE bank_code = 'scotiabank'), true);

INSERT INTO public.account_digit_aliases (account_id, user_id, last4, source) VALUES
  ('c0000000-0000-0000-0000-000000000008', '00000000-0000-0000-0000-0000000000c1', '7008', 'manual');

-- ============ statement_line_client_id (pure function, no auth needed) ============
SELECT pg_temp.eq(
  public.statement_line_client_id('00000000-0000-0000-0000-0000000000c1', 'c0000000-0000-0000-0000-000000000001', '2026-11-02', 'debit', 100.5, 'REF1', 0),
  public.statement_line_client_id('00000000-0000-0000-0000-0000000000c1', 'c0000000-0000-0000-0000-000000000001', '2026-11-02', 'debit', 100.5, 'REF1', 0),
  'line id: same line -> same id');
SELECT pg_temp.eq(
  public.statement_line_client_id('00000000-0000-0000-0000-0000000000c1', 'c0000000-0000-0000-0000-000000000001', '2026-11-02', 'debit', 100.5, '  ', 0),
  public.statement_line_client_id('00000000-0000-0000-0000-0000000000c1', 'c0000000-0000-0000-0000-000000000001', '2026-11-02', 'debit', 100.50, NULL, 0),
  'line id: blank/null reference and 100.5 vs 100.50 are the same line');
SELECT pg_temp.eq(
  public.statement_line_client_id('00000000-0000-0000-0000-0000000000c1', 'c0000000-0000-0000-0000-000000000001', '2026-11-02', 'debit', 100.5, 'REF1', 0)
    = public.statement_line_client_id('00000000-0000-0000-0000-0000000000c1', 'c0000000-0000-0000-0000-000000000001', '2026-11-02', 'debit', 100.5, 'REF1', 1),
  false, 'line id: a different index gives a different id (two identical lines in a day)');
SELECT pg_temp.eq(
  (SELECT count(DISTINCT id) FROM (VALUES
    (public.statement_line_client_id('00000000-0000-0000-0000-0000000000c1', 'c0000000-0000-0000-0000-000000000001', '2026-11-02', 'debit', 100.5, 'REF1', 0)),
    (public.statement_line_client_id('00000000-0000-0000-0000-0000000000c2', 'c0000000-0000-0000-0000-000000000001', '2026-11-02', 'debit', 100.5, 'REF1', 0)),
    (public.statement_line_client_id('00000000-0000-0000-0000-0000000000c1', 'c0000000-0000-0000-0000-000000000002', '2026-11-02', 'debit', 100.5, 'REF1', 0)),
    (public.statement_line_client_id('00000000-0000-0000-0000-0000000000c1', 'c0000000-0000-0000-0000-000000000001', '2026-11-03', 'debit', 100.5, 'REF1', 0)),
    (public.statement_line_client_id('00000000-0000-0000-0000-0000000000c1', 'c0000000-0000-0000-0000-000000000001', '2026-11-02', 'credit', 100.5, 'REF1', 0)),
    (public.statement_line_client_id('00000000-0000-0000-0000-0000000000c1', 'c0000000-0000-0000-0000-000000000001', '2026-11-02', 'debit', 100.51, 'REF1', 0)),
    (public.statement_line_client_id('00000000-0000-0000-0000-0000000000c1', 'c0000000-0000-0000-0000-000000000001', '2026-11-02', 'debit', 100.5, 'REF2', 0))
  ) v(id)), 7::bigint, 'line id: changing user, account, date, direction, amount or reference gives 7 distinct ids');

-- ============ statement_resolve_account ============
-- Not authenticated: refused.
DO $$
DECLARE v_err text;
BEGIN
  BEGIN
    PERFORM * FROM public.statement_resolve_account(NULL, '7001', 'scotiabank', 'DOP');
  EXCEPTION WHEN OTHERS THEN v_err := SQLERRM;
  END;
  IF v_err IS NULL THEN RAISE EXCEPTION 'FAIL resolve: no session should be refused'; END IF;
  RAISE NOTICE 'ok  resolve: no session is refused (%)', v_err;
END $$;

SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c1","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;

SELECT pg_temp.eq((SELECT id FROM public.statement_resolve_account(NULL, '7001', NULL, 'DOP')), 'c0000000-0000-0000-0000-000000000001'::uuid,
  'resolve: by last 4 + currency finds the user''s account (not the other user''s 7001)');
SELECT pg_temp.eq((SELECT type FROM public.statement_resolve_account(NULL, '7003', 'popular', 'DOP')), 'credit_card',
  'resolve: a card is found by its last 4');
SELECT pg_temp.eq((SELECT count(*) FROM public.statement_resolve_account(NULL, '7001', NULL, 'USD')), 0::bigint,
  'resolve: right digits, wrong currency -> no match');
SELECT pg_temp.eq((SELECT count(*) FROM public.statement_resolve_account(NULL, '9999', NULL, 'DOP')), 0::bigint,
  'resolve: unknown digits and no bank -> no match');
SELECT pg_temp.eq((SELECT id FROM public.statement_resolve_account(NULL, NULL, 'scotiabank', 'DOP')), 'c0000000-0000-0000-0000-000000000001'::uuid,
  'resolve: no digits, a single savings/checking of that bank -> that account');
-- 20261209500000: a statement with digits never lands on an account that has other digits.
SELECT pg_temp.eq((SELECT count(*) FROM public.statement_resolve_account(NULL, '9999', 'popular', 'DOP')), 0::bigint,
  'resolve: unknown digits do not fall back to the bank''s only checking when it has other digits (·9999 is not ·7002)');
SELECT pg_temp.eq((SELECT count(*) FROM public.statement_resolve_account(NULL, '9999', 'lafise', 'DOP')), 0::bigint,
  'resolve: an account whose only digits are an alias (·7008) has other digits too');
SELECT pg_temp.eq((SELECT id FROM public.statement_resolve_account(NULL, '7008', 'lafise', 'DOP')), 'c0000000-0000-0000-0000-000000000008'::uuid,
  'resolve: the alias digits still find that account');
SELECT pg_temp.eq((SELECT id FROM public.statement_resolve_account(NULL, '2222', 'banreservas', 'DOP')), 'c0000000-0000-0000-0000-000000000007'::uuid,
  'resolve: unknown digits fall back to the bank''s only savings when it has no digits at all');
SELECT pg_temp.eq((SELECT id FROM public.statement_resolve_account(NULL, NULL, 'banreservas', 'DOP')), 'c0000000-0000-0000-0000-000000000007'::uuid,
  'resolve: no digits on the statement, the bank''s only savings is found');
SELECT pg_temp.eq((SELECT id FROM public.statement_resolve_account(NULL, NULL, 'popular', 'DOP')), 'c0000000-0000-0000-0000-000000000002'::uuid,
  'resolve: no digits on the statement still fall back to the bank''s only checking, digits or not');
SELECT pg_temp.eq((SELECT count(*) FROM public.statement_resolve_account(NULL, NULL, 'apap', 'DOP')), 0::bigint,
  'resolve: two accounts of the bank is ambiguous -> no match');
SELECT pg_temp.eq((SELECT count(*) FROM public.statement_resolve_account(NULL, '7004', 'bhd', 'DOP')), 0::bigint,
  'resolve: an inactive account is never matched');
SELECT pg_temp.eq((SELECT name FROM public.statement_resolve_account('c0000000-0000-0000-0000-000000000002', NULL, NULL, NULL)), 'Popular corriente',
  'resolve: an explicit account id wins');

-- An explicit account of another user, or an inactive one, is "not found".
DO $$
DECLARE v_err text;
BEGIN
  BEGIN
    PERFORM * FROM public.statement_resolve_account('c0000000-0000-0000-0000-0000000000b1', NULL, NULL, NULL);
  EXCEPTION WHEN OTHERS THEN v_err := SQLERRM;
  END;
  IF v_err IS NULL THEN RAISE EXCEPTION 'FAIL resolve: another user''s account id was returned'; END IF;
  RAISE NOTICE 'ok  resolve: another user''s account id is refused (%)', v_err;
  v_err := NULL;
  BEGIN
    PERFORM * FROM public.statement_resolve_account('c0000000-0000-0000-0000-000000000004', NULL, NULL, NULL);
  EXCEPTION WHEN OTHERS THEN v_err := SQLERRM;
  END;
  IF v_err IS NULL THEN RAISE EXCEPTION 'FAIL resolve: an inactive account id was returned'; END IF;
  RAISE NOTICE 'ok  resolve: an inactive account id is refused (%)', v_err;
END $$;

-- The other user sees only their own 7001.
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c2","role":"authenticated"}', true);
SELECT pg_temp.eq((SELECT id FROM public.statement_resolve_account(NULL, '7001', NULL, 'DOP')), 'c0000000-0000-0000-0000-0000000000b1'::uuid,
  'resolve: user B gets B''s own 7001, never A''s');
SELECT pg_temp.eq((SELECT count(*) FROM public.statement_resolve_account(NULL, '7002', 'popular', 'DOP')), 0::bigint,
  'resolve: user B cannot match A''s accounts');

-- ============ statement_new_account_proposal ============
-- Card (Popular, DOP) with a closing balance and no printed opening balance: computed from the lines.
SELECT pg_temp.eq(
  public.statement_new_account_proposal(jsonb_build_object('bankId', 'popular', 'product', 'credit_card', 'last4', '8801', 'currency', 'DOP',
    'periodStart', '2026-11-01', 'closingBalance', '1500.00',
    'cardStatement', jsonb_build_object('creditLimit', '50000.00', 'cutoffDate', '2026-11-25'),
    'lines', jsonb_build_array(
      jsonb_build_object('index', 0, 'amount', '2000.00', 'direction', 'debit'),
      jsonb_build_object('index', 1, 'amount', '500.00', 'direction', 'credit')))) - 'institutionId',
  jsonb_build_object('name', 'Banco Popular 8801', 'type', 'credit_card', 'bankId', 'popular', 'bankName', 'Banco Popular',
    'currency', 'DOP', 'last4', '8801', 'openingBalance', 0, 'openingComputed', true, 'historyFrom', '2026-11-01',
    'creditLimit', '50000.00', 'cutoffDay', 25, 'isDualCard', false, 'canCreate', true,
    'currentBalance', NULL, 'currentBalanceDate', NULL),
  'proposal: card -> credit_card, limit, cut-off day, opening balance computed (debt 1500 - 2000 + 500 = 0)');

-- Account with a printed opening balance.
SELECT pg_temp.eq(
  public.statement_new_account_proposal(jsonb_build_object('bankId', 'scotiabank', 'product', 'account', 'last4', '8802', 'currency', 'USD',
    'periodStart', '2026-11-01', 'openingBalance', '1000.00', 'closingBalance', '1200.00', 'lines', '[]'::jsonb)) - 'institutionId',
  jsonb_build_object('name', 'Scotiabank 8802', 'type', 'savings', 'bankId', 'scotiabank', 'bankName', 'Scotiabank',
    'currency', 'USD', 'last4', '8802', 'openingBalance', 1000.00, 'openingComputed', false, 'historyFrom', '2026-11-01',
    'creditLimit', NULL, 'cutoffDay', NULL, 'isDualCard', false, 'canCreate', true,
    'currentBalance', NULL, 'currentBalanceDate', NULL),
  'proposal: account -> savings, printed opening balance, no card fields');

SELECT pg_temp.eq(
  (public.statement_new_account_proposal(jsonb_build_object('bankId', 'scotiabank', 'product', 'account', 'last4', '8802', 'currency', 'DOP',
    'openingBalance', '1.00', 'closingBalance', '2.00')) ->> 'institutionId')::uuid,
  (SELECT id FROM public.institutions WHERE bank_code = 'scotiabank'),
  'proposal: institutionId is the bank''s institution');

-- Refused / not creatable: no closing balance, dual-currency card.
SELECT pg_temp.eq(
  (public.statement_new_account_proposal(jsonb_build_object('bankId', 'scotiabank', 'product', 'account', 'last4', '8802', 'currency', 'DOP',
    'openingBalance', '1000.00', 'lines', '[]'::jsonb)) ->> 'canCreate')::boolean,
  false, 'proposal: no closing balance -> canCreate false');
SELECT pg_temp.eq(
  (public.statement_new_account_proposal(jsonb_build_object('bankId', 'popular', 'product', 'credit_card', 'last4', '8803', 'currency', 'DOP',
    'closingBalance', '100.00', 'openingBalance', '0',
    'cardStatement', jsonb_build_object('statementBalanceSecondary', '20.00'))) ->> 'canCreate')::boolean,
  false, 'proposal: dual-currency card -> canCreate false');
SELECT pg_temp.eq(
  (public.statement_new_account_proposal(jsonb_build_object('bankId', 'popular', 'product', 'credit_card', 'last4', '8803', 'currency', 'DOP',
    'closingBalance', '100.00', 'openingBalance', '0',
    'cardStatement', jsonb_build_object('statementBalanceSecondary', '20.00'))) ->> 'isDualCard')::boolean,
  true, 'proposal: dual-currency card is flagged isDualCard');

-- Unknown bank: still a proposal, named from the bank id, without institution.
SELECT pg_temp.eq(
  public.statement_new_account_proposal(jsonb_build_object('bankId', 'nosuchbank', 'product', 'account', 'last4', '8804', 'currency', 'DOP',
    'openingBalance', '0', 'closingBalance', '0')) ->> 'name',
  'Nosuchbank 8804', 'proposal: unknown bank -> name from the capitalised bank id');
SELECT pg_temp.eq(
  public.statement_new_account_proposal(jsonb_build_object('bankId', 'nosuchbank', 'product', 'account', 'currency', 'DOP')) -> 'institutionId',
  'null'::jsonb, 'proposal: unknown bank -> no institution');

ROLLBACK;
