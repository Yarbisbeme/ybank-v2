-- Statements, phase B: the cut-off of a dual-currency card read from its PDF, one statement per
-- currency (docs/propuestas/importar-estados-de-cuenta.md). In cardStatement, "Primary" is the
-- statement's own currency; statement_apply puts the amounts on the card's sides.
-- Run against a LOCAL database (npm run test:sql). Rolled back. Fictitious data.

BEGIN;

CREATE FUNCTION pg_temp.eq(actual anyelement, expected anyelement, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'FAIL %: expected %, got %', label, expected, actual; END IF;
  RAISE NOTICE 'ok  %', label;
END $$;

-- balance primary|balance secondary|minimum primary|minimum secondary|source of the card's cut-off.
CREATE FUNCTION pg_temp.cutoff(p_card uuid, p_date date) RETURNS text LANGUAGE sql SECURITY DEFINER AS $$
  SELECT cs.statement_balance_primary || '|' || cs.statement_balance_secondary || '|'
         || cs.minimum_payment_primary || '|' || cs.minimum_payment_secondary || '|' || cs.source
  FROM public.card_statements cs WHERE cs.card_id = p_card AND cs.cutoff_date = p_date
$$;
CREATE FUNCTION pg_temp.cutoffs(p_card uuid) RETURNS bigint LANGUAGE sql SECURITY DEFINER AS $$
  SELECT count(*) FROM public.card_statements WHERE card_id = p_card
$$;

-- The statement of one currency of the card, as the PDF reader builds it.
CREATE FUNCTION pg_temp.stmt(p_account uuid, p_currency text, p_own text, p_other text, p_min_own text, p_min_other text) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object(
    'sourceFormat', 'pdf', 'bankId', 'lafise', 'product', 'credit_card', 'accountId', p_account,
    'last4', '0802', 'currency', p_currency, 'periodStart', '2026-10-11', 'periodEnd', '2026-11-10',
    'openingBalance', '0', 'closingBalance', p_own,
    'cardStatement', jsonb_build_object('cutoffDate', '2026-11-10', 'dueDate', '2026-12-07',
      'statementBalancePrimary', p_own, 'statementBalanceSecondary', p_other,
      'minimumPaymentPrimary', p_min_own, 'minimumPaymentSecondary', p_min_other),
    'lines', jsonb_build_array(jsonb_build_object('index', 0, 'date', '2026-10-15', 'amount', '1.00',
      'direction', 'debit', 'description', 'Compra demo')))
$$;

INSERT INTO auth.users (id, email) VALUES ('00000000-0000-0000-0000-0000000000f1', 'f1@test.local');
INSERT INTO public.accounts (id, user_id, institution_id, name, type, currency, credit_limit, initial_balance, current_balance, last_4_digits, cutoff_day, payoff_day) VALUES
  -- A dual card created in pesos (its dollar side is linked to it) ...
  ('f1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000f1', (SELECT id FROM public.institutions WHERE bank_code = 'lafise'),
   'Visa LAFISE', 'credit_card', 'DOP', 20000, 0, 0, '0802', 10, 7),
  -- ... and one created in dollars (its peso side is linked to it).
  ('f1000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-0000000000f1', (SELECT id FROM public.institutions WHERE bank_code = 'lafise'),
   'Visa LAFISE dólares', 'credit_card', 'USD', 1000, 0, 0, '0803', 10, 7);
INSERT INTO public.accounts (id, user_id, institution_id, name, type, currency, initial_balance, current_balance, last_4_digits, linked_card_id) VALUES
  ('f1000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000f1', (SELECT id FROM public.institutions WHERE bank_code = 'lafise'),
   'Visa LAFISE USD', 'credit_card', 'USD', 0, 0, '0802', 'f1000000-0000-0000-0000-000000000001'),
  ('f1000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-0000000000f1', (SELECT id FROM public.institutions WHERE bank_code = 'lafise'),
   'Visa LAFISE DOP', 'credit_card', 'DOP', 0, 0, '0803', 'f1000000-0000-0000-0000-000000000003');

SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000f1","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;

DO $$
DECLARE v_none jsonb := jsonb_build_object('acceptLines', '[]'::jsonb);
BEGIN
  -- P1: the dollar statement, imported on the dollar side of a card created in pesos: swapped.
  PERFORM public.statement_apply(pg_temp.stmt('f1000000-0000-0000-0000-000000000002', 'USD', '7.00', '1500.00', '5.00', '300.00'),
                                 v_none || jsonb_build_object('accountId', 'f1000000-0000-0000-0000-000000000002'));
  PERFORM pg_temp.eq(pg_temp.cutoff('f1000000-0000-0000-0000-000000000001', '2026-11-10'), '1500.00|7.00|300.00|5.00|statement',
                     'P1 pesos on the primary side, dollars on the secondary');

  -- P2: the peso statement of the same PDF, on the primary side: the same cut-off, once.
  PERFORM public.statement_apply(pg_temp.stmt('f1000000-0000-0000-0000-000000000001', 'DOP', '1500.00', '7.00', '300.00', '5.00'),
                                 v_none || jsonb_build_object('accountId', 'f1000000-0000-0000-0000-000000000001'));
  PERFORM pg_temp.eq(pg_temp.cutoff('f1000000-0000-0000-0000-000000000001', '2026-11-10'), '1500.00|7.00|300.00|5.00|statement',
                     'P2 same amounts from the other currency');
  PERFORM pg_temp.eq(pg_temp.cutoffs('f1000000-0000-0000-0000-000000000001'), 1::bigint, 'P2 one cut-off for both statements');

  -- P3: a card created in dollars: the peso statement lands on its secondary side.
  PERFORM public.statement_apply(pg_temp.stmt('f1000000-0000-0000-0000-000000000004', 'DOP', '1500.00', '7.00', '300.00', '5.00'),
                                 v_none || jsonb_build_object('accountId', 'f1000000-0000-0000-0000-000000000004'));
  PERFORM pg_temp.eq(pg_temp.cutoff('f1000000-0000-0000-0000-000000000003', '2026-11-10'), '7.00|1500.00|5.00|300.00|statement',
                     'P3 dollars on the primary side of a card created in dollars');

  -- P4: recording the cut-off moves no balance.
  PERFORM pg_temp.eq((SELECT count(*) FROM public.accounts a
                      WHERE a.user_id = '00000000-0000-0000-0000-0000000000f1' AND a.current_balance <> 0), 0::bigint, 'P4 balances unchanged');
END $$;
RESET ROLE;

ROLLBACK;
