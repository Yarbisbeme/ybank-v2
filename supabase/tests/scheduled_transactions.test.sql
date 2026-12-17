-- Scheduled movements (migration 20261215100000_scheduled_transactions, scenarios in
-- docs/propuestas/movimientos-programados.md): dates, the 06:05 engine, confirming, skipping,
-- pausing, and who sees what. Run against a LOCAL database only; rolled back. Fictitious data.
-- The engine takes the day as an argument here, so every date is relative to today_rd().

BEGIN;

CREATE FUNCTION pg_temp.eq(actual anyelement, expected anyelement, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'FAIL %: expected %, got %', label, expected, actual; END IF;
  RAISE NOTICE 'ok  %', label;
END $$;

-- What a call raised: its ybank code, or 'ok'.
CREATE FUNCTION pg_temp.code_of(p_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE d text;
BEGIN
  EXECUTE p_sql;
  RETURN 'ok';
EXCEPTION WHEN OTHERS THEN
  GET STACKED DIAGNOSTICS d = PG_EXCEPTION_DETAIL;
  RETURN coalesce(nullif(d, '')::jsonb ->> 'code', SQLSTATE);
END $$;
GRANT EXECUTE ON FUNCTION pg_temp.code_of(text), pg_temp.eq(anyelement, anyelement, text) TO authenticated;

CREATE FUNCTION pg_temp.as_user(p_id text) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', p_id, 'role', 'authenticated')::text, true)
$$;
GRANT EXECUTE ON FUNCTION pg_temp.as_user(text) TO authenticated;

CREATE FUNCTION pg_temp.balance(p_id uuid) RETURNS numeric LANGUAGE sql SECURITY DEFINER AS $$
  SELECT current_balance FROM public.accounts WHERE id = p_id
$$;
GRANT EXECUTE ON FUNCTION pg_temp.balance(uuid) TO authenticated;

CREATE FUNCTION pg_temp.rule_id(p_client uuid) RETURNS uuid LANGUAGE sql SECURITY DEFINER AS $$
  SELECT id FROM public.scheduled_transactions WHERE client_id = p_client
$$;
CREATE FUNCTION pg_temp.pending_occurrence(p_client uuid) RETURNS uuid LANGUAGE sql SECURITY DEFINER AS $$
  SELECT o.id FROM public.scheduled_occurrences o JOIN public.scheduled_transactions s ON s.id = o.schedule_id
  WHERE s.client_id = p_client AND o.status = 'pending' ORDER BY o.due_date LIMIT 1
$$;
GRANT EXECUTE ON FUNCTION pg_temp.rule_id(uuid), pg_temp.pending_occurrence(uuid) TO authenticated;

INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-0000-0000-0000000005c1', 'sched-a@test.local'),
  ('00000000-0000-0000-0000-0000000005c2', 'sched-b@test.local');

INSERT INTO public.accounts (id, user_id, name, type, currency, initial_balance, current_balance, credit_limit) VALUES
  ('5c000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000005c1', 'Efectivo prog', 'cash', 'DOP', 1000, 1000, NULL),
  ('5c000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000005c1', 'Ahorros prog', 'savings', 'DOP', 100000, 100000, NULL),
  ('5c000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-0000000005c1', 'Poco saldo', 'savings', 'DOP', 100, 100, NULL),
  ('5c000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-0000000005c1', 'Tarjeta prog', 'credit_card', 'DOP', -900, -900, 1000),
  ('5c000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-0000000005c1', 'Para archivar', 'savings', 'DOP', 5000, 5000, NULL),
  ('5c000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-0000000005c2', 'Ajena', 'savings', 'DOP', 5000, 5000, NULL);

-- ---------------------------------------------------------------- E1 dates
SELECT pg_temp.eq(
  (SELECT array_agg(d) FROM public.schedule_dates('monthly', NULL, 31::smallint, '2027-01-01', NULL, '2027-01-01', '2027-04-30') d),
  ARRAY['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30']::date[],
  'E1 monthly on the 31st falls on the last day of shorter months');
SELECT pg_temp.eq(
  (SELECT array_agg(d) FROM public.schedule_dates('monthly', NULL, 31::smallint, '2028-02-01', NULL, '2028-02-01', '2028-02-29') d),
  ARRAY['2028-02-29']::date[],
  'E1 leap year: February 29');
SELECT pg_temp.eq(
  (SELECT array_agg(d) FROM public.schedule_dates('semimonthly', NULL, NULL, '2027-02-01', NULL, '2027-02-01', '2027-03-31') d),
  ARRAY['2027-02-15', '2027-02-28', '2027-03-15', '2027-03-31']::date[],
  'E1 quincena: the 15th and the last day of each month');
SELECT pg_temp.eq(
  (SELECT array_agg(d) FROM public.schedule_dates('daily', ARRAY[1,2,3,4,5]::smallint[], NULL, '2027-01-01', NULL, '2027-01-01', '2027-01-10') d),
  ARRAY['2027-01-01', '2027-01-04', '2027-01-05', '2027-01-06', '2027-01-07', '2027-01-08']::date[],
  'E1 daily Monday to Friday skips the weekend');
SELECT pg_temp.eq(
  (SELECT count(*) FROM public.schedule_dates('weekly', ARRAY[2]::smallint[], NULL, '2027-01-01', '2027-01-20', '2027-01-01', '2027-03-01') d),
  3::bigint,
  'E1 weekly stops at the end date');

-- ---------------------------------------------------------------- E2 the form's preview and its errors
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000005c1');
SET LOCAL ROLE authenticated;

SELECT pg_temp.eq(
  (SELECT count(*) FROM public.schedule_next_dates('{"frequency":"daily","weekdays":[1,2,3,4,5]}'::jsonb)),
  5::bigint, 'E2 the form gets the next 5 dates');
SELECT pg_temp.eq(
  (SELECT min(d) FROM public.schedule_next_dates('{"frequency":"daily"}'::jsonb) d),
  public.today_rd(), 'E2 a daily rule from today shows today first');
SELECT pg_temp.eq(
  (SELECT min(d) FROM public.schedule_next_dates(jsonb_build_object('frequency', 'daily', 'starts_on', public.today_rd() - 10)) d),
  public.today_rd(), 'E2 a start date in the past shows from today, never earlier');
SELECT pg_temp.eq(pg_temp.code_of($$SELECT public.schedule_next_dates('{"frequency":"daily","weekdays":[]}'::jsonb)$$),
  'ybank.schedule_invalid_rule', 'E2 no weekday chosen is refused');
SELECT pg_temp.eq(pg_temp.code_of($$SELECT public.schedule_next_dates('{"frequency":"daily","weekdays":[1,9]}'::jsonb)$$),
  'ybank.schedule_invalid_rule', 'E2 a weekday outside 1..7 is refused');
SELECT pg_temp.eq(pg_temp.code_of($$SELECT public.schedule_next_dates('{"frequency":"monthly","month_day":32}'::jsonb)$$),
  'ybank.schedule_invalid_rule', 'E2 day 32 is refused');
SELECT pg_temp.eq(pg_temp.code_of($$SELECT public.schedule_next_dates('{"frequency":"hourly"}'::jsonb)$$),
  'ybank.schedule_invalid_rule', 'E2 an unknown frequency is refused');

-- ---------------------------------------------------------------- E3 create: today's movement, defaults, retries
DO $$
DECLARE
  v uuid;
  v2 uuid;
  t record;
BEGIN
  -- Bus fare from cash, every day: the movement being typed is today's.
  v := public.save_schedule(jsonb_build_object(
    'client_id', '5c100000-0000-0000-0000-000000000001', 'type', 'expense',
    'account_id', '5c000000-0000-0000-0000-000000000001', 'amount', 150, 'description', 'Transporte',
    'frequency', 'daily', 'weekdays', '[1,2,3,4,5,6,7]'::jsonb));
  PERFORM pg_temp.eq((SELECT mode FROM public.scheduled_transactions WHERE id = v), 'auto', 'E3 a cash account defaults to recording on its own');
  SELECT * INTO t FROM public.transactions x
  WHERE x.id = (SELECT o.transaction_id FROM public.scheduled_occurrences o WHERE o.schedule_id = v AND o.due_date = public.today_rd());
  PERFORM pg_temp.eq(t.date, public.today_rd(), 'E3 today''s movement is recorded when the rule is saved');
  PERFORM pg_temp.eq(t.origin, 'scheduled', 'E3 its origin is scheduled');
  PERFORM pg_temp.eq(pg_temp.balance('5c000000-0000-0000-0000-000000000001'), 850::numeric, 'E3 the balance moved once');

  v2 := public.save_schedule(jsonb_build_object(
    'client_id', '5c100000-0000-0000-0000-000000000001', 'type', 'expense',
    'account_id', '5c000000-0000-0000-0000-000000000001', 'amount', 150, 'frequency', 'daily'));
  PERFORM pg_temp.eq(v2, v, 'E3 a retry with the same client_id returns the same rule');
  PERFORM pg_temp.eq(pg_temp.balance('5c000000-0000-0000-0000-000000000001'), 850::numeric, 'E3 the retry records nothing');

  -- A savings account defaults to asking; a start in the past records nothing old.
  v := public.save_schedule(jsonb_build_object(
    'client_id', '5c100000-0000-0000-0000-000000000002', 'type', 'income',
    'account_id', '5c000000-0000-0000-0000-000000000002', 'amount', 3000, 'description', 'Ingreso extra',
    'frequency', 'daily', 'starts_on', public.today_rd() - 10, 'mode', 'ask'));
  PERFORM pg_temp.eq((SELECT generate_from FROM public.scheduled_transactions WHERE id = v), public.today_rd(), 'E3 a past start date begins today');
  PERFORM pg_temp.eq((SELECT count(*) FROM public.transactions x JOIN public.scheduled_occurrences o ON o.transaction_id = x.id
                      WHERE o.schedule_id = v AND x.date < public.today_rd()), 0::bigint, 'E3 no movement with a past date');

  v := public.save_schedule(jsonb_build_object(
    'client_id', '5c100000-0000-0000-0000-000000000003', 'type', 'expense',
    'account_id', '5c000000-0000-0000-0000-000000000002', 'amount', 500,
    'frequency', 'monthly', 'month_day', 31, 'starts_on', public.today_rd() + 1));
  PERFORM pg_temp.eq((SELECT mode FROM public.scheduled_transactions WHERE id = v), 'ask', 'E3 a bank account defaults to asking');
  PERFORM pg_temp.eq((SELECT count(*) FROM public.scheduled_occurrences WHERE schedule_id = v), 0::bigint, 'E3 a rule that starts later creates nothing today');
END $$;

SELECT pg_temp.eq(pg_temp.code_of($$SELECT public.save_schedule(jsonb_build_object(
    'client_id', gen_random_uuid(), 'type', 'expense', 'account_id', '5c000000-0000-0000-0000-0000000000b1', 'amount', 10, 'frequency', 'daily'))$$),
  'ybank.account_not_found', 'E3 someone else''s account is refused');
SELECT pg_temp.eq(pg_temp.code_of($$SELECT public.save_schedule(jsonb_build_object(
    'client_id', gen_random_uuid(), 'type', 'expense', 'account_id', '5c000000-0000-0000-0000-000000000002', 'amount', 0, 'frequency', 'daily'))$$),
  'ybank.amount_must_be_positive', 'E3 amount 0 is refused');
SELECT pg_temp.eq(pg_temp.code_of($$SELECT public.save_schedule(jsonb_build_object(
    'client_id', gen_random_uuid(), 'type', 'expense', 'account_id', '5c000000-0000-0000-0000-000000000002', 'amount', 10,
    'frequency', 'monthly', 'month_day', 31, 'starts_on', '2027-02-01', 'ends_on', '2027-02-10'))$$),
  'ybank.schedule_no_dates', 'E3 a rule that never falls on a date is refused');
SELECT pg_temp.eq(pg_temp.code_of($$SELECT public.save_schedule(jsonb_build_object(
    'type', 'expense', 'account_id', '5c000000-0000-0000-0000-000000000002', 'amount', 10, 'frequency', 'daily'))$$),
  'ybank.invalid_client_id', 'E3 a create without client_id is refused');

-- Nothing is written to the tables directly.
SELECT pg_temp.eq(pg_temp.code_of($$INSERT INTO public.scheduled_transactions (user_id, client_id, type, account_id, amount, mode, frequency, weekdays, starts_on, generate_from)
  VALUES ('00000000-0000-0000-0000-0000000005c1', gen_random_uuid(), 'expense', '5c000000-0000-0000-0000-000000000002', 1, 'auto', 'daily', '{1}', current_date, current_date)$$),
  '42501', 'E3 a direct insert is refused');

RESET ROLE;

-- ---------------------------------------------------------------- E4 the engine: idempotent, ask, auto
DO $$
DECLARE
  v_today date := public.today_rd();
  v_bus uuid := (SELECT id FROM public.scheduled_transactions WHERE client_id = '5c100000-0000-0000-0000-000000000001');
  v_extra uuid := (SELECT id FROM public.scheduled_transactions WHERE client_id = '5c100000-0000-0000-0000-000000000002');
  n integer;
BEGIN
  n := public.scheduled_tick(v_today + 1);
  PERFORM public.scheduled_tick(v_today + 1);
  PERFORM pg_temp.eq((SELECT count(*) FROM public.scheduled_occurrences WHERE schedule_id = v_bus AND due_date = v_today + 1), 1::bigint,
    'E4 running twice the same day leaves one occurrence');
  PERFORM pg_temp.eq((SELECT status FROM public.scheduled_occurrences WHERE schedule_id = v_bus AND due_date = v_today + 1), 'recorded',
    'E4 auto: recorded on its day');
  PERFORM pg_temp.eq(pg_temp.balance('5c000000-0000-0000-0000-000000000001'), 700::numeric, 'E4 auto: the balance moved once');
  PERFORM pg_temp.eq((SELECT id FROM public.transactions WHERE id = (SELECT transaction_id FROM public.scheduled_occurrences
                      WHERE schedule_id = v_bus AND due_date = v_today + 1)),
                     (SELECT id FROM public.scheduled_occurrences WHERE schedule_id = v_bus AND due_date = v_today + 1),
    'E4 the movement''s id is the occurrence''s id');

  PERFORM pg_temp.eq((SELECT status FROM public.scheduled_occurrences WHERE schedule_id = v_extra AND due_date = v_today + 1), 'pending',
    'E4 ask: pending on its day');
  -- Created today with a start ten days ago: today's income was the one typed (3000), nothing older.
  PERFORM pg_temp.eq(pg_temp.balance('5c000000-0000-0000-0000-000000000002'), 103000::numeric, 'E4 ask: no balance moves on its day');
  PERFORM pg_temp.eq((SELECT count(*) FROM public.scheduled_occurrences WHERE schedule_id = v_extra AND due_date < v_today), 0::bigint,
    'E4 nothing before today is filled in for a past start');
END $$;

-- ---------------------------------------------------------------- E5 confirm, another amount, undo
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000005c1');
SET LOCAL ROLE authenticated;
DO $$
DECLARE
  v_today date := public.today_rd();
  v_extra uuid := (SELECT id FROM public.scheduled_transactions WHERE client_id = '5c100000-0000-0000-0000-000000000002');
  v_occ uuid := (SELECT id FROM public.scheduled_occurrences WHERE schedule_id = v_extra AND due_date = v_today + 1);
  v_tx uuid;
BEGIN
  v_tx := public.confirm_occurrence(v_occ, 2500);
  PERFORM pg_temp.eq((SELECT amount FROM public.transactions WHERE id = v_tx), 2500::numeric, 'E5 confirmed with another amount');
  PERFORM pg_temp.eq((SELECT amount FROM public.scheduled_transactions WHERE id = v_extra), 3000::numeric, 'E5 the rule keeps its amount');
  PERFORM pg_temp.eq(pg_temp.balance('5c000000-0000-0000-0000-000000000002'), 105500::numeric, 'E5 the balance moved by what was confirmed');
  PERFORM pg_temp.eq(public.confirm_occurrence(v_occ), v_tx, 'E5 confirming twice returns the same movement');
  PERFORM pg_temp.eq(pg_temp.balance('5c000000-0000-0000-0000-000000000002'), 105500::numeric, 'E5 and does not record twice');

  PERFORM public.undo_occurrence(v_occ);
  PERFORM pg_temp.eq((SELECT status FROM public.scheduled_occurrences WHERE id = v_occ), 'pending', 'E5 undo: back to pending');
  PERFORM pg_temp.eq((SELECT count(*) FROM public.transactions WHERE id = v_tx), 0::bigint, 'E5 undo: the movement is gone');
  PERFORM pg_temp.eq(pg_temp.balance('5c000000-0000-0000-0000-000000000002'), 103000::numeric, 'E5 undo: the balance is back');

  -- A skipped day is not confirmed by mistake; undoing a future skip puts it back in the plan.
  PERFORM public.skip_occurrence(v_extra, v_today + 1);
  PERFORM pg_temp.eq(pg_temp.code_of(format('SELECT public.confirm_occurrence(%L)', v_occ)),
    'ybank.occurrence_skipped', 'E5 a skipped day cannot be confirmed');
  PERFORM public.unskip_occurrence(v_extra, v_today + 1);
  PERFORM pg_temp.eq((SELECT count(*) FROM public.scheduled_occurrences WHERE id = v_occ), 0::bigint,
    'E5 undoing a future skip removes it');
  PERFORM pg_temp.eq(pg_temp.code_of(format('SELECT public.skip_occurrence(%L, %L)', v_extra, v_today)),
    'ybank.occurrence_recorded', 'E5 a recorded day is undone from its movement, not skipped');
END $$;
RESET ROLE;

-- ---------------------------------------------------------------- E6 no money, no limit, no rate
DO $$
DECLARE
  v_today date := public.today_rd();
  v_low uuid;
  v_card uuid;
  v_tax uuid;
  v_rate numeric;
BEGIN
  PERFORM pg_temp.as_user('00000000-0000-0000-0000-0000000005c1');
  v_low := public.save_schedule(jsonb_build_object('client_id', '5c100000-0000-0000-0000-000000000011', 'type', 'expense',
    'account_id', '5c000000-0000-0000-0000-000000000003', 'amount', 500, 'frequency', 'daily', 'mode', 'auto',
    'starts_on', v_today + 2));
  v_card := public.save_schedule(jsonb_build_object('client_id', '5c100000-0000-0000-0000-000000000012', 'type', 'expense',
    'account_id', '5c000000-0000-0000-0000-000000000004', 'amount', 200, 'frequency', 'daily', 'mode', 'auto',
    'starts_on', v_today + 2));
  -- A transfer to someone else: the DGII tax of that day applies.
  v_tax := public.save_schedule(jsonb_build_object('client_id', '5c100000-0000-0000-0000-000000000013', 'type', 'transfer',
    'account_id', '5c000000-0000-0000-0000-000000000002', 'amount', 1000, 'description', 'A mamá',
    'frequency', 'daily', 'mode', 'auto', 'starts_on', v_today + 2));
  PERFORM set_config('request.jwt.claims', '', true);

  PERFORM public.scheduled_tick(v_today + 2);
  PERFORM pg_temp.eq((SELECT status || ':' || reason_code FROM public.scheduled_occurrences WHERE schedule_id = v_low AND due_date = v_today + 2),
    'pending:insufficient_balance', 'E6 not enough money: pending with the reason');
  PERFORM pg_temp.eq((SELECT reason_params->>'accountName' FROM public.scheduled_occurrences WHERE schedule_id = v_low AND due_date = v_today + 2),
    'Poco saldo', 'E6 the reason names the account');
  PERFORM pg_temp.eq(pg_temp.balance('5c000000-0000-0000-0000-000000000003'), 100::numeric, 'E6 not enough money: no balance changes');
  PERFORM pg_temp.eq((SELECT count(*) FROM public.transactions WHERE account_id = '5c000000-0000-0000-0000-000000000003'), 0::bigint,
    'E6 not enough money: no movement');

  PERFORM pg_temp.eq((SELECT status || ':' || reason_code FROM public.scheduled_occurrences WHERE schedule_id = v_card AND due_date = v_today + 2),
    'pending:credit_limit_exceeded', 'E6 past the card''s limit: pending with the reason');
  PERFORM pg_temp.eq(pg_temp.balance('5c000000-0000-0000-0000-000000000004'), -900::numeric, 'E6 past the limit: the card does not move');

  SELECT rate INTO v_rate FROM public.transfer_tax_rule(v_today + 2, 'third_party');
  PERFORM pg_temp.eq((SELECT t.amount FROM public.transactions t JOIN public.scheduled_occurrences o ON o.transaction_id = t.id
                      WHERE o.schedule_id = v_tax AND o.due_date = v_today + 2),
                     1000 + round(1000 * v_rate, 2), 'E6 third party: the DGII tax of that day is charged');

  -- The person confirms the low-balance one anyway: it is their decision, like any typed movement.
  PERFORM pg_temp.as_user('00000000-0000-0000-0000-0000000005c1');
  PERFORM public.confirm_occurrence((SELECT id FROM public.scheduled_occurrences WHERE schedule_id = v_low AND due_date = v_today + 2));
  PERFORM pg_temp.eq(pg_temp.balance('5c000000-0000-0000-0000-000000000003'), -400::numeric, 'E6 confirmed by the person: recorded');
  PERFORM set_config('request.jwt.claims', '', true);
END $$;

-- ---------------------------------------------------------------- E7 delete, skip, pause, end, archive
DO $$
DECLARE
  v_today date := public.today_rd();
  v_bus uuid := (SELECT id FROM public.scheduled_transactions WHERE client_id = '5c100000-0000-0000-0000-000000000001');
  v_arch uuid;
  v_tx uuid;
BEGIN
  -- Deleting a recorded movement leaves that day skipped, and the engine does not create it again.
  v_tx := (SELECT transaction_id FROM public.scheduled_occurrences WHERE schedule_id = v_bus AND due_date = v_today + 1);
  PERFORM pg_temp.as_user('00000000-0000-0000-0000-0000000005c1');
  PERFORM public.delete_transaction(v_tx);
  PERFORM pg_temp.eq((SELECT status FROM public.scheduled_occurrences WHERE schedule_id = v_bus AND due_date = v_today + 1), 'skipped',
    'E7 deleting the movement leaves that day skipped');

  -- Skip a future date, then undo it.
  PERFORM public.skip_occurrence(v_bus, v_today + 5);
  PERFORM pg_temp.eq(pg_temp.code_of(format('SELECT public.skip_occurrence(%L, %L)', v_bus, v_today + 9)), 'ok', 'E7 skipping a future date');
  PERFORM public.unskip_occurrence(v_bus, v_today + 9);
  PERFORM pg_temp.eq((SELECT count(*) FROM public.scheduled_occurrences WHERE schedule_id = v_bus AND due_date = v_today + 9), 0::bigint,
    'E7 undoing a future skip puts it back in the plan');
  PERFORM set_config('request.jwt.claims', '', true);

  PERFORM public.scheduled_tick(v_today + 1);
  PERFORM pg_temp.eq((SELECT status FROM public.scheduled_occurrences WHERE schedule_id = v_bus AND due_date = v_today + 1), 'skipped',
    'E7 a deleted day is not created again');
  -- The engine did not run on the 3rd and 4th day: those come back pending, never recorded on their own.
  PERFORM public.scheduled_tick(v_today + 5);
  PERFORM pg_temp.eq((SELECT status || ':' || reason_code FROM public.scheduled_occurrences WHERE schedule_id = v_bus AND due_date = v_today + 3),
    'pending:missed_day', 'E7 a day the engine missed comes back pending');
  PERFORM pg_temp.eq((SELECT transaction_id FROM public.scheduled_occurrences WHERE schedule_id = v_bus AND due_date = v_today + 3),
    NULL::uuid, 'E7 a missed day is never recorded with an old date');
  PERFORM pg_temp.eq((SELECT status FROM public.scheduled_occurrences WHERE schedule_id = v_bus AND due_date = v_today + 5), 'skipped',
    'E7 a skipped date records nothing');
  PERFORM pg_temp.eq((SELECT count(*) FROM public.transactions t JOIN public.scheduled_occurrences o ON o.transaction_id = t.id
                      WHERE o.schedule_id = v_bus AND o.due_date = v_today + 5), 0::bigint, 'E7 no movement on a skipped date');

  -- Pause: nothing happens; resuming does not fill in the paused days.
  PERFORM pg_temp.as_user('00000000-0000-0000-0000-0000000005c1');
  PERFORM public.pause_schedule(v_bus, true);
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM public.scheduled_tick(v_today + 6);
  PERFORM pg_temp.eq((SELECT count(*) FROM public.scheduled_occurrences WHERE schedule_id = v_bus AND due_date = v_today + 6), 0::bigint,
    'E7 paused: nothing is created');
  PERFORM pg_temp.as_user('00000000-0000-0000-0000-0000000005c1');
  PERFORM public.pause_schedule(v_bus, false);
  PERFORM pg_temp.eq((SELECT paused_at FROM public.scheduled_transactions WHERE id = v_bus), NULL::timestamptz, 'E7 resumed');

  -- End: nothing happens; "Deshacer" brings it back.
  PERFORM public.end_schedule(v_bus, true);
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM public.scheduled_tick(v_today + 7);
  PERFORM pg_temp.eq((SELECT count(*) FROM public.scheduled_occurrences WHERE schedule_id = v_bus AND due_date = v_today + 7), 0::bigint,
    'E7 ended: nothing is created');
  PERFORM pg_temp.as_user('00000000-0000-0000-0000-0000000005c1');
  PERFORM public.end_schedule(v_bus, false);
  PERFORM pg_temp.eq((SELECT ended_at FROM public.scheduled_transactions WHERE id = v_bus), NULL::timestamptz, 'E7 an end can be undone');

  -- Archiving the account pauses its rules, and says why.
  v_arch := public.save_schedule(jsonb_build_object('client_id', '5c100000-0000-0000-0000-000000000021', 'type', 'expense',
    'account_id', '5c000000-0000-0000-0000-000000000005', 'amount', 50, 'frequency', 'daily', 'mode', 'auto',
    'starts_on', v_today + 1));
  UPDATE public.accounts SET is_active = false WHERE id = '5c000000-0000-0000-0000-000000000005';
  PERFORM pg_temp.eq((SELECT pause_reason FROM public.scheduled_transactions WHERE id = v_arch), 'account_archived',
    'E7 archiving the account pauses its rules');
  PERFORM pg_temp.eq(pg_temp.code_of(format('SELECT public.pause_schedule(%L, false)', v_arch)), 'ybank.schedule_account_inactive',
    'E7 a rule of an archived account cannot be resumed');
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM public.scheduled_tick(v_today + 1);
  PERFORM pg_temp.eq((SELECT count(*) FROM public.scheduled_occurrences WHERE schedule_id = v_arch), 0::bigint,
    'E7 archived: nothing is created');
END $$;

-- ---------------------------------------------------------------- E8 edit changes what comes next only
DO $$
DECLARE
  v_today date := public.today_rd();
  v_tax uuid := (SELECT id FROM public.scheduled_transactions WHERE client_id = '5c100000-0000-0000-0000-000000000013');
  v_before numeric;
BEGIN
  v_before := (SELECT t.amount FROM public.transactions t JOIN public.scheduled_occurrences o ON o.transaction_id = t.id
               WHERE o.schedule_id = v_tax AND o.due_date = v_today + 2);
  PERFORM pg_temp.as_user('00000000-0000-0000-0000-0000000005c1');
  PERFORM public.save_schedule(jsonb_build_object('id', v_tax, 'type', 'transfer', 'account_id', '5c000000-0000-0000-0000-000000000002',
    'amount', 2000, 'frequency', 'daily', 'starts_on', v_today + 2, 'mode', 'auto'));
  PERFORM pg_temp.eq((SELECT amount FROM public.scheduled_transactions WHERE id = v_tax), 2000::numeric, 'E8 the rule has the new amount');
  PERFORM pg_temp.eq((SELECT t.amount FROM public.transactions t JOIN public.scheduled_occurrences o ON o.transaction_id = t.id
                      WHERE o.schedule_id = v_tax AND o.due_date = v_today + 2), v_before, 'E8 what was recorded stays as it was');
  PERFORM set_config('request.jwt.claims', '', true);
END $$;

-- ---------------------------------------------------------------- E9 what comes next, for the screens
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000005c1');
SET LOCAL ROLE authenticated;
DO $$
DECLARE
  v_today date := public.today_rd();
  v_extra uuid := (SELECT id FROM public.scheduled_transactions WHERE client_id = '5c100000-0000-0000-0000-000000000002');
  v_bus uuid := (SELECT id FROM public.scheduled_transactions WHERE client_id = '5c100000-0000-0000-0000-000000000001');
BEGIN
  PERFORM pg_temp.eq((SELECT status FROM public.upcoming_scheduled(v_today, v_today + 9) u WHERE u.schedule_id = v_extra AND u.due_date = v_today + 1),
    'pending', 'E9 a waiting date shows as pending');
  PERFORM pg_temp.eq((SELECT status FROM public.upcoming_scheduled(v_today, v_today + 9) u WHERE u.schedule_id = v_extra AND u.due_date = v_today + 8),
    'planned', 'E9 a future date shows as planned');
  PERFORM pg_temp.eq((SELECT status FROM public.upcoming_scheduled(v_today, v_today + 9) u WHERE u.schedule_id = v_extra AND u.due_date = v_today),
    'recorded', 'E9 a recorded date shows as recorded');
  PERFORM pg_temp.eq((SELECT status FROM public.upcoming_scheduled(v_today, v_today + 9) u WHERE u.schedule_id = v_bus AND u.due_date = v_today + 5),
    'skipped', 'E9 a skipped date shows as skipped');
  PERFORM pg_temp.eq((SELECT currency::text FROM public.upcoming_scheduled(v_today, v_today + 9) u WHERE u.schedule_id = v_extra LIMIT 1),
    'DOP', 'E9 each row carries its currency');
  PERFORM public.pause_schedule(v_extra, true);
  PERFORM pg_temp.eq((SELECT count(*) FROM public.upcoming_scheduled(v_today, v_today + 9) u WHERE u.schedule_id = v_extra AND u.status = 'planned'),
    0::bigint, 'E9 a paused rule plans nothing');
  PERFORM pg_temp.eq((SELECT count(*) > 0 FROM public.upcoming_scheduled(v_today, v_today + 9) u WHERE u.schedule_id = v_extra AND u.status = 'pending'),
    true, 'E9 but what it left pending still shows');
  PERFORM pg_temp.eq(pg_temp.code_of(format('SELECT public.upcoming_scheduled(%L, %L)', v_today, v_today + 500)),
    'ybank.invalid_date_range', 'E9 more than 400 days at once is refused');
END $$;
RESET ROLE;

-- ---------------------------------------------------------------- E10 each person sees only their own
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000005c2');
SET LOCAL ROLE authenticated;
SELECT pg_temp.eq((SELECT count(*) FROM public.scheduled_transactions), 0::bigint, 'E10 another person reads none of my rules');
SELECT pg_temp.eq((SELECT count(*) FROM public.scheduled_occurrences), 0::bigint, 'E10 nor my dates');
SELECT pg_temp.eq((SELECT count(*) FROM public.upcoming_scheduled(public.today_rd(), public.today_rd() + 9)), 0::bigint, 'E10 nor what comes next');
DO $$
DECLARE
  -- Ids learned some other way still lead nowhere.
  v_occ uuid := pg_temp.pending_occurrence('5c100000-0000-0000-0000-000000000002');
  v_rule uuid := pg_temp.rule_id('5c100000-0000-0000-0000-000000000002');
BEGIN
  PERFORM pg_temp.eq(pg_temp.code_of(format('SELECT public.confirm_occurrence(%L)', v_occ)), 'ybank.occurrence_not_found', 'E10 cannot confirm mine');
  PERFORM pg_temp.eq(pg_temp.code_of(format('SELECT public.pause_schedule(%L, false)', v_rule)), 'ybank.schedule_not_found', 'E10 cannot resume mine');
  PERFORM pg_temp.eq(pg_temp.code_of(format('SELECT public.skip_occurrence(%L, %L)', v_rule, public.today_rd() + 3)), 'ybank.schedule_not_found', 'E10 cannot skip mine');
  PERFORM pg_temp.eq(pg_temp.code_of('SELECT public.scheduled_tick()'), '42501', 'E10 nobody runs the engine from the API');
END $$;
RESET ROLE;

-- ---------------------------------------------------------------- E11 the job and the books
SELECT pg_temp.eq((SELECT count(*) FROM cron.job WHERE jobname = 'scheduled-transactions' AND schedule = '5 10 * * *'), 1::bigint,
  'E11 the engine runs at 06:05 in Santo Domingo (10:05 UTC)');
SELECT pg_temp.eq((SELECT count(*) FROM public.account_balance_check() WHERE difference <> 0), 0::bigint,
  'E11 every balance matches its history');

ROLLBACK;
