-- Archive, reactivate and delete accounts (20261201380000_account_delete_reactivate.sql). A1-A6.
-- Run against a LOCAL database (npm run test:sql). Rolled back. Fictitious users and accounts.

BEGIN;

CREATE FUNCTION pg_temp.eq(actual anyelement, expected anyelement, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'FAIL %: expected %, got %', label, expected, actual; END IF;
  RAISE NOTICE 'ok  %', label;
END $$;
CREATE FUNCTION pg_temp.err(p_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_detail text;
BEGIN
  EXECUTE p_sql;
  RETURN NULL;
EXCEPTION WHEN others THEN
  GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL;
  RETURN coalesce(CASE WHEN v_detail LIKE '{%' THEN v_detail::jsonb->>'code' END, SQLERRM);
END $$;
CREATE FUNCTION pg_temp.exists_acc(p uuid) RETURNS boolean LANGUAGE sql SECURITY DEFINER AS $$
  SELECT EXISTS (SELECT 1 FROM public.accounts WHERE id = p)
$$;
CREATE FUNCTION pg_temp.active(p uuid) RETURNS boolean LANGUAGE sql SECURITY DEFINER AS $$
  SELECT is_active FROM public.accounts WHERE id = p
$$;
CREATE FUNCTION pg_temp.bal(p uuid) RETURNS numeric LANGUAGE sql SECURITY DEFINER AS $$
  SELECT current_balance FROM public.accounts WHERE id = p
$$;
GRANT EXECUTE ON FUNCTION pg_temp.eq(anyelement, anyelement, text), pg_temp.err(text), pg_temp.exists_acc(uuid), pg_temp.active(uuid), pg_temp.bal(uuid) TO authenticated;

INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-0000-0000-0000000000c5', 'c5@test.local'),
  ('00000000-0000-0000-0000-0000000000c6', 'c6@test.local');
INSERT INTO public.accounts (id, user_id, name, type, currency, credit_limit, initial_balance, current_balance, linked_card_id) VALUES
  ('c5000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000c5', 'Ahorro', 'savings', 'DOP', NULL, 5000, 5000, NULL),
  ('c5000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000c5', 'Vieja sin uso', 'savings', 'DOP', NULL, 0, 0, NULL),
  ('c5000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-0000000000c5', 'Visa', 'credit_card', 'DOP', 10000, 0, 0, NULL),
  ('c5000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-0000000000c5', 'Visa USD', 'credit_card', 'USD', NULL, 0, 0, 'c5000000-0000-0000-0000-000000000003'),
  ('c5000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-0000000000c5', 'Destino', 'savings', 'DOP', NULL, 0, 0, NULL),
  ('c6000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000c6', 'Ajena', 'savings', 'DOP', NULL, 100, 100, NULL),
  ('c5000000-0000-0000-0000-000000000006', '00000000-0000-0000-0000-0000000000c5', 'Master', 'credit_card', 'DOP', 20000, 0, 0, NULL),
  ('c5000000-0000-0000-0000-000000000007', '00000000-0000-0000-0000-0000000000c5', 'Master USD', 'credit_card', 'USD', NULL, 0, 0, 'c5000000-0000-0000-0000-000000000006');

SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c5","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
DO $$ BEGIN
  -- A transfer Ahorro -> Destino: both now have history.
  PERFORM public.save_transaction('{"type":"transfer","account_id":"c5000000-0000-0000-0000-000000000001","transfer_to_account_id":"c5000000-0000-0000-0000-000000000005","amount":1000,"date":"2026-12-01"}');

  -- A1. No direct DELETE through the API any more (it cascaded movements and moved other balances).
  PERFORM pg_temp.eq(pg_temp.err($q$DELETE FROM public.accounts WHERE id = 'c5000000-0000-0000-0000-000000000005'$q$) LIKE 'permission denied%', true, 'A1 direct DELETE refused');
  PERFORM pg_temp.eq(pg_temp.bal('c5000000-0000-0000-0000-000000000001'), 4000::numeric, 'A1 other balances untouched');

  -- A2. An account with movements (even only as a destination) cannot be deleted: archive it.
  PERFORM pg_temp.eq(pg_temp.err($q$SELECT public.delete_account('c5000000-0000-0000-0000-000000000005')$q$), 'ybank.account_has_movements', 'A2 destination with history refused');
  PERFORM pg_temp.eq(pg_temp.exists_acc('c5000000-0000-0000-0000-000000000005'), true, 'A2 still there');

  -- A3. An account without movements is deleted.
  PERFORM public.delete_account('c5000000-0000-0000-0000-000000000002');
  PERFORM pg_temp.eq(pg_temp.exists_acc('c5000000-0000-0000-0000-000000000002'), false, 'A3 deleted');

  -- A4. A dual card goes with its dollar side; the dollar side alone cannot be deleted.
  PERFORM pg_temp.eq(pg_temp.err($q$SELECT public.delete_account('c5000000-0000-0000-0000-000000000004')$q$), 'ybank.delete_dollar_side', 'A4 dollar side alone refused');
  PERFORM public.delete_account('c5000000-0000-0000-0000-000000000003');
  PERFORM pg_temp.eq(pg_temp.exists_acc('c5000000-0000-0000-0000-000000000003') OR pg_temp.exists_acc('c5000000-0000-0000-0000-000000000004'), false, 'A4 card and dollar side deleted');

  -- A5. Archive and reactivate keep the history and the balance.
  PERFORM public.archive_account('c5000000-0000-0000-0000-000000000001');
  PERFORM pg_temp.eq(pg_temp.active('c5000000-0000-0000-0000-000000000001'), false, 'A5 archived');
  PERFORM public.reactivate_account('c5000000-0000-0000-0000-000000000001');
  PERFORM pg_temp.eq(pg_temp.active('c5000000-0000-0000-0000-000000000001'), true, 'A5 reactivated');
  PERFORM pg_temp.eq(pg_temp.bal('c5000000-0000-0000-0000-000000000001'), 4000::numeric, 'A5 same balance');

  -- A7. A dual card is archived and reactivated with its dollar side (regression: both rows in one
  -- UPDATE clashed with trg_accounts_card_link).
  PERFORM public.archive_account('c5000000-0000-0000-0000-000000000006');
  PERFORM pg_temp.eq(pg_temp.active('c5000000-0000-0000-0000-000000000006'), false, 'A7 dual card archived');
  PERFORM pg_temp.eq(pg_temp.active('c5000000-0000-0000-0000-000000000007'), false, 'A7 its dollar side too');
  PERFORM public.reactivate_account('c5000000-0000-0000-0000-000000000006');
  PERFORM pg_temp.eq(pg_temp.active('c5000000-0000-0000-0000-000000000006') AND pg_temp.active('c5000000-0000-0000-0000-000000000007'), true, 'A7 both reactivated');
  PERFORM pg_temp.eq(pg_temp.err($q$SELECT public.archive_account('c5000000-0000-0000-0000-000000000007')$q$), 'ybank.account_not_found', 'A7 the dollar side alone is not managed');

  -- A6. Someone else's account: not found, nothing changes.
  PERFORM pg_temp.eq(pg_temp.err($q$SELECT public.delete_account('c6000000-0000-0000-0000-000000000001')$q$), 'ybank.account_not_found', 'A6 cannot delete another user''s');
  PERFORM pg_temp.eq(pg_temp.err($q$SELECT public.archive_account('c6000000-0000-0000-0000-000000000001')$q$), 'ybank.account_not_found', 'A6 cannot archive another user''s');
  PERFORM pg_temp.eq(pg_temp.exists_acc('c6000000-0000-0000-0000-000000000001'), true, 'A6 still there');
  PERFORM pg_temp.eq(pg_temp.active('c6000000-0000-0000-0000-000000000001'), true, 'A6 still active');
END $$;
RESET ROLE;

DO $$ BEGIN
  PERFORM pg_temp.eq((SELECT count(*) FROM public.account_balance_check() WHERE difference <> 0), 0::bigint, 'every balance matches its history');
END $$;

ROLLBACK;
