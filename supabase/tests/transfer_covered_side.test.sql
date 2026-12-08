-- transactions.covered_side (migration 20261208600000): a transfer side that does not move its
-- account, because that account's opening balance already holds it. Run against a LOCAL database
-- only; rolled back. Fictitious data.

BEGIN;

CREATE FUNCTION pg_temp.eq(actual anyelement, expected anyelement, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'FAIL %: expected %, got %', label, expected, actual; END IF;
  RAISE NOTICE 'ok  %', label;
END $$;

CREATE FUNCTION pg_temp.bal(p uuid) RETURNS numeric LANGUAGE sql AS $$ SELECT current_balance FROM public.accounts WHERE id = p $$;
CREATE FUNCTION pg_temp.diffs() RETURNS bigint LANGUAGE sql AS $$
  SELECT count(*) FROM public.account_balance_check() c JOIN public.accounts a ON a.id = c.account_id
  WHERE a.user_id = '00000000-0000-0000-0000-0000000000cd' AND c.difference <> 0
$$;

INSERT INTO auth.users (id, email) VALUES ('00000000-0000-0000-0000-0000000000cd', 'covered-side@test.local');
INSERT INTO public.accounts (id, user_id, name, type, currency, credit_limit, initial_balance, current_balance) VALUES
  ('cd000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-0000000000cd', 'Nómina', 'savings', 'DOP', NULL, 1000, 1000),
  ('cd000000-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-0000000000cd', 'Ahorro', 'savings', 'DOP', NULL, 500, 500),
  ('cd000000-0000-0000-0000-00000000000c', '00000000-0000-0000-0000-0000000000cd', 'Otra', 'savings', 'DOP', NULL, 0, 0),
  ('cd000000-0000-0000-0000-00000000000d', '00000000-0000-0000-0000-0000000000cd', 'Tarjeta', 'credit_card', 'DOP', 9000, -2000, -2000);

DO $$
DECLARE
  a uuid := 'cd000000-0000-0000-0000-00000000000a';
  b uuid := 'cd000000-0000-0000-0000-00000000000b';
  c uuid := 'cd000000-0000-0000-0000-00000000000c';
  d uuid := 'cd000000-0000-0000-0000-00000000000d';
  t1 uuid;
  t2 uuid;
  t3 uuid;
  v_err text;
BEGIN
  -- S1. Nómina -> Ahorro, but Ahorro's opening balance already holds it.
  INSERT INTO public.transactions (user_id, account_id, transfer_to_account_id, type, amount, target_amount, description, date, covered_side)
  VALUES ('00000000-0000-0000-0000-0000000000cd', a, b, 'transfer', 100, 100, 'A Ahorro', '2026-11-02', 'destination') RETURNING id INTO t1;
  PERFORM pg_temp.eq(pg_temp.bal(a), 900::numeric, 'S1 the source pays');
  PERFORM pg_temp.eq(pg_temp.bal(b), 500::numeric, 'S1 the covered destination does not move');
  PERFORM pg_temp.eq(pg_temp.diffs(), 0::bigint, 'S1 history matches every balance');

  -- S2. The other way: money that arrived in Nómina from Ahorro, already inside Ahorro's balance.
  INSERT INTO public.transactions (user_id, account_id, transfer_to_account_id, type, amount, target_amount, description, date, covered_side)
  VALUES ('00000000-0000-0000-0000-0000000000cd', b, a, 'transfer', 50, 50, 'De Ahorro', '2026-11-03', 'source') RETURNING id INTO t2;
  PERFORM pg_temp.eq(pg_temp.bal(a), 950::numeric, 'S2 the destination receives');
  PERFORM pg_temp.eq(pg_temp.bal(b), 500::numeric, 'S2 the covered source does not move');
  PERFORM pg_temp.eq(pg_temp.diffs(), 0::bigint, 'S2 history matches');

  -- S3. Editing the amount moves only the uncovered side.
  UPDATE public.transactions SET amount = 120, target_amount = 120 WHERE id = t1;
  PERFORM pg_temp.eq(pg_temp.bal(a) || ' ' || pg_temp.bal(b), '930 500', 'S3 a new amount: only the source moves');
  PERFORM pg_temp.eq(pg_temp.diffs(), 0::bigint, 'S3 history matches');

  -- S4. Sent to another account instead: that account is not covered, it receives it.
  UPDATE public.transactions SET transfer_to_account_id = c WHERE id = t1;
  PERFORM pg_temp.eq((SELECT covered_side FROM public.transactions WHERE id = t1), NULL::text, 'S4 the covered mark goes with the old account');
  PERFORM pg_temp.eq(pg_temp.bal(b) || ' ' || pg_temp.bal(c), '500 120', 'S4 the new destination receives it, the old one never moved');
  PERFORM pg_temp.eq(pg_temp.diffs(), 0::bigint, 'S4 history matches');

  -- S5. Deleting a covered transfer undoes only what it moved.
  DELETE FROM public.transactions WHERE id = t2;
  PERFORM pg_temp.eq(pg_temp.bal(a) || ' ' || pg_temp.bal(b), '880 500', 'S5 deleted: the destination gives it back, the covered source stays');
  PERFORM pg_temp.eq(pg_temp.diffs(), 0::bigint, 'S5 history matches');

  -- S6. Balance at a past date ignores what never moved the account.
  INSERT INTO public.transactions (user_id, account_id, transfer_to_account_id, type, amount, target_amount, description, date, covered_side)
  VALUES ('00000000-0000-0000-0000-0000000000cd', a, b, 'transfer', 40, 40, 'A Ahorro', '2026-11-20', 'destination');
  PERFORM pg_temp.eq(public.account_balance_at(b, '2026-11-10'), 500::numeric, 'S6 balance_at does not take back a covered arrival');

  -- S7. A covered payment to a card is not a payment since its cut-off.
  INSERT INTO public.transactions (user_id, account_id, transfer_to_account_id, type, amount, target_amount, description, date, covered_side)
  VALUES ('00000000-0000-0000-0000-0000000000cd', a, d, 'transfer', 300, 300, 'Pago tarjeta', '2026-11-25', 'destination') RETURNING id INTO t3;
  PERFORM pg_temp.eq(public.card_payments_since(d, '2026-11-01'), 0::numeric, 'S7 not counted as a card payment since the cut-off');
  PERFORM pg_temp.eq(pg_temp.bal(d), -2000::numeric, 'S7 the card does not move');
  PERFORM pg_temp.eq(pg_temp.diffs(), 0::bigint, 'S7 history matches');

  -- S8. Only transfers can have a covered side.
  BEGIN
    INSERT INTO public.transactions (user_id, account_id, type, amount, description, date, covered_side)
    VALUES ('00000000-0000-0000-0000-0000000000cd', a, 'expense', 10, 'Café', '2026-11-26', 'source');
    v_err := 'accepted';
  EXCEPTION WHEN check_violation THEN v_err := 'refused';
  END;
  PERFORM pg_temp.eq(v_err, 'refused', 'S8 an expense cannot be covered');
END $$;

ROLLBACK;
