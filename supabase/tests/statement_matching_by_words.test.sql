-- Statement matching that does not confuse similar movements (migration 20261210100000,
-- scenarios M1-M7 in docs/propuestas/importar-estados-de-cuenta.md). Run against a LOCAL database
-- only; rolled back. Fictitious data, fixed dates.

BEGIN;

CREATE FUNCTION pg_temp.eq(actual anyelement, expected anyelement, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'FAIL %: expected %, got %', label, expected, actual; END IF;
  RAISE NOTICE 'ok  %', label;
END $$;

INSERT INTO auth.users (id, email) VALUES ('00000000-0000-0000-0000-0000000000f9', 'stmt-match@test.local');
INSERT INTO public.accounts (id, user_id, name, type, currency, initial_balance, current_balance, history_from) VALUES
  ('f9000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000f9', 'Ahorros', 'savings', 'DOP', 100000, 100000, '2026-10-01');

SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000f9","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;

-- One line per statement line: "status -> the matched movement's description [+alternatives]".
CREATE FUNCTION pg_temp.matches(p_lines jsonb) RETURNS text LANGUAGE sql AS $$
  SELECT string_agg(
    (l->>'status') || '->' || coalesce((SELECT t.description FROM public.transactions t WHERE t.id = (l->>'matchedTransactionId')::uuid), '-')
      || CASE WHEN l ? 'alternatives' THEN ' +' || jsonb_array_length(l->'alternatives') ELSE '' END,
    ' | ' ORDER BY (l->>'index')::int)
  FROM jsonb_array_elements(public.statement_preview(jsonb_build_object('sourceFormat', 'pdf', 'currency', 'DOP',
    'accountId', 'f9000000-0000-0000-0000-000000000001', 'periodStart', '2026-11-01', 'periodEnd', '2026-11-30',
    'openingBalance', '0.00', 'closingBalance', '0.00', 'lines', p_lines))->'lines') l
$$;
GRANT EXECUTE ON FUNCTION pg_temp.matches(jsonb) TO authenticated;

CREATE FUNCTION pg_temp.line(i int, d text, amount numeric, descr text, dir text DEFAULT 'debit') RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('index', i, 'date', d, 'amount', amount::text, 'direction', dir, 'description', descr)
$$;
GRANT EXECUTE ON FUNCTION pg_temp.line(int, text, numeric, text, text) TO authenticated;

CREATE FUNCTION pg_temp.spend(d text, amount numeric, descr text) RETURNS void LANGUAGE sql AS $$
  SELECT public.save_transaction(jsonb_build_object('type', 'expense', 'account_id', 'f9000000-0000-0000-0000-000000000001',
    'amount', amount, 'date', d, 'description', descr)) IS NOT NULL
$$;
GRANT EXECUTE ON FUNCTION pg_temp.spend(text, numeric, text) TO authenticated;

-- M1. The case reproduced on local: pharmacy 500 (YBank Nov 8, statement Nov 10) and supermarket
-- 500 (YBank Nov 11, statement Nov 12). Each line gets its own movement; nothing comes out missing.
SELECT pg_temp.spend('2026-11-08', 500, 'Farmacia Carol');
SELECT pg_temp.spend('2026-11-11', 500, 'Supermercado Nacional');
SELECT pg_temp.eq(pg_temp.matches(jsonb_build_array(
    pg_temp.line(0, '2026-11-10', 500, 'FARMACIA CAROL 0045'),
    pg_temp.line(1, '2026-11-12', 500, 'SUPERMERCADO NACIONAL 12'))),
  'matched->Farmacia Carol | matched->Supermercado Nacional',
  'M1 each line its own movement: no line takes another''s only match, no false missing');

-- M2. Same amount and day: the words decide (Uber, not the pizzeria).
SELECT pg_temp.spend('2026-11-15', 350, 'Pizzeria Demo');
SELECT pg_temp.spend('2026-11-15', 350, 'Uber');
SELECT pg_temp.eq(pg_temp.matches(jsonb_build_array(pg_temp.line(0, '2026-11-15', 350, 'UBER *TRIP HELP.UBER.COM'))),
  'matched->Uber', 'M2 same amount and day: the one that reads like the statement wins');

-- M3. Two candidates equally good that read differently: matched, and the line says it could be the other.
SELECT pg_temp.spend('2026-11-20', 275, 'Colmado Demo');
SELECT pg_temp.spend('2026-11-20', 275, 'Gasolina Demo');
SELECT pg_temp.eq(pg_temp.matches(jsonb_build_array(pg_temp.line(0, '2026-11-20', 275, 'POS 000123'))) LIKE 'matched->% +1', true,
  'M3 nothing tells them apart: matched, with the other one as an alternative');

-- M4. Two identical movements (same text, amount and day) for two identical lines: both matched, no doubt raised.
SELECT pg_temp.spend('2026-11-22', 120, 'Peaje Demo');
SELECT pg_temp.spend('2026-11-22', 120, 'Peaje Demo');
SELECT pg_temp.eq(pg_temp.matches(jsonb_build_array(
    pg_temp.line(0, '2026-11-22', 120, 'PEAJE DEMO'), pg_temp.line(1, '2026-11-22', 120, 'PEAJE DEMO'))),
  'matched->Peaje Demo | matched->Peaje Demo', 'M4 identical twins: both matched, nothing to choose');

-- M5. One movement, two lines of that amount: the line that reads like it takes it; the other is missing.
SELECT pg_temp.spend('2026-11-25', 999, 'Libreria Demo');
SELECT pg_temp.eq(pg_temp.matches(jsonb_build_array(
    pg_temp.line(0, '2026-11-25', 999, 'TIENDA OTRA'), pg_temp.line(1, '2026-11-25', 999, 'LIBRERIA DEMO SRL'))),
  'missing->- | matched->Libreria Demo', 'M5 the movement goes to the line that reads like it');

-- M6. The amount must be exact and the date within 2 days, words or not.
SELECT pg_temp.spend('2026-11-05', 80, 'Panaderia Demo');
SELECT pg_temp.eq(pg_temp.matches(jsonb_build_array(
    pg_temp.line(0, '2026-11-05', 80.01, 'PANADERIA DEMO'), pg_temp.line(1, '2026-11-09', 80, 'PANADERIA DEMO'))),
  'missing->- | missing->-', 'M6 a cent off, or 4 days away: never matched');

-- M7. Generic bank words alone ("compra", "pago", "transf") do not make two texts alike.
SELECT pg_temp.eq(public.statement_words('COMPRA POS Transf. via MB a 0001234 PAGO'), ARRAY['pos']::text[],
  'M7 only the words that tell a text apart are compared');

SELECT pg_temp.eq((SELECT count(*) FROM public.account_balance_check() WHERE difference <> 0), 0::bigint, 'every balance matches its history');

ROLLBACK;
