-- The Buzón looks for the movement before creating another one (doc 06 §5.10, scenarios B1-B12,
-- migration 20261216200000). Run against a LOCAL database only; rolled back. Fictitious data.

BEGIN;

CREATE FUNCTION pg_temp.eq(actual anyelement, expected anyelement, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'FAIL %: expected %, got %', label, expected, actual; END IF;
  RAISE NOTICE 'ok  %', label;
END $$;

-- Runs a statement that must fail with that key.
CREATE FUNCTION pg_temp.refuses(p_sql text, p_key text, label text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_detail text;
BEGIN
  BEGIN
    EXECUTE p_sql;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL;
    PERFORM pg_temp.eq(v_detail::jsonb->>'code', p_key, label);
    RETURN;
  END;
  RAISE EXCEPTION 'FAIL %: it did not fail', label;
END $$;

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('00000000-0000-0000-0000-0000000000f1', 'inbox@test.local', '{"full_name":"Ana Prueba"}'),
  ('00000000-0000-0000-0000-0000000000f2', 'other@test.local', '{"full_name":"Otro"}');
INSERT INTO public.accounts (id, user_id, name, type, currency, initial_balance, current_balance, last_4_digits) VALUES
  ('f1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000f1', '1 source', 'savings', 'DOP', 50000, 50000, '1111'),
  ('f1000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000f1', '2 destination', 'savings', 'DOP', 0, 0, '2222'),
  ('f1000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-0000000000f1', '3 third', 'savings', 'DOP', 0, 0, '3333');
INSERT INTO public.ingestion_addresses (user_id, alias) VALUES ('00000000-0000-0000-0000-0000000000f1', 'ffffffffffff');

CREATE FUNCTION pg_temp.login(p_user uuid DEFAULT '00000000-0000-0000-0000-0000000000f1') RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true),
         set_config('request.jwt.claim.sub', p_user::text, true) $$;

CREATE FUNCTION pg_temp.mail(p_key text, p_event jsonb) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v_id uuid; ev jsonb := jsonb_strip_nulls('{"bankId":"demo","amount":"1000.00","currency":"DOP","occurredOn":"2026-12-08"}'::jsonb || p_event);
BEGIN
  SELECT r.email_id INTO v_id FROM public.ingestion_receive('ffffffffffff', p_key, 'alertas@demo-bank.test', 's', now(), 'raw/' || p_key) r;
  PERFORM public.ingest_bank_transaction(v_id, jsonb_build_object('status', 'parsed', 'confidence', 0.95, 'parserVersion', 'core-test',
    'bankId', 'demo', 'templateId', 't', 'trace', '[]'::jsonb, 'event', ev, 'bodyText', 'texto de ' || p_key));
  PERFORM pg_temp.login();
  RETURN v_id;
END $$;

-- A movement written by hand, through the same door as the app.
CREATE FUNCTION pg_temp.byhand(p jsonb DEFAULT '{}') RETURNS uuid LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_temp.login();
  RETURN public.save_transaction('{"type":"transfer","account_id":"f1000000-0000-0000-0000-000000000001","transfer_to_account_id":"f1000000-0000-0000-0000-000000000002","amount":1000,"date":"2026-12-07","description":"a mano","payment_method":"transfer"}'::jsonb || p);
END $$;

CREATE FUNCTION pg_temp.movements() RETURNS bigint LANGUAGE sql AS $$ SELECT count(*) FROM public.transactions WHERE user_id = '00000000-0000-0000-0000-0000000000f1' $$;
CREATE FUNCTION pg_temp.pending() RETURNS bigint LANGUAGE sql AS $$ SELECT count(*) FROM public.inbound_emails WHERE user_id = '00000000-0000-0000-0000-0000000000f1' AND status = 'needs_review' $$;
CREATE FUNCTION pg_temp.matches(p uuid) RETURNS bigint LANGUAGE sql AS $$ SELECT count(*) FROM public.inbox_matches(p) $$;
CREATE FUNCTION pg_temp.balances() RETURNS text LANGUAGE sql AS $$
  SELECT string_agg(current_balance::numeric(12,2)::text, ' ' ORDER BY name) FROM public.accounts WHERE user_id = '00000000-0000-0000-0000-0000000000f1' AND name < '3' $$;
CREATE FUNCTION pg_temp.reset() RETURNS void LANGUAGE sql AS $$
  DELETE FROM public.inbound_emails WHERE user_id = '00000000-0000-0000-0000-0000000000f1';
  DELETE FROM public.transactions WHERE user_id = '00000000-0000-0000-0000-0000000000f1' $$;

DO $$
DECLARE
  out_blind jsonb := '{"eventType":"transfer_out","accountLast4":"1111"}';
  arrival jsonb := '{"eventType":"transfer_in","accountLast4":"2222"}';
  e uuid; e2 uuid; t uuid; t2 uuid; before jsonb; r record;
BEGIN
  -- B1/B2/B3. Written by hand, then the notice waits: it is offered, joined without moving money, and undone.
  t := pg_temp.byhand();
  e := pg_temp.mail('b1', out_blind);
  SELECT * INTO r FROM public.inbox_matches(e);
  PERFORM pg_temp.eq(r.transaction_id, t, 'B1 the movement by hand is offered');
  PERFORM pg_temp.eq(r.how, 'same', 'B1 as the same movement');
  SELECT to_jsonb(i) - 'link_undo' INTO before FROM public.inbound_emails i WHERE i.id = e;
  PERFORM public.link_inbound_email(e, t);
  PERFORM pg_temp.eq(pg_temp.movements(), 1::bigint, 'B2 one movement');
  PERFORM pg_temp.eq(pg_temp.balances(), '49000.00 1000.00', 'B2 no balance changes');
  PERFORM pg_temp.eq((SELECT status || ' ' || (transaction_id = t)::text || ' ' || (body_text IS NULL)::text FROM public.inbound_emails WHERE id = e), 'recorded true true', 'B2 the notice is kept on it, without its text');
  PERFORM pg_temp.refuses(format('select public.link_inbound_email(%L, %L)', e, t), 'ybank.email_already_resolved', 'B2 it is not joined twice');
  PERFORM public.unlink_inbound_email(e);
  PERFORM pg_temp.eq((SELECT to_jsonb(i) - 'link_undo' - 'processed_at' FROM public.inbound_emails i WHERE i.id = e), before - 'processed_at', 'B3 Undo leaves the notice as it was, text included');
  PERFORM pg_temp.eq(pg_temp.movements(), 1::bigint, 'B3 and the movement stays');

  -- B4/B9. Confirming checks again; "it is another one" records it apart.
  PERFORM pg_temp.refuses(format('select public.confirm_inbound_email(%L, %L::jsonb, true)', e,
    '{"type":"transfer","account_id":"f1000000-0000-0000-0000-000000000001","transfer_to_account_id":"f1000000-0000-0000-0000-000000000002","amount":1000,"date":"2026-12-08"}'),
    'ybank.already_recorded', 'B9 confirming looks again before creating');
  PERFORM pg_temp.eq(pg_temp.movements(), 1::bigint, 'B9 and creates nothing');
  PERFORM public.confirm_inbound_email(e, '{"type":"transfer","account_id":"f1000000-0000-0000-0000-000000000001","transfer_to_account_id":"f1000000-0000-0000-0000-000000000002","amount":1000,"date":"2026-12-08"}');
  PERFORM pg_temp.eq(pg_temp.movements(), 2::bigint, 'B4 "No, it is another one" records it apart');
  PERFORM pg_temp.reset();

  -- B5. Two alike: both are offered.
  PERFORM pg_temp.byhand(); PERFORM pg_temp.byhand('{"date":"2026-12-09"}');
  e := pg_temp.mail('b5', out_blind);
  PERFORM pg_temp.eq(pg_temp.matches(e), 2::bigint, 'B5 both are offered');
  PERFORM pg_temp.reset();

  -- B6. The arrival was recorded as income; the sending notice turns it into the transfer.
  PERFORM pg_temp.mail('b6-in', arrival);
  PERFORM pg_temp.eq(pg_temp.balances(), '50000.00 1000.00', 'B6 the arrival alone is an income');
  e := pg_temp.mail('b6-out', out_blind);
  SELECT * INTO r FROM public.inbox_matches(e);
  PERFORM pg_temp.eq(r.how, 'arrival', 'B6 the arrival is offered');
  PERFORM public.link_inbound_email(e, r.transaction_id);
  PERFORM pg_temp.eq(pg_temp.movements(), 1::bigint, 'B6 one movement');
  PERFORM pg_temp.eq(pg_temp.balances(), '49000.00 1000.00', 'B6 the source goes down once, the destination does not change');
  PERFORM public.unlink_inbound_email(e);
  PERFORM pg_temp.eq(pg_temp.balances(), '50000.00 1000.00', 'B6 Undo gives the income back');
  PERFORM pg_temp.eq((SELECT type::text FROM public.transactions WHERE id = r.transaction_id), 'income', 'B6 as an income');
  -- Edited meanwhile: Undo does not step on it.
  PERFORM public.link_inbound_email(e, r.transaction_id);
  UPDATE public.transactions SET date = '2026-12-01' WHERE id = r.transaction_id;
  PERFORM pg_temp.refuses(format('select public.unlink_inbound_email(%L)', e), 'ybank.link_changed', 'B6 Undo refuses when the movement changed');
  PERFORM pg_temp.reset();

  -- B7. Both wait: one question, one transfer, both closed.
  e := pg_temp.mail('b7-out', out_blind);
  e2 := pg_temp.mail('b7-in', arrival);
  PERFORM public.confirm_own_transfer(e2);
  PERFORM pg_temp.eq(pg_temp.movements() || '/' || pg_temp.pending(), '1/0', 'B7 one transfer and an empty Buzón');
  PERFORM pg_temp.eq(pg_temp.balances(), '49000.00 1000.00', 'B7 the money moved once');
  PERFORM public.unlink_inbound_email(e2);
  PERFORM pg_temp.eq(pg_temp.movements() || '/' || pg_temp.pending(), '0/2', 'B7 Undo takes the transfer away and both wait again');
  PERFORM pg_temp.eq(pg_temp.balances(), '50000.00 0.00', 'B7 Undo gives the money back');
  PERFORM pg_temp.eq((SELECT string_agg(reason_code || ':' || body_text, ',' ORDER BY received_at, dedupe_key DESC) FROM public.inbound_emails WHERE id IN (e, e2)),
    'transfer_destination_unknown:texto de b7-out,own_transfer_to_confirm:texto de b7-in', 'B7 Undo keeps why each one waits');
  -- Written by hand meanwhile: confirming the pair looks again (B9).
  t := pg_temp.byhand();
  PERFORM pg_temp.refuses(format('select public.confirm_own_transfer(%L, true)', e2), 'ybank.already_recorded', 'B9 the pair looks again too');
  -- Joining the sending notice brings the arrival along.
  PERFORM public.link_inbound_email(e, t);
  PERFORM pg_temp.eq(pg_temp.movements() || '/' || pg_temp.pending(), '1/0', 'B9 one movement with both notices');
  PERFORM pg_temp.reset();

  -- B8. Only the sending one is answered, by another path: the arrival joins it.
  e := pg_temp.mail('b8-out', out_blind);
  e2 := pg_temp.mail('b8-in', arrival);
  PERFORM public.confirm_inbound_email(e, '{"type":"transfer","account_id":"f1000000-0000-0000-0000-000000000001","transfer_to_account_id":"f1000000-0000-0000-0000-000000000002","amount":1000,"date":"2026-12-08"}');
  PERFORM pg_temp.eq(pg_temp.movements() || '/' || pg_temp.pending(), '1/0', 'B8 the arrival joins the transfer by itself');
  PERFORM pg_temp.eq(pg_temp.balances(), '49000.00 1000.00', 'B8 the money moved once');
  PERFORM pg_temp.eq(auth.uid(), '00000000-0000-0000-0000-0000000000f1'::uuid, 'B8 the session is still the person''s');
  PERFORM pg_temp.reset();
  -- …recorded as sent to somebody else: the arrival asks again, about that movement, and its button works.
  e := pg_temp.mail('b8b-out', out_blind);
  e2 := pg_temp.mail('b8b-in', arrival);
  PERFORM public.confirm_inbound_email(e, '{"type":"transfer","account_id":"f1000000-0000-0000-0000-000000000001","amount":1000,"date":"2026-12-08"}');
  PERFORM pg_temp.eq(pg_temp.pending(), 1::bigint, 'B8 sent to somebody else: the arrival asks again');
  PERFORM public.confirm_own_transfer(e2);
  PERFORM pg_temp.eq(pg_temp.movements() || '/' || pg_temp.pending(), '1/0', 'B8 and answering it leaves one movement');
  PERFORM pg_temp.eq(pg_temp.balances(), '49000.00 1000.00', 'B8 without the tax');
  PERFORM pg_temp.reset();
  -- …dismissed: the money did arrive, and it is recorded as such.
  e := pg_temp.mail('b8c-out', out_blind);
  e2 := pg_temp.mail('b8c-in', arrival);
  PERFORM public.dismiss_inbound_email(e);
  PERFORM pg_temp.eq(pg_temp.movements() || '/' || pg_temp.pending(), '1/0', 'B8 the sending one dismissed: the arrival is an income');
  PERFORM pg_temp.eq(pg_temp.balances(), '50000.00 1000.00', 'B8 only the destination changes');
  PERFORM pg_temp.reset();

  -- B10. The movement changed or went away meanwhile.
  t := pg_temp.byhand();
  e := pg_temp.mail('b10', out_blind);
  UPDATE public.transactions SET amount = 900, target_amount = 900 WHERE id = t;
  PERFORM pg_temp.refuses(format('select public.link_inbound_email(%L, %L)', e, t), 'ybank.link_changed', 'B10 it changed: refused');
  DELETE FROM public.transactions WHERE id = t;
  PERFORM pg_temp.refuses(format('select public.link_inbound_email(%L, %L)', e, t), 'ybank.link_changed', 'B10 it is gone: refused');
  PERFORM pg_temp.eq(pg_temp.pending(), 1::bigint, 'B10 the notice keeps waiting');
  PERFORM pg_temp.reset();

  -- B11. Another amount, account or a far date is not alike.
  PERFORM pg_temp.byhand('{"amount":1000.01}');
  PERFORM pg_temp.byhand('{"date":"2026-12-01"}');
  PERFORM pg_temp.byhand('{"account_id":"f1000000-0000-0000-0000-000000000003"}');
  PERFORM pg_temp.byhand('{"type":"income","transfer_to_account_id":null}');
  e := pg_temp.mail('b11', out_blind);
  PERFORM pg_temp.eq(pg_temp.matches(e), 0::bigint, 'B11 amount, date, account and direction must match');
  PERFORM pg_temp.reset();

  -- B12. One of two equal transfers already has its notice: only the other is offered.
  t := pg_temp.byhand();
  e := pg_temp.mail('b12-1', out_blind || '{"reference":"A1"}');
  PERFORM public.link_inbound_email(e, t);
  e2 := pg_temp.mail('b12-2', out_blind || '{"reference":"A2"}');
  PERFORM pg_temp.eq(pg_temp.matches(e2), 0::bigint, 'B12 a movement with its notice is not offered');
  t2 := pg_temp.byhand();
  PERFORM pg_temp.eq((SELECT string_agg(m.transaction_id::text, ',') FROM public.inbox_matches(e2) m), t2::text, 'B12 the other one is');
  PERFORM pg_temp.reset();

  -- A transfer to somebody else with its tax is found by what was sent.
  t := pg_temp.byhand('{"transfer_to_account_id":null}');
  e := pg_temp.mail('tax', out_blind);
  PERFORM pg_temp.eq((SELECT m.transaction_id FROM public.inbox_matches(e) m), t, 'the tax does not hide the movement');

  -- The email names digits the app does not know: with the account the person chose, it is found and joined.
  e2 := pg_temp.mail('digits', '{"eventType":"purchase","accountLast4":"9999","amount":"77.00"}');
  t2 := pg_temp.byhand('{"type":"expense","amount":77,"transfer_to_account_id":null}');
  PERFORM pg_temp.eq(pg_temp.matches(e2), 0::bigint, 'unknown digits: nothing is offered');
  PERFORM public.link_inbound_email(e2, t2, 'f1000000-0000-0000-0000-000000000001');
  PERFORM pg_temp.eq((SELECT transaction_id FROM public.inbound_emails WHERE id = e2), t2, 'with the account chosen it joins');
  -- What Undo keeps of the email expires.
  UPDATE public.inbound_emails SET processed_at = now() - interval '2 hours' WHERE id = e2;
  PERFORM public.ingestion_tick();
  PERFORM pg_temp.eq((SELECT link_undo IS NULL FROM public.inbound_emails WHERE id = e2), true, 'the text kept for Undo expires');
  PERFORM pg_temp.refuses(format('select public.unlink_inbound_email(%L)', e2), 'ybank.link_not_undoable', 'and it can no longer be undone');

  -- Somebody else sees nothing and joins nothing.
  PERFORM pg_temp.login('00000000-0000-0000-0000-0000000000f2');
  PERFORM pg_temp.eq(pg_temp.matches(e), 0::bigint, 'another person sees no matches');
  PERFORM pg_temp.refuses(format('select public.link_inbound_email(%L, %L)', e, t), 'ybank.email_already_resolved', 'another person cannot join it');

  PERFORM pg_temp.eq((SELECT count(*) FROM public.account_balance_check() c JOIN public.accounts a ON a.id = c.account_id
    WHERE a.user_id = '00000000-0000-0000-0000-0000000000f1' AND abs(c.difference) > 0.005), 0::bigint, 'balances match the history');
END $$;

ROLLBACK;
