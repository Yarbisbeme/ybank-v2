-- Retention of bank emails (migration 20261221100000, owner's decision 2026-12-21): 90 days after
-- an email is resolved, what came from it is cleared. Run against a LOCAL database only; rolled
-- back. Fictitious data.

BEGIN;

CREATE FUNCTION pg_temp.eq(actual anyelement, expected anyelement, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'FAIL %: expected %, got %', label, expected, actual; END IF;
  RAISE NOTICE 'ok  %', label;
END $$;
CREATE FUNCTION pg_temp.email(p_key text) RETURNS public.inbound_emails LANGUAGE sql SECURITY DEFINER AS $$
  SELECT * FROM public.inbound_emails WHERE dedupe_key = p_key
$$;
GRANT EXECUTE ON FUNCTION pg_temp.eq(anyelement, anyelement, text), pg_temp.email(text) TO authenticated;

INSERT INTO auth.users (id, email) VALUES ('00000000-0000-0000-0000-0000000000a9', 'a9@test.local');
INSERT INTO public.accounts (id, user_id, name, type, currency, initial_balance, current_balance) VALUES
  ('a9000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a9', 'Ahorro', 'savings', 'DOP', 1000, 1000);
INSERT INTO public.transactions (id, user_id, account_id, type, amount, description, date)
VALUES ('a9000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000000a9',
        'a9000000-0000-0000-0000-000000000001', 'expense', 250, 'Colmado de prueba', current_date - 120);

-- Every field that can carry something of the person, filled on each email.
INSERT INTO public.inbound_emails (user_id, dedupe_key, from_address, subject, sent_at, received_at, processed_at,
  status, bank_id, template_id, parser_version, confidence, reason, reason_code, reason_params, event, trace,
  body_text, link_undo, transaction_id, confirmation_url)
SELECT '00000000-0000-0000-0000-0000000000a9', k, 'alertas@banco.test', 'Consumo en Colmado de prueba',
       now() - age, now() - age, CASE WHEN st IN ('queued', 'needs_review') THEN NULL ELSE now() - age END,
       st, 'apap', 'purchase', 't', 0.9, 'no template matched', 'missed_day', '{"name":"Colmado de prueba"}'::jsonb,
       '{"eventType":"purchase","amount":"250.00","currency":"DOP","merchant":"Colmado de prueba"}'::jsonb,
       '[{"step":"amount","value":"250.00"}]'::jsonb, body, '{"kind":"link"}'::jsonb, tx,
       CASE WHEN st = 'ignored' THEN 'https://mail.google.com/mail/x' END
FROM (VALUES
  ('old-recorded',  'recorded',     interval '91 days', NULL::text, 'a9000000-0000-0000-0000-0000000000f1'::uuid),
  ('old-ignored',   'ignored',      interval '120 days', NULL, NULL),
  ('old-dismissed', 'dismissed',    interval '200 days', NULL, NULL),
  ('new-recorded',  'recorded',     interval '89 days', NULL, NULL),
  ('old-pending',   'needs_review', interval '150 days', 'Texto que la persona aún tiene que ver', NULL),
  ('old-failed',    'failed',       interval '150 days', 'Texto de un correo que falló', NULL)
) v(k, st, age, body, tx);

-- R1. Only resolved emails older than 90 days are cleared.
SELECT pg_temp.eq(public.purge_resolved_inbound_emails() >= 3, true, 'R1 the purge reports what it cleared');
SELECT pg_temp.eq((SELECT count(*) FROM public.inbound_emails WHERE user_id = '00000000-0000-0000-0000-0000000000a9' AND purged_at IS NOT NULL), 3::bigint, 'R1 three resolved emails older than 90 days');

DO $$
DECLARE e public.inbound_emails;
BEGIN
  FOREACH e IN ARRAY ARRAY[pg_temp.email('old-recorded'), pg_temp.email('old-ignored'), pg_temp.email('old-dismissed')] LOOP
    PERFORM pg_temp.eq(e.subject, '', 'R2 subject cleared: ' || e.dedupe_key);
    PERFORM pg_temp.eq(e.from_address, NULL::text, 'R2 sender cleared: ' || e.dedupe_key);
    PERFORM pg_temp.eq(e.event, NULL::jsonb, 'R2 event cleared: ' || e.dedupe_key);
    PERFORM pg_temp.eq(e.trace, NULL::jsonb, 'R2 trace cleared: ' || e.dedupe_key);
    PERFORM pg_temp.eq(e.reason_params, NULL::jsonb, 'R2 reason params cleared: ' || e.dedupe_key);
    PERFORM pg_temp.eq(e.link_undo, NULL::jsonb, 'R2 undo data cleared: ' || e.dedupe_key);
    PERFORM pg_temp.eq(e.confirmation_url, NULL::text, 'R2 Gmail link cleared: ' || e.dedupe_key);
    PERFORM pg_temp.eq(e.confidence, NULL::numeric, 'R2 confidence cleared: ' || e.dedupe_key);
    PERFORM pg_temp.eq(e.body_text, NULL::text, 'R2 text cleared: ' || e.dedupe_key);
    PERFORM pg_temp.eq(e.purged_at IS NOT NULL, true, 'R2 marked as purged: ' || e.dedupe_key);
    -- What the app still needs stays.
    PERFORM pg_temp.eq(e.dedupe_key IS NOT NULL AND e.bank_id = 'apap' AND e.template_id = 'purchase'
                       AND e.reason = 'no template matched' AND e.reason_code = 'missed_day'
                       AND e.received_at IS NOT NULL AND e.processed_at IS NOT NULL, true,
                       'R3 dedupe key, bank, template, reason and dates stay: ' || e.dedupe_key);
  END LOOP;
END $$;

-- R4. The movement keeps its link and its own description.
SELECT pg_temp.eq((pg_temp.email('old-recorded')).transaction_id, 'a9000000-0000-0000-0000-0000000000f1'::uuid, 'R4 the email still points at its movement');
SELECT pg_temp.eq((SELECT description FROM public.transactions WHERE id = 'a9000000-0000-0000-0000-0000000000f1'), 'Colmado de prueba', 'R4 the movement keeps its description');

-- R5. Recent and pending emails are untouched.
SELECT pg_temp.eq((pg_temp.email('new-recorded')).event IS NOT NULL AND (pg_temp.email('new-recorded')).purged_at IS NULL, true, 'R5 resolved 89 days ago: kept');
SELECT pg_temp.eq((pg_temp.email('old-pending')).body_text, 'Texto que la persona aún tiene que ver', 'R5 pending keeps its text, however old');
SELECT pg_temp.eq((pg_temp.email('old-pending')).event IS NOT NULL, true, 'R5 pending keeps its event');
SELECT pg_temp.eq((pg_temp.email('old-failed')).subject, 'Consumo en Colmado de prueba', 'R5 failed keeps its subject');

-- R6. A second run finds nothing, and the same email is never taken twice.
CREATE TEMP TABLE first_run AS SELECT dedupe_key, purged_at FROM public.inbound_emails WHERE purged_at IS NOT NULL;
SELECT pg_temp.eq(public.purge_resolved_inbound_emails(), 0, 'R6 a second run clears nothing');
SELECT pg_temp.eq((SELECT count(*) FROM first_run f JOIN public.inbound_emails e USING (dedupe_key) WHERE e.purged_at <> f.purged_at), 0::bigint, 'R6 what was purged is not touched again');
DO $$ BEGIN
  INSERT INTO public.inbound_emails (user_id, dedupe_key, storage_path) VALUES ('00000000-0000-0000-0000-0000000000a9', 'old-recorded', 'x.eml');
  RAISE EXCEPTION 'FAIL R6 the dedupe key no longer blocks a repeat';
EXCEPTION WHEN unique_violation THEN RAISE NOTICE 'ok  R6 the dedupe key still blocks a repeat';
END $$;

-- R7. «Ver correo» on a purged email answers with nothing to show, not an error.
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a9","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
SELECT pg_temp.eq(public.inbound_email_body((pg_temp.email('old-recorded')).id) - 'receivedAt',
  '{"from": null, "subject": "", "text": null}'::jsonb, 'R7 Ver correo: nothing from the email left');

-- R8. Only the scheduled job runs it: neither the person nor the service key.
DO $$ BEGIN
  PERFORM public.purge_resolved_inbound_emails();
  RAISE EXCEPTION 'FAIL R8 authenticated could run the purge';
EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'ok  R8 authenticated cannot run the purge';
END $$;
RESET ROLE;
SET LOCAL ROLE service_role;
DO $$ BEGIN
  PERFORM public.purge_resolved_inbound_emails();
  RAISE EXCEPTION 'FAIL R8b service_role could run the purge';
EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'ok  R8b service_role cannot run the purge';
END $$;
RESET ROLE;

-- R9. Never a window shorter than a day (a typo must not wipe every resolved email).
DO $$ BEGIN
  PERFORM public.purge_resolved_inbound_emails(interval '0 days');
  RAISE EXCEPTION 'FAIL R9 accepted a zero window';
EXCEPTION WHEN check_violation THEN RAISE NOTICE 'ok  R9 a window under one day is refused';
END $$;

-- R10. Scheduled once a day.
SELECT pg_temp.eq((SELECT count(*) FROM cron.job WHERE jobname = 'inbound-email-retention'
                   AND command = 'SELECT public.purge_resolved_inbound_emails()'), 1::bigint, 'R10 runs every day');

-- R11. After the migration no resolved email keeps its text.
SELECT pg_temp.eq((SELECT count(*) FROM public.inbound_emails
                   WHERE body_text IS NOT NULL AND status IN ('recorded', 'ignored', 'dismissed')
                     AND dedupe_key NOT LIKE 'new-%'), 0::bigint, 'R11 no resolved email older than this test keeps its text');

ROLLBACK;
