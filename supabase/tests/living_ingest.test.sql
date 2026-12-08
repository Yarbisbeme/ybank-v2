-- Living ingest (migration 20261208200000, docs/propuestas/ingesta-viva.md). Run against a LOCAL
-- database only; rolled back. Fictitious data.

BEGIN;

CREATE FUNCTION pg_temp.eq(actual anyelement, expected anyelement, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'FAIL %: expected %, got %', label, expected, actual; END IF;
  RAISE NOTICE 'ok  %', label;
END $$;

CREATE FUNCTION pg_temp.ingest(p_key text, p_event jsonb) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_id uuid;
BEGIN
  SELECT r.email_id INTO v_id FROM public.ingestion_receive('ffffffffffff', p_key, 'alertas@demo-bank.test', 's', now(), 'raw/' || p_key) r;
  RETURN public.ingest_bank_transaction(v_id, jsonb_build_object('status', 'parsed', 'confidence', 0.95, 'parserVersion', 'core-test',
    'bankId', 'demo', 'templateId', 't', 'trace', '[]'::jsonb, 'event', p_event));
END $$;

-- The movement an email became, as "description | category key | tags (sorted)".
CREATE FUNCTION pg_temp.shown(p_key text) RETURNS text LANGUAGE sql AS $$
  SELECT t.description || ' | ' || coalesce(c.key, '-') || ' | ' ||
         coalesce((SELECT string_agg(g.name, ',' ORDER BY g.name) FROM public.transaction_tags tt JOIN public.tags g ON g.id = tt.tag_id WHERE tt.transaction_id = t.id), '-')
  FROM public.inbound_emails e JOIN public.transactions t ON t.id = e.transaction_id
  LEFT JOIN public.categories c ON c.id = t.category_id
  WHERE e.dedupe_key = p_key
$$;

CREATE FUNCTION pg_temp.tx(p_key text) RETURNS uuid LANGUAGE sql AS $$
  SELECT e.transaction_id FROM public.inbound_emails e WHERE e.dedupe_key = p_key
$$;

CREATE FUNCTION pg_temp.cat(p_key text) RETURNS uuid LANGUAGE sql AS $$
  SELECT id FROM public.categories WHERE user_id IS NULL AND key = p_key
$$;

INSERT INTO auth.users (id, email) VALUES ('00000000-0000-0000-0000-0000000000f1', 'living@test.local');
INSERT INTO public.profiles (id) VALUES ('00000000-0000-0000-0000-0000000000f1') ON CONFLICT (id) DO NOTHING;
INSERT INTO public.accounts (id, user_id, name, type, currency, credit_limit, initial_balance, current_balance, last_4_digits, institution_id) VALUES
  ('4f000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000f1', 'Ahorro', 'savings', 'DOP', NULL, 90000, 90000, '1111',
   (SELECT id FROM public.institutions WHERE bank_code = 'lafise')),
  ('4f000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000f1', 'Visa US$', 'credit_card', 'USD', 900, 0, 0, '2222', NULL),
  ('4f000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-0000000000f1', 'QIK DOP', 'savings', 'DOP', NULL, 0, 0, '4444', NULL),
  ('4f000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-0000000000f1', 'Clásica', 'credit_card', 'DOP', 20000, -5000, -5000, '5555', NULL);
INSERT INTO public.ingestion_addresses (user_id, alias) VALUES ('00000000-0000-0000-0000-0000000000f1', 'ffffffffffff');

-- ---------------------------------------------------------------- C0: the catalog points at real categories
SELECT pg_temp.eq((SELECT count(*) FROM public.merchant_catalog m WHERE pg_temp.cat(m.category_key) IS NULL), 0::bigint,
  'C0 every catalog entry names an existing system category');
SELECT pg_temp.eq(public.merchant_key('UBER *TRIP HELP.UBER.COM'), 'uber trip help uber com', 'C0 merchant key drops punctuation');
SELECT pg_temp.eq(public.merchant_key('COLMADO LA ESQUINA 23 STO DGO'), 'colmado la esquina sto dgo', 'C0 merchant key drops tokens with digits');

SET LOCAL ROLE service_role;

-- ---------------------------------------------------------------- D: descriptions, catalog and templates
-- 2026-12-02 is a Wednesday; 2026-12-05 a Saturday; 2026-12-06 a Sunday.
SELECT pg_temp.ingest('p-uber', '{"eventType":"purchase","amount":"350.00","currency":"DOP","occurredOn":"2026-12-02","accountLast4":"1111","merchant":"UBER *TRIP HELP.UBER.COM"}');
SELECT pg_temp.eq(pg_temp.shown('p-uber'), 'Uber | ride_hailing | -', 'D1 catalog: clean name and category');
SELECT pg_temp.eq((SELECT match_key FROM public.transactions WHERE id = pg_temp.tx('p-uber')), 'uber trip help uber com', 'D1 key stored on the movement');

SELECT pg_temp.ingest('p-col-1', '{"eventType":"purchase","amount":"200.00","currency":"DOP","occurredOn":"2026-12-05","accountLast4":"1111","merchant":"COLMADO LA ESQUINA"}');
SELECT pg_temp.eq(pg_temp.shown('p-col-1'), 'Colmado La Esquina | - | fin de semana', 'D2 unknown merchant: title case, no category; Saturday tag');

SELECT pg_temp.ingest('p-amz', '{"eventType":"purchase","amount":"25.00","currency":"USD","occurredOn":"2026-12-02","accountLast4":"2222","merchant":"AMAZON MKTPLACE PMTS"}');
SELECT pg_temp.eq(pg_temp.shown('p-amz'), 'Amazon | shopping | en dólares', 'D3 dollar purchase tagged');

SELECT pg_temp.ingest('t-own', '{"eventType":"transfer_out","amount":"600.00","currency":"DOP","occurredOn":"2026-12-02","accountLast4":"1111","counterpartyLast4":"4444","counterpartyName":"Living"}');
SELECT pg_temp.eq(pg_temp.shown('t-own'), 'A QIK DOP | - | -', 'D4 to an own account: its name');
SELECT pg_temp.eq((SELECT match_key FROM public.transactions WHERE id = pg_temp.tx('t-own')), NULL::text, 'D4 own transfers get no key (a nickname names several accounts)');

SELECT pg_temp.ingest('t-3rd', '{"eventType":"transfer_out","amount":"1500.00","currency":"DOP","occurredOn":"2026-12-02","accountLast4":"1111","counterpartyName":"SANDY MARIA"}');
SELECT pg_temp.eq(pg_temp.shown('t-3rd'), 'A Sandy Maria | - | -', 'D5 to a third party: their name');
SELECT pg_temp.eq((SELECT transfer_kind || ' ' || amount FROM public.transactions WHERE id = pg_temp.tx('t-3rd')), 'third_party 1503.00', 'D5 still taxed as before (0.20 %)');

SELECT pg_temp.ingest('c-pay', '{"eventType":"card_payment","amount":"2000.00","currency":"DOP","occurredOn":"2026-12-02","accountLast4":"5555","counterpartyLast4":"1111"}');
SELECT pg_temp.eq(pg_temp.shown('c-pay'), 'Pago a Clásica | - | -', 'D6 card payment names the card');

SELECT pg_temp.ingest('t-in', '{"eventType":"transfer_in","amount":"800.00","currency":"DOP","occurredOn":"2026-12-02","accountLast4":"1111","counterpartyName":"JUAN PEREZ"}');
SELECT pg_temp.eq(pg_temp.shown('t-in'), 'De Juan Perez | - | -', 'D7 money in names the sender');

SELECT pg_temp.ingest('r-amz', '{"eventType":"reversal","amount":"10.00","currency":"USD","occurredOn":"2026-12-03","accountLast4":"2222","merchant":"AMAZON MKTPLACE PMTS"}');
SELECT pg_temp.eq(pg_temp.shown('r-amz'), 'Devolución de Amazon | refunds | -', 'D8 reversal: a refund');

SELECT pg_temp.ingest('f-fee', '{"eventType":"fee","amount":"100.00","currency":"DOP","occurredOn":"2026-12-02","accountLast4":"1111"}');
SELECT pg_temp.eq(pg_temp.shown('f-fee') LIKE 'Comisión de % | bank_fees | -', true, 'D9 fee names the bank, bank fees');

-- ---------------------------------------------------------------- T: automatic tags
SELECT pg_temp.ingest('s-1', '{"eventType":"purchase","amount":"500.00","currency":"DOP","occurredOn":"2026-11-02","accountLast4":"1111","merchant":"NETFLIX.COM"}');
SELECT pg_temp.ingest('s-2', '{"eventType":"purchase","amount":"520.00","currency":"DOP","occurredOn":"2026-12-02","accountLast4":"1111","merchant":"NETFLIX.COM"}');
SELECT pg_temp.eq(pg_temp.shown('s-1'), 'Netflix | subscriptions | -', 'T1 first charge: no subscription tag yet');
SELECT pg_temp.eq(pg_temp.shown('s-2'), 'Netflix | subscriptions | suscripción', 'T1 a month later, about the same: subscription');

SELECT pg_temp.ingest('q-1', '{"eventType":"transfer_in","amount":"30000.00","currency":"DOP","occurredOn":"2026-11-15","accountLast4":"1111","counterpartyName":"EMPRESA DEMO SRL"}');
SELECT pg_temp.ingest('q-2', '{"eventType":"transfer_in","amount":"30000.00","currency":"DOP","occurredOn":"2026-11-30","accountLast4":"1111","counterpartyName":"EMPRESA DEMO SRL"}');
SELECT pg_temp.eq(pg_temp.shown('q-2'), 'De Empresa Demo Srl | - | quincena', 'T2 the same sender around the 15th and the 30th: payday');

-- A renamed automatic tag keeps working.
UPDATE public.tags SET name = 'finde' WHERE user_id = '00000000-0000-0000-0000-0000000000f1' AND auto_key = 'weekend';
SELECT pg_temp.ingest('w-2', '{"eventType":"purchase","amount":"90.00","currency":"DOP","occurredOn":"2026-12-06","accountLast4":"1111","merchant":"HELADERIA DEMO"}');
SELECT pg_temp.eq(pg_temp.shown('w-2'), 'Heladeria Demo | - | finde', 'T3 renamed weekend tag still used');
SELECT pg_temp.eq((SELECT count(*) FROM public.tags WHERE user_id = '00000000-0000-0000-0000-0000000000f1' AND auto_key IS NOT NULL), 4::bigint,
  'T3 one tag per automatic key');

-- ---------------------------------------------------------------- L: learning from the person
SELECT pg_temp.eq((SELECT count(*) FROM public.merchant_rules WHERE user_id = '00000000-0000-0000-0000-0000000000f1'), 0::bigint,
  'L0 recording emails teaches nothing');

-- Two more from the same shop: one still without a category, one the person already put in Restaurants.
SELECT pg_temp.ingest('p-col-2', '{"eventType":"purchase","amount":"150.00","currency":"DOP","occurredOn":"2026-12-02","accountLast4":"1111","merchant":"COLMADO LA ESQUINA"}');
SELECT pg_temp.ingest('p-col-3', '{"eventType":"purchase","amount":"75.00","currency":"DOP","occurredOn":"2026-12-03","accountLast4":"1111","merchant":"COLMADO LA ESQUINA"}');
UPDATE public.transactions SET category_id = pg_temp.cat('restaurants') WHERE id = pg_temp.tx('p-col-3');
SET CONSTRAINTS ALL IMMEDIATE;
SET CONSTRAINTS ALL DEFERRED;

CREATE TEMP TABLE before_balances AS SELECT id, current_balance FROM public.accounts WHERE user_id = '00000000-0000-0000-0000-0000000000f1';
GRANT SELECT ON before_balances TO authenticated;

-- The person names the first one "Colmado" and puts it in Groceries.
RESET ROLE;
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000f1","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
SELECT public.save_transaction(jsonb_build_object('id', pg_temp.tx('p-col-1'), 'type', 'expense', 'account_id', '4f000000-0000-0000-0000-000000000001',
  'amount', 200, 'date', '2026-12-05', 'description', 'Colmado', 'category_id', pg_temp.cat('groceries'))) IS NOT NULL;
SET CONSTRAINTS ALL IMMEDIATE;
SET CONSTRAINTS ALL DEFERRED;

SELECT pg_temp.eq((SELECT label || ' | ' || last_applied_count FROM public.merchant_rules
                   WHERE match_key = 'colmado la esquina' AND tx_type = 'expense'), 'Colmado | 1', 'L1 the lesson is remembered (one earlier movement completed)');
SELECT pg_temp.eq((SELECT category_id = pg_temp.cat('groceries') FROM public.merchant_rules WHERE match_key = 'colmado la esquina'), true, 'L1 with its category');
SELECT pg_temp.eq((SELECT cardinality(tag_ids) FROM public.merchant_rules WHERE match_key = 'colmado la esquina'), 0, 'L1 automatic tags are not learned');
SELECT pg_temp.eq(pg_temp.shown('p-col-2'), 'Colmado | groceries | -', 'L2 the earlier one without category is completed');
SELECT pg_temp.eq(pg_temp.shown('p-col-3'), 'Colmado La Esquina | restaurants | -', 'L2 the one the person already categorised is left alone');
SELECT pg_temp.eq((SELECT count(*) FROM public.accounts a JOIN before_balances b ON b.id = a.id WHERE a.current_balance <> b.current_balance), 0::bigint,
  'L2 no balance changed');

RESET ROLE;
SET LOCAL ROLE service_role;
SELECT pg_temp.ingest('p-col-4', '{"eventType":"purchase","amount":"60.00","currency":"DOP","occurredOn":"2026-12-07","accountLast4":"1111","merchant":"COLMADO LA ESQUINA"}');
SELECT pg_temp.eq(pg_temp.shown('p-col-4'), 'Colmado | groceries | -', 'L3 the next email comes as taught');
SELECT pg_temp.eq((SELECT count(*) FROM public.merchant_rules WHERE user_id = '00000000-0000-0000-0000-0000000000f1'), 1::bigint,
  'L3 ingestion still teaches nothing on its own');

RESET ROLE;
SELECT pg_temp.eq((SELECT count(*) FROM public.account_balance_check() c
                   JOIN public.accounts a ON a.id = c.account_id
                   WHERE a.user_id = '00000000-0000-0000-0000-0000000000f1' AND c.difference <> 0), 0::bigint,
  'every balance still matches its history');

ROLLBACK;
