-- Automatic cleanup of raw .eml files and body_text once an email is no longer pending in the
-- user's inbox (owner's decision, 2026-12-04). Scenarios C1-C7. Run against a LOCAL database.

BEGIN;

-- Start clean inside this rolled-back transaction (local DB is shared across sessions).
SELECT pgmq.purge_queue('inbound_emails');
DELETE FROM public.inbound_emails;

CREATE FUNCTION pg_temp.eq(actual anyelement, expected anyelement, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'FAIL %: expected %, got %', label, expected, actual; END IF;
  RAISE NOTICE 'ok  %', label;
END $$;
CREATE FUNCTION pg_temp.email(p_key text) RETURNS public.inbound_emails LANGUAGE sql SECURITY DEFINER AS $$
  SELECT * FROM public.inbound_emails WHERE dedupe_key = p_key
$$;
GRANT EXECUTE ON FUNCTION pg_temp.eq(anyelement, anyelement, text), pg_temp.email(text) TO authenticated;

INSERT INTO auth.users (id, email) VALUES ('00000000-0000-0000-0000-0000000000f1', 'f1@test.local');
INSERT INTO public.accounts (id, user_id, institution_id, name, type, currency, credit_limit, initial_balance, current_balance, last_4_digits) VALUES
  ('f1000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000f1', (SELECT id FROM public.institutions WHERE bank_code = 'qik'), 'Qik', 'savings', 'DOP', NULL, 5000, 5000, '3101');
INSERT INTO public.ingestion_addresses (user_id, alias) VALUES ('00000000-0000-0000-0000-0000000000f1', 'f1f1f1f1f1f1');

SELECT vault.create_secret('http://127.0.0.1:1/functions/v1/process-emails', 'ingest_process_url');
SELECT vault.create_secret('fake-cron-secret', 'ingest_cron_secret');

-- C1 & C2. Recorded/ignored drop body_text immediately and enter stale cleanup; pending keeps both.
SET LOCAL ROLE service_role;
DO $$
DECLARE
  v_rec uuid;
  v_ign uuid;
  v_rev uuid;
  v_unk uuid;
  v_dis uuid;
BEGIN
  SELECT r.email_id INTO v_rec FROM public.ingestion_receive('f1f1f1f1f1f1', 'c1-rec', 'no-reply-qik@qik.com.do', 'Toke', now(), 'f1/rec.eml') r;
  PERFORM public.ingest_bank_transaction(v_rec, jsonb_build_object(
    'status', 'parsed', 'confidence', 0.95, 'parserVersion', 't', 'bankId', 'qik', 'templateId', 'toke-received',
    'trace', '[]'::jsonb, 'bodyText', 'Texto que no debe quedar guardado',
    'event', jsonb_build_object('bankId', 'qik', 'templateId', 'toke-received', 'eventType', 'transfer_in',
      'amount', '100.00', 'currency', 'DOP', 'occurredOn', '2026-12-01', 'accountLast4', '3101')
  ));

  SELECT r.email_id INTO v_ign FROM public.ingestion_receive('f1f1f1f1f1f1', 'c1-ign', 'forwarding-noreply@google.com', 'Gmail', now(), 'f1/ign.eml') r;
  PERFORM public.ingest_bank_transaction(v_ign, jsonb_build_object(
    'status', 'ignored', 'confidence', 1, 'parserVersion', 't', 'reason', 'gmail_forwarding_confirmation',
    'trace', '[]'::jsonb, 'bodyText', 'Texto ignorado'
  ));

  SELECT r.email_id INTO v_rev FROM public.ingestion_receive('f1f1f1f1f1f1', 'c2-rev', 'no-reply@apap.com.do', 'Consumo', now(), 'f1/rev.eml') r;
  PERFORM public.ingest_bank_transaction(v_rev, jsonb_build_object(
    'status', 'needs_review', 'confidence', 0.5, 'parserVersion', 't', 'bankId', 'apap',
    'reason', 'forwarded_email', 'trace', '[]'::jsonb, 'bodyText', 'Pendiente para Ver correo',
    'event', jsonb_build_object('bankId', 'apap', 'templateId', 't', 'eventType', 'purchase',
      'amount', '250.00', 'currency', 'DOP', 'occurredOn', '2026-12-01', 'accountLast4', '3101')
  ));

  SELECT r.email_id INTO v_unk FROM public.ingestion_receive('f1f1f1f1f1f1', 'c2-unk', 'alertas@demo.test', 'Aviso', now(), 'f1/unk.eml') r;
  PERFORM public.ingest_bank_transaction(v_unk, jsonb_build_object(
    'status', 'unknown_template', 'confidence', 0, 'parserVersion', 't',
    'reason', 'unknown sender demo.test', 'trace', '[]'::jsonb, 'bodyText', 'Otro pendiente'
  ));

  SELECT r.email_id INTO v_dis FROM public.ingestion_receive('f1f1f1f1f1f1', 'c3-dis', 'no-reply@apap.com.do', 'Descartar', now(), 'f1/dis.eml') r;
  PERFORM public.ingest_bank_transaction(v_dis, jsonb_build_object(
    'status', 'unknown_template', 'confidence', 0, 'parserVersion', 't', 'bankId', 'apap',
    'reason', 'no template matched', 'trace', '[]'::jsonb, 'bodyText', 'Se borra al descartar'
  ));

  PERFORM pg_temp.eq((pg_temp.email('c1-rec')).body_text, NULL::text, 'C1 recorded drops body_text');
  PERFORM pg_temp.eq((pg_temp.email('c1-ign')).body_text, NULL::text, 'C1 ignored drops body_text');
  PERFORM pg_temp.eq((pg_temp.email('c2-rev')).body_text, 'Pendiente para Ver correo', 'C2 needs_review keeps body_text');
  PERFORM pg_temp.eq((pg_temp.email('c2-unk')).body_text, 'Otro pendiente', 'C2 unknown_template keeps body_text');

  PERFORM pg_temp.eq((SELECT count(*) FROM public.ingestion_list_stale_raw(50)), 2::bigint, 'C1/C2 only recorded + ignored in stale list');
END $$;
RESET ROLE;

-- C3. Dismissing or confirming clears body_text immediately and marks the email for Storage cleanup.
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000f1","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
DO $$ BEGIN
  PERFORM public.dismiss_inbound_email((pg_temp.email('c3-dis')).id);
  PERFORM pg_temp.eq((pg_temp.email('c3-dis')).body_text, NULL::text, 'C3 dismiss clears body_text');

  PERFORM public.confirm_inbound_email((pg_temp.email('c2-rev')).id,
    '{"type":"expense","account_id":"f1000000-0000-0000-0000-000000000001","amount":250,"date":"2026-12-01","description":"Confirmado"}');
  PERFORM pg_temp.eq((pg_temp.email('c2-rev')).body_text, NULL::text, 'C3 confirm clears body_text');

  -- C7. authenticated cannot call service-only cleanup RPCs.
  BEGIN
    PERFORM * FROM public.ingestion_list_stale_raw(10);
    RAISE EXCEPTION 'FAIL C7 expected permission denied';
  EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'ok  C7 authenticated cannot list stale raw';
  END;
  BEGIN
    PERFORM public.ingestion_mark_raw_deleted(ARRAY[(pg_temp.email('c1-rec')).id]);
    RAISE EXCEPTION 'FAIL C7b expected permission denied';
  EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'ok  C7b authenticated cannot mark raw deleted';
  END;
END $$;
RESET ROLE;

-- C4, C5, C6. Tick wakes for stale raw cleanup, pending emails cannot be cleared, requeue skips NULL storage_path.
DO $$
DECLARE
  v_tick bigint;
  v_marked integer;
  v_stale uuid[];
BEGIN
  -- Queue is empty, yet stale raw files wake ingestion_tick().
  SELECT pgmq.purge_queue('inbound_emails') INTO v_marked;
  v_tick := public.ingestion_tick();
  PERFORM pg_temp.eq(v_tick IS NOT NULL, true, 'C4 tick wakes up for stale raw files');

  -- C5. Pending unknown_template email is NOT cleared even if passed to ingestion_mark_raw_deleted.
  SELECT array_agg(email_id) INTO v_stale FROM public.ingestion_list_stale_raw(50);
  PERFORM pg_temp.eq(array_length(v_stale, 1), 4, 'C3 four settled emails listed (rec, ign, dis, rev)');

  v_marked := public.ingestion_mark_raw_deleted(v_stale || ARRAY[(pg_temp.email('c2-unk')).id]);
  PERFORM pg_temp.eq(v_marked, 4, 'C5 only settled emails cleared, pending ignored');
  PERFORM pg_temp.eq((pg_temp.email('c2-unk')).storage_path, 'f1/unk.eml', 'C5 pending keeps storage_path');
  PERFORM pg_temp.eq((pg_temp.email('c1-rec')).storage_path, NULL::text, 'C4 settled storage_path is NULL');

  -- Now nothing is queued and no settled email has storage_path -> tick rests.
  PERFORM pg_temp.eq(public.ingestion_tick(), NULL::bigint, 'C4 tick rests once raw files are cleared');

  -- C6. Requeue skips rows whose storage_path is NULL, requeues only rows that still have a file.
  UPDATE public.inbound_emails SET storage_path = NULL WHERE dedupe_key = 'c2-unk';
  PERFORM pg_temp.eq(public.requeue_inbound_emails(ARRAY['unknown_template'], NULL), 0, 'C6 requeue skips row without raw file');
END $$;

DO $$ BEGIN
  PERFORM pg_temp.eq((SELECT count(*) FROM public.account_balance_check() WHERE difference <> 0), 0::bigint, 'every balance matches its history');
END $$;

ROLLBACK;
