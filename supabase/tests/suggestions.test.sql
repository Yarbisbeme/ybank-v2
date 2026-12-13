-- "Ideas y mejoras" (migration 20261213100000_suggestions): who sees and writes what, the stages,
-- the daily limit and internal notes. Run against a LOCAL database only; rolled back. Fictitious
-- data.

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

INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-0000-0000-0000000005a1', 'sa@test.local'),
  ('00000000-0000-0000-0000-0000000005b1', 'sb@test.local'),
  ('00000000-0000-0000-0000-0000000005ad', 'admin@test.local');
INSERT INTO public.profiles (id, full_name) VALUES
  ('00000000-0000-0000-0000-0000000005a1', 'Ana Prueba'),
  ('00000000-0000-0000-0000-0000000005ad', 'Rafa Taller')
ON CONFLICT (id) DO UPDATE SET full_name = excluded.full_name;
INSERT INTO public.app_admins (user_id) VALUES ('00000000-0000-0000-0000-0000000005ad');

SET LOCAL ROLE authenticated;

-- A hands in cards.
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000005a1');
DO $$
DECLARE v1 uuid; v2 uuid;
BEGIN
  PERFORM pg_temp.eq(public.is_app_admin(), false, 'S1 a person is not admin');
  v1 := public.submit_suggestion('improvement', '  Ver el gasto del mes por semana  ', 'Detalle', '5a000000-0000-0000-0000-000000000001');
  v2 := public.submit_suggestion('improvement', 'Ver el gasto del mes por semana', 'Detalle', '5a000000-0000-0000-0000-000000000001');
  PERFORM pg_temp.eq(v1, v2, 'S2 the same client id hands in one card');
  PERFORM pg_temp.eq((SELECT count(*) FROM public.my_suggestions()), 1::bigint, 'S2 one card in the deck');
  PERFORM pg_temp.eq((SELECT title FROM public.my_suggestions()), 'Ver el gasto del mes por semana', 'S3 title trimmed');
  PERFORM pg_temp.eq((SELECT status || '/' || seen_status FROM public.my_suggestions()), 'new/new', 'S3 starts in Recibida, seen');

  PERFORM pg_temp.eq(pg_temp.code_of($q$SELECT public.submit_suggestion('idea', '  ', '', gen_random_uuid())$q$),
    'ybank.suggestion_title_required', 'S4 empty title refused');
  PERFORM pg_temp.eq(pg_temp.code_of($q$SELECT public.submit_suggestion('idea', 'Ok', '', gen_random_uuid())$q$),
    'ybank.suggestion_title_too_short', 'S4 two letters refused');
  PERFORM pg_temp.eq(pg_temp.code_of($q$SELECT public.submit_suggestion('idea', 'Tres', repeat('x', 2001), gen_random_uuid())$q$),
    'ybank.suggestion_too_long', 'S4 body over 2000 refused');
  PERFORM pg_temp.eq(pg_temp.code_of($q$SELECT public.submit_suggestion('rocket', 'Tres', '', gen_random_uuid())$q$),
    'ybank.suggestion_invalid', 'S4 unknown kind refused');
  PERFORM pg_temp.eq(pg_temp.code_of($q$SELECT public.submit_suggestion('idea', 'Tres', repeat('x', 2000), gen_random_uuid())$q$),
    'ok', 'S4 exactly 2000 accepted');
END $$;

-- Daily limit: 5 per day, withdrawn ones count, a retry of a handed-in card still answers.
DO $$
DECLARE v uuid;
BEGIN
  PERFORM public.submit_suggestion('idea', 'Tercera ficha', '', '5a000000-0000-0000-0000-000000000003');
  v := public.submit_suggestion('problem', 'Cuarta ficha', '', '5a000000-0000-0000-0000-000000000004');
  PERFORM public.withdraw_suggestion(v);
  PERFORM pg_temp.eq((SELECT count(*) FROM public.my_suggestions()), 3::bigint, 'L1 a withdrawn card leaves the deck');
  PERFORM public.submit_suggestion('idea', 'Quinta ficha', '', '5a000000-0000-0000-0000-000000000005');
  PERFORM pg_temp.eq(pg_temp.code_of($q$SELECT public.submit_suggestion('idea', 'Sexta ficha', '', gen_random_uuid())$q$),
    'ybank.suggestion_rate_limited', 'L2 the sixth card of the day is refused, withdrawn ones count');
  PERFORM pg_temp.eq(pg_temp.code_of($q$SELECT public.submit_suggestion('idea', 'Quinta ficha', '', '5a000000-0000-0000-0000-000000000005')$q$),
    'ok', 'L3 retrying a card already handed in still answers');
END $$;

-- No direct writes, and nobody makes themselves admin.
SELECT pg_temp.eq(pg_temp.code_of($q$INSERT INTO public.suggestions (user_id, kind, title, client_id) VALUES ('00000000-0000-0000-0000-0000000005a1', 'idea', 'Directa', gen_random_uuid())$q$),
  '42501', 'W1 no direct insert');
SELECT pg_temp.eq(pg_temp.code_of($q$UPDATE public.suggestions SET status = 'done', shipped_path = '/x'$q$),
  '42501', 'W2 no direct update');
SELECT pg_temp.eq(pg_temp.code_of($q$INSERT INTO public.suggestion_messages (suggestion_id, author_role, body) SELECT id, 'admin', 'x' FROM public.suggestions LIMIT 1$q$),
  '42501', 'W3 no direct note');
SELECT pg_temp.eq(pg_temp.code_of($q$INSERT INTO public.app_admins (user_id) VALUES ('00000000-0000-0000-0000-0000000005a1')$q$),
  '42501', 'W4 nobody makes themselves admin');
SELECT pg_temp.eq(pg_temp.code_of($q$SELECT public.set_suggestion_status((SELECT id FROM public.suggestions LIMIT 1), 'reviewing')$q$),
  'ybank.suggestion_not_admin', 'W5 a person cannot stamp a stage');
SELECT pg_temp.eq(pg_temp.code_of($q$SELECT public.admin_list_suggestions()$q$),
  'ybank.suggestion_not_admin', 'W6 a person cannot open the workshop');
SELECT pg_temp.eq(pg_temp.code_of($q$SELECT public.post_suggestion_message((SELECT id FROM public.suggestions LIMIT 1), 'Nota', true)$q$),
  'ybank.suggestion_not_admin', 'W7 a person cannot leave an internal note');
SELECT pg_temp.eq(pg_temp.code_of($q$SELECT public.post_suggestion_message((SELECT id FROM public.suggestions LIMIT 1), 'Nota', false, true)$q$),
  'ybank.suggestion_not_admin', 'W8 a person cannot write as the workshop');
SELECT pg_temp.eq(pg_temp.code_of($q$SELECT * FROM public.suggestion_notes((SELECT id FROM public.suggestions LIMIT 1), true)$q$),
  'ybank.suggestion_not_admin', 'W9 a person cannot read the workshop''s side');

-- B sees nothing of A's.
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000005b1');
DO $$
DECLARE v uuid;
BEGIN
  SELECT s.id INTO v FROM public.suggestions s LIMIT 1;
  PERFORM pg_temp.eq(v, NULL::uuid, 'R1 another person reads none of my cards');
  PERFORM pg_temp.eq((SELECT count(*) FROM public.my_suggestions()), 0::bigint, 'R1 nor in their deck');
END $$;
RESET ROLE;
SELECT pg_temp.eq(pg_temp.code_of(format($q$SET LOCAL ROLE authenticated; SELECT public.post_suggestion_message(%L, 'Hola'); $q$,
  (SELECT id FROM public.suggestions WHERE client_id = '5a000000-0000-0000-0000-000000000001'))),
  'ybank.suggestion_not_found', 'R2 another person cannot write on my card');
RESET ROLE;
SELECT pg_temp.eq(pg_temp.code_of(format($q$SET LOCAL ROLE authenticated; SELECT public.withdraw_suggestion(%L); $q$,
  (SELECT id FROM public.suggestions WHERE client_id = '5a000000-0000-0000-0000-000000000001'))),
  'ybank.suggestion_not_found', 'R3 another person cannot withdraw my card');
RESET ROLE;

-- The admin works the workshop.
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000005ad');
DO $$
DECLARE v uuid; v_other uuid;
BEGIN
  PERFORM pg_temp.eq(public.is_app_admin(), true, 'A1 the admin is admin');
  PERFORM pg_temp.eq((SELECT count(*) FROM public.admin_list_suggestions()), 4::bigint, 'A1 the workshop lists every card but withdrawn ones');
  PERFORM pg_temp.eq((SELECT DISTINCT author_name FROM public.admin_list_suggestions()), 'Ana', 'A1 the author by first name');
  SELECT s.id INTO v FROM public.suggestions s WHERE s.client_id = '5a000000-0000-0000-0000-000000000001';
  SELECT s.id INTO v_other FROM public.suggestions s WHERE s.client_id = '5a000000-0000-0000-0000-000000000003';

  PERFORM public.set_suggestion_status(v, 'reviewing');
  PERFORM public.set_suggestion_status(v, 'planned');
  PERFORM pg_temp.eq(pg_temp.code_of(format($q$SELECT public.set_suggestion_status(%L, 'reviewing')$q$, v)),
    'ybank.suggestion_invalid', 'A2 a stage never goes back');
  PERFORM pg_temp.eq(pg_temp.code_of(format($q$SELECT public.set_suggestion_status(%L, 'declined', '  ')$q$, v_other)),
    'ybank.suggestion_reason_required', 'A3 declining needs a reason');
  PERFORM public.set_suggestion_status(v_other, 'declined', 'YBank no mueve dinero entre bancos');

  PERFORM public.post_suggestion_message(v, 'Me gusta, la empiezo pronto.', false, true);
  PERFORM public.post_suggestion_message(v, 'Revisar con el reporte mensual', true, true);
  PERFORM pg_temp.eq((SELECT count(*) FROM public.suggestion_notes(v, true)), 2::bigint, 'A4 the admin sees both notes');
  PERFORM pg_temp.eq(pg_temp.code_of(format($q$SELECT public.post_suggestion_message(%L, 'Hola')$q$, v)),
    'ybank.suggestion_not_found', 'A4 outside the workshop the admin cannot write on someone else''s card');
  PERFORM pg_temp.eq(pg_temp.code_of(format($q$SELECT public.post_suggestion_message(%L, 'Hola', true)$q$, v)),
    'ybank.suggestion_not_admin', 'A4 an internal note is only written from the workshop');
END $$;

-- A sees the new stages once, the visible note and the reason; never the internal note.
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000005a1');
DO $$
DECLARE v uuid; v_other uuid;
BEGIN
  SELECT s.id INTO v FROM public.suggestions s WHERE s.client_id = '5a000000-0000-0000-0000-000000000001';
  SELECT s.id INTO v_other FROM public.suggestions s WHERE s.client_id = '5a000000-0000-0000-0000-000000000003';
  PERFORM pg_temp.eq((SELECT status || '/' || seen_status FROM public.my_suggestions() WHERE id = v), 'planned/new', 'P1 new stages to punch');
  PERFORM public.mark_suggestions_seen();
  PERFORM pg_temp.eq((SELECT status || '/' || seen_status FROM public.my_suggestions() WHERE id = v), 'planned/planned', 'P2 punched only once');

  PERFORM pg_temp.eq((SELECT unread_count FROM public.my_suggestions() WHERE id = v), 1, 'N1 one unread note (the internal one does not count)');
  PERFORM pg_temp.eq((SELECT count(*) FROM public.suggestion_notes(v)), 1::bigint, 'N2 the author reads only the visible note');
  PERFORM pg_temp.eq((SELECT author_name FROM public.suggestion_notes(v)), 'Rafa', 'N2 signed with the admin''s first name');
  PERFORM pg_temp.eq((SELECT count(*) FROM public.suggestion_messages m WHERE m.suggestion_id = v), 1::bigint, 'N3 nor through the table');
  PERFORM public.mark_suggestion_read(v);
  PERFORM pg_temp.eq((SELECT unread_count FROM public.my_suggestions() WHERE id = v), 0, 'N4 reading clears the mark');

  PERFORM public.post_suggestion_message(v, 'Gracias, que la semana empiece el lunes');
  PERFORM pg_temp.eq((SELECT author_role || '/' || is_mine::text FROM public.suggestion_notes(v) ORDER BY created_at DESC, id LIMIT 1), 'user/true', 'N5 my reply is mine');

  PERFORM pg_temp.eq(pg_temp.code_of(format($q$SELECT public.withdraw_suggestion(%L)$q$, v)),
    'ybank.suggestion_closed', 'X1 a card that moved on cannot be withdrawn');
  PERFORM pg_temp.eq((SELECT decline_reason FROM public.my_suggestions() WHERE id = v_other), 'YBank no mueve dinero entre bancos', 'X2 the reason reaches the author');
END $$;

-- The admin sees the reply as unread, ships the idea with a destination; then it stays closed.
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000005ad');
DO $$
DECLARE v uuid;
BEGIN
  SELECT s.id INTO v FROM public.suggestions s WHERE s.client_id = '5a000000-0000-0000-0000-000000000001';
  PERFORM pg_temp.eq((SELECT unread_count FROM public.admin_list_suggestions() WHERE id = v), 1, 'A5 the author''s reply is unread in the workshop');
  PERFORM public.set_suggestion_status(v, 'in_progress');
  PERFORM pg_temp.eq(pg_temp.code_of(format($q$SELECT public.set_suggestion_status(%L, 'done')$q$, v)),
    'ybank.suggestion_destination_required', 'A6 YBank needs a destination');
  PERFORM pg_temp.eq(pg_temp.code_of(format($q$SELECT public.set_suggestion_status(%L, 'done', NULL, 'https://evil.example')$q$, v)),
    'ybank.suggestion_destination_required', 'A6 the destination is an in-app path');
  PERFORM public.set_suggestion_status(v, 'done', NULL, '/settings?tab=goals');
  PERFORM pg_temp.eq(pg_temp.code_of(format($q$SELECT public.set_suggestion_status(%L, 'declined', 'Otra razón')$q$, v)),
    'ybank.suggestion_closed', 'A7 a card in YBank stays there');
END $$;

-- The admin hands in a card of their own: the workshop and the deck stay two seats.
SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000005ad');
DO $$
DECLARE v uuid;
BEGIN
  v := public.submit_suggestion('idea', 'Mi propia ficha QA', '', '5a000000-0000-0000-0000-0000000000ad');
  PERFORM public.post_suggestion_message(v, 'La miro en el taller', false, true);
  PERFORM public.post_suggestion_message(v, 'Solo para el taller', true, true);
  PERFORM pg_temp.eq((SELECT count(*) FROM public.suggestion_notes(v)), 1::bigint, 'S1 from the deck the internal note stays in the workshop');
  PERFORM pg_temp.eq((SELECT author_role || '/' || is_mine::text FROM public.suggestion_notes(v)), 'admin/false', 'S1 and the workshop''s note reads as YBank''s');
  PERFORM pg_temp.eq((SELECT unread_count FROM public.my_suggestions() WHERE id = v), 1, 'S2 unread in the deck');
  PERFORM public.mark_suggestion_read(v, true);
  PERFORM pg_temp.eq((SELECT unread_count FROM public.my_suggestions() WHERE id = v), 1, 'S2 reading on the bench leaves the deck''s mark');
  PERFORM public.post_suggestion_message(v, 'Respondo como autor');
  PERFORM pg_temp.eq((SELECT unread_count FROM public.admin_list_suggestions() WHERE id = v), 1, 'S3 the reply from the deck is unread in the workshop');
  PERFORM pg_temp.eq((SELECT author_role || '/' || is_mine::text FROM public.suggestion_notes(v, true) ORDER BY created_at DESC, id LIMIT 1), 'user/false', 'S3 and on the bench it reads as the author''s');
END $$;

SELECT pg_temp.as_user('00000000-0000-0000-0000-0000000005a1');
SELECT pg_temp.eq((SELECT status || ' ' || shipped_path FROM public.my_suggestions() WHERE title = 'Ver el gasto del mes por semana'),
  'done /settings?tab=goals', 'D1 the author sees it in YBank with its destination');

-- anon has nothing.
RESET ROLE;
SET LOCAL ROLE anon;
SELECT pg_temp.eq(pg_temp.code_of($q$SELECT public.my_suggestions()$q$), '42501', 'Z1 signed-out callers cannot read the deck');
RESET ROLE;

ROLLBACK;
