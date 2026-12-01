-- "Ver correo" (20261201340000_inbox_email_text.sql): the email's text, to its owner only, never
-- for a security notice. Run against a LOCAL database (npm run test:sql). Rolled back. Fictitious.

BEGIN;

CREATE FUNCTION pg_temp.eq(actual anyelement, expected anyelement, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF actual IS DISTINCT FROM expected THEN RAISE EXCEPTION 'FAIL %: expected %, got %', label, expected, actual; END IF;
  RAISE NOTICE 'ok  %', label;
END $$;
CREATE FUNCTION pg_temp.id(p_key text) RETURNS uuid LANGUAGE sql SECURITY DEFINER AS $$
  SELECT id FROM public.inbound_emails WHERE dedupe_key = p_key
$$;
CREATE FUNCTION pg_temp.receive(p_key text, p_result jsonb) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_id uuid;
BEGIN
  SELECT r.email_id INTO v_id FROM public.ingestion_receive('d7d7d7d7d7d7', p_key, 'no-reply@apap.com.do', 'Aviso', now(), 'raw/' || p_key) r;
  RETURN public.ingest_bank_transaction(v_id, p_result);
END $$;
GRANT EXECUTE ON FUNCTION pg_temp.eq(anyelement, anyelement, text), pg_temp.id(text) TO authenticated;

INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-0000-0000-0000000000d7', 'd7@test.local'),
  ('00000000-0000-0000-0000-0000000000d8', 'd8@test.local');
INSERT INTO public.ingestion_addresses (user_id, alias) VALUES ('00000000-0000-0000-0000-0000000000d7', 'd7d7d7d7d7d7');

SET LOCAL ROLE service_role;
DO $$ BEGIN
  -- A notice with no movement keeps its text.
  PERFORM pg_temp.receive('t1', jsonb_build_object('status', 'unknown_template', 'confidence', 0, 'parserVersion', 't',
    'bankId', 'apap', 'reason', 'no template matched', 'trace', '[]'::jsonb,
    'bodyText', E'Hola Cliente Demo\nTu certificado vence pronto.'));
  -- A security notice: even if a text arrives, it is not kept.
  PERFORM pg_temp.receive('t2', jsonb_build_object('status', 'ignored', 'confidence', 1, 'parserVersion', 't',
    'bankId', 'apap', 'templateId', 'security-notice', 'reason', 'security_notice', 'trace', '[]'::jsonb,
    'bodyText', 'Tu clave temporal es: Demo-123'));
  -- Very long text is capped.
  PERFORM pg_temp.receive('t3', jsonb_build_object('status', 'unknown_template', 'confidence', 0, 'parserVersion', 't',
    'bankId', 'apap', 'reason', 'no template matched', 'trace', '[]'::jsonb, 'bodyText', repeat('x', 25000)));
END $$;
RESET ROLE;

SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000d7","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
DO $$ BEGIN
  PERFORM pg_temp.eq(public.inbound_email_body(pg_temp.id('t1'))->>'text', E'Hola Cliente Demo\nTu certificado vence pronto.', 'the owner reads the text');
  PERFORM pg_temp.eq(public.inbound_email_body(pg_temp.id('t1'))->>'subject', 'Aviso', 'with its subject');
  PERFORM pg_temp.eq(public.inbound_email_body(pg_temp.id('t2'))->>'text', NULL::text, 'a security notice has no text');
  PERFORM pg_temp.eq(length(public.inbound_email_body(pg_temp.id('t3'))->>'text'), 20000, 'long text capped at 20,000');
END $$;
RESET ROLE;

-- Another user cannot read it.
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000d8","role":"authenticated"}', true);
SET LOCAL ROLE authenticated;
DO $$ BEGIN
  BEGIN
    PERFORM public.inbound_email_body(pg_temp.id('t1'));
    RAISE EXCEPTION 'FAIL another user read the email';
  EXCEPTION WHEN no_data_found THEN RAISE NOTICE 'ok  another user cannot read it';
  END;
END $$;
RESET ROLE;

ROLLBACK;
