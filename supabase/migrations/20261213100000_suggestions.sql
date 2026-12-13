-- "Ideas y mejoras" (Ajustes): each person hands in idea cards and follows them through five
-- stages; the app's admin reviews them in the "Taller" tab, stamps the stages and answers on the
-- back of the card. Phase 1 of plan-buzon-de-ideas (approved by the owner, 2026-12-13).
--
-- Everything lives here so the web and the future mobile apps share one contract (doc 04):
-- reads and writes go through the functions below; the tables can be read under RLS but never
-- written directly. The AI columns exist but nothing fills them yet (phase 1 keeps AI in the DB
-- only).
--
-- Who is admin: public.app_admins, filled by hand per environment with the owner's authorization,
-- never from the repo or the app. It is a separate table because profiles can be updated by its
-- owner (profiles_update_own), so a flag there would let anyone make themselves admin.

CREATE TABLE public.app_admins (
  user_id uuid PRIMARY KEY REFERENCES auth.users (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.app_admins ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_admins FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.is_app_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (SELECT 1 FROM public.app_admins a WHERE a.user_id = (SELECT auth.uid()))
$$;
REVOKE ALL ON FUNCTION public.is_app_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_app_admin() TO authenticated;

-- The five stages in order, then the two ends that leave the deck's path.
CREATE FUNCTION public.suggestion_stage_rank(p_status text)
RETURNS integer
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT CASE p_status
    WHEN 'new' THEN 1 WHEN 'reviewing' THEN 2 WHEN 'planned' THEN 3
    WHEN 'in_progress' THEN 4 WHEN 'done' THEN 5 ELSE NULL END
$$;

CREATE TABLE public.suggestions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('idea', 'improvement', 'problem')),
  title text NOT NULL CHECK (char_length(title) BETWEEN 3 AND 120),
  body text NOT NULL DEFAULT '' CHECK (char_length(body) <= 2000),
  status text NOT NULL DEFAULT 'new'
    CHECK (status IN ('new', 'reviewing', 'planned', 'in_progress', 'done', 'declined', 'withdrawn')),
  client_id uuid NOT NULL,
  -- The stage the author last saw on the deck: the screen punches only the stages after it, once.
  author_seen_status text NOT NULL DEFAULT 'new',
  author_last_read_at timestamptz NOT NULL DEFAULT now(),
  admin_last_read_at timestamptz,
  decline_reason text CHECK (decline_reason IS NULL OR char_length(decline_reason) BETWEEN 3 AND 500),
  -- Where "Muéstrame" takes the author once the idea is in YBank: an in-app path chosen by the admin.
  shipped_path text CHECK (shipped_path IS NULL OR shipped_path ~ '^/[a-z0-9/_-]*(\?[a-z0-9=&_-]*)?$'),
  ai_summary text,
  ai_topic text,
  ai_group_id uuid,
  duplicate_of uuid REFERENCES public.suggestions (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  status_changed_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, client_id),
  CHECK (status <> 'declined' OR decline_reason IS NOT NULL),
  CHECK (status <> 'done' OR shipped_path IS NOT NULL)
);
CREATE INDEX suggestions_user_created ON public.suggestions (user_id, created_at DESC);
CREATE INDEX suggestions_status_created ON public.suggestions (status, created_at);

CREATE TABLE public.suggestion_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  suggestion_id uuid NOT NULL REFERENCES public.suggestions (id) ON DELETE CASCADE,
  author_id uuid REFERENCES auth.users (id) ON DELETE SET NULL,
  author_role text NOT NULL CHECK (author_role IN ('user', 'admin', 'ai')),
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 2000),
  -- False for the admin's internal notes (and, later, the AI's drafts): never shown to the author.
  visible_to_author boolean NOT NULL DEFAULT true,
  -- clock time, not transaction time: read marks are compared with it.
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX suggestion_messages_suggestion ON public.suggestion_messages (suggestion_id, created_at);

ALTER TABLE public.suggestions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.suggestion_messages ENABLE ROW LEVEL SECURITY;

-- Reads only; every write goes through the functions below.
REVOKE ALL ON public.suggestions, public.suggestion_messages FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.suggestions, public.suggestion_messages TO authenticated;

CREATE POLICY suggestions_select_own_or_admin ON public.suggestions
  FOR SELECT TO authenticated
  USING ((user_id = (SELECT auth.uid()) AND status <> 'withdrawn') OR (SELECT public.is_app_admin()));

CREATE POLICY suggestion_messages_select ON public.suggestion_messages
  FOR SELECT TO authenticated
  USING (
    (SELECT public.is_app_admin())
    OR (visible_to_author AND EXISTS (
      SELECT 1 FROM public.suggestions s
      WHERE s.id = suggestion_id AND s.user_id = (SELECT auth.uid()) AND s.status <> 'withdrawn'))
  );

-- Hand in a card. Idempotent by client_id (a double tap or a retry returns the same card), and
-- at most 5 cards per person per day (Santo Domingo day), withdrawn ones included so that
-- withdrawing does not reset the count.
CREATE FUNCTION public.submit_suggestion(p_kind text, p_title text, p_body text, p_client_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_title text := btrim(coalesce(p_title, ''));
  v_body text := btrim(coalesce(p_body, ''));
  v_id uuid;
  v_today_count integer;
BEGIN
  IF v_user IS NULL THEN
    PERFORM public.app_error('ybank.not_authenticated', 'Inicia sesión para continuar', '{}'::jsonb, 'insufficient_privilege');
  END IF;
  IF p_client_id IS NULL THEN
    PERFORM public.app_error('ybank.suggestion_invalid', 'La ficha no es válida', '{}'::jsonb, 'check_violation');
  END IF;

  SELECT s.id INTO v_id FROM public.suggestions s WHERE s.user_id = v_user AND s.client_id = p_client_id;
  IF v_id IS NOT NULL THEN
    RETURN v_id;
  END IF;

  IF p_kind IS NULL OR p_kind NOT IN ('idea', 'improvement', 'problem') THEN
    PERFORM public.app_error('ybank.suggestion_invalid', 'La ficha no es válida', '{}'::jsonb, 'check_violation');
  END IF;
  IF v_title = '' THEN
    PERFORM public.app_error('ybank.suggestion_title_required', 'Escribe tu idea en una frase.', '{}'::jsonb, 'check_violation');
  END IF;
  IF char_length(v_title) < 3 THEN
    PERFORM public.app_error('ybank.suggestion_title_too_short', 'Usa al menos 3 letras.', '{"min": 3}'::jsonb, 'check_violation');
  END IF;
  IF char_length(v_title) > 120 OR char_length(v_body) > 2000 THEN
    PERFORM public.app_error('ybank.suggestion_too_long', 'La ficha es demasiado larga', '{"title": 120, "body": 2000}'::jsonb, 'check_violation');
  END IF;

  -- One card at a time per person, so two parallel calls cannot both pass the daily count.
  PERFORM pg_advisory_xact_lock(hashtextextended('suggestions:' || v_user::text, 0));
  SELECT s.id INTO v_id FROM public.suggestions s WHERE s.user_id = v_user AND s.client_id = p_client_id;
  IF v_id IS NOT NULL THEN
    RETURN v_id;
  END IF;

  SELECT count(*) INTO v_today_count FROM public.suggestions s
  WHERE s.user_id = v_user
    AND (s.created_at AT TIME ZONE 'America/Santo_Domingo')::date = (now() AT TIME ZONE 'America/Santo_Domingo')::date;
  IF v_today_count >= 5 THEN
    PERFORM public.app_error('ybank.suggestion_rate_limited', 'Ya entregaste 5 fichas hoy. Puedes volver mañana.', '{"limit": 5}'::jsonb, 'check_violation');
  END IF;

  INSERT INTO public.suggestions (user_id, kind, title, body, client_id)
  VALUES (v_user, p_kind, v_title, v_body, p_client_id)
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;

-- The deck: the caller's own cards, newest first, with what the screen needs to punch new stages
-- and mark unread notes.
CREATE FUNCTION public.my_suggestions()
RETURNS TABLE (
  id uuid, kind text, title text, body text, status text, seen_status text,
  decline_reason text, shipped_path text, unread_count integer, note_count integer,
  created_at timestamptz, status_changed_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT s.id, s.kind, s.title, s.body, s.status, s.author_seen_status,
    s.decline_reason, s.shipped_path,
    (SELECT count(*)::integer FROM public.suggestion_messages m
      WHERE m.suggestion_id = s.id AND m.visible_to_author AND m.author_role <> 'user'
        AND m.created_at > s.author_last_read_at),
    (SELECT count(*)::integer FROM public.suggestion_messages m
      WHERE m.suggestion_id = s.id AND m.visible_to_author),
    s.created_at, s.status_changed_at
  FROM public.suggestions s
  WHERE s.user_id = (SELECT auth.uid()) AND s.status <> 'withdrawn'
  ORDER BY s.created_at DESC
$$;

-- The notes on the back of a card, oldest first. Admin notes are signed with the admin's first
-- name (the author cannot read the admin's profile). Internal notes only reach the admin.
CREATE FUNCTION public.suggestion_notes(p_suggestion_id uuid, p_workshop boolean DEFAULT false)
RETURNS TABLE (id uuid, author_role text, author_name text, is_mine boolean, internal boolean, body text, created_at timestamptz)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_workshop boolean := coalesce(p_workshop, false);
  v_owner uuid;
BEGIN
  -- Two seats: the author reads their card from the deck, the admin reads any card from the
  -- workshop. An admin who handed in a card sits in each seat in turn, never in both at once.
  IF v_workshop AND NOT public.is_app_admin() THEN
    PERFORM public.app_error('ybank.suggestion_not_admin', 'Solo el taller de YBank puede hacer eso', '{}'::jsonb, 'insufficient_privilege');
  END IF;
  SELECT s.user_id INTO v_owner FROM public.suggestions s WHERE s.id = p_suggestion_id AND s.status <> 'withdrawn';
  IF v_owner IS NULL OR (NOT v_workshop AND v_owner <> v_user) THEN
    PERFORM public.app_error('ybank.suggestion_not_found', 'No encontramos esa ficha', '{}'::jsonb, 'no_data_found');
  END IF;

  RETURN QUERY
  SELECT m.id, m.author_role,
    CASE WHEN m.author_role = 'admin'
      THEN nullif(split_part(btrim(coalesce(p.full_name, '')), ' ', 1), '') END,
    m.author_id IS NOT DISTINCT FROM v_user AND m.author_role = CASE WHEN v_workshop THEN 'admin' ELSE 'user' END,
    NOT m.visible_to_author,
    m.body, m.created_at
  FROM public.suggestion_messages m
  LEFT JOIN public.profiles p ON p.id = m.author_id
  WHERE m.suggestion_id = p_suggestion_id AND (v_workshop OR m.visible_to_author)
  ORDER BY m.created_at, m.id;
END $$;

-- A note on the back. The role comes from who calls, never from the client; only the admin can
-- leave an internal note. Withdrawn cards take no notes.
CREATE FUNCTION public.post_suggestion_message(p_suggestion_id uuid, p_body text, p_internal boolean DEFAULT false, p_workshop boolean DEFAULT false)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_workshop boolean := coalesce(p_workshop, false);
  v_internal boolean := coalesce(p_internal, false);
  v_body text := btrim(coalesce(p_body, ''));
  v_s public.suggestions;
  v_id uuid;
BEGIN
  IF v_user IS NULL THEN
    PERFORM public.app_error('ybank.not_authenticated', 'Inicia sesión para continuar', '{}'::jsonb, 'insufficient_privilege');
  END IF;
  -- The seat decides the voice: from the workshop the admin signs as YBank, from the deck the
  -- author answers as themselves, also when the admin answers a card they handed in.
  IF (v_workshop OR v_internal) AND NOT public.is_app_admin() THEN
    PERFORM public.app_error('ybank.suggestion_not_admin', 'Solo el taller de YBank puede hacer eso', '{}'::jsonb, 'insufficient_privilege');
  END IF;
  IF v_internal AND NOT v_workshop THEN
    PERFORM public.app_error('ybank.suggestion_not_admin', 'Solo el taller de YBank puede hacer eso', '{}'::jsonb, 'insufficient_privilege');
  END IF;
  SELECT * INTO v_s FROM public.suggestions s WHERE s.id = p_suggestion_id AND s.status <> 'withdrawn';
  IF v_s.id IS NULL OR (NOT v_workshop AND v_s.user_id <> v_user) THEN
    PERFORM public.app_error('ybank.suggestion_not_found', 'No encontramos esa ficha', '{}'::jsonb, 'no_data_found');
  END IF;
  IF v_body = '' OR char_length(v_body) > 2000 THEN
    PERFORM public.app_error('ybank.suggestion_note_invalid', 'Escribe una nota de hasta 2000 caracteres', '{"max": 2000}'::jsonb, 'check_violation');
  END IF;

  INSERT INTO public.suggestion_messages (suggestion_id, author_id, author_role, body, visible_to_author)
  VALUES (p_suggestion_id, v_user, CASE WHEN v_workshop THEN 'admin' ELSE 'user' END, v_body, NOT v_internal)
  RETURNING id INTO v_id;

  -- Writing a note means the writer has read the card up to now, in the seat they wrote from.
  IF v_workshop THEN
    UPDATE public.suggestions SET admin_last_read_at = clock_timestamp(), updated_at = now() WHERE id = p_suggestion_id;
  ELSE
    UPDATE public.suggestions SET author_last_read_at = clock_timestamp(), updated_at = now() WHERE id = p_suggestion_id;
  END IF;
  RETURN v_id;
END $$;

-- Opening the back of a card clears its unread mark, on the caller's side.
CREATE FUNCTION public.mark_suggestion_read(p_suggestion_id uuid, p_workshop boolean DEFAULT false)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_workshop boolean := coalesce(p_workshop, false);
  v_owner uuid;
BEGIN
  IF v_workshop AND NOT public.is_app_admin() THEN
    PERFORM public.app_error('ybank.suggestion_not_admin', 'Solo el taller de YBank puede hacer eso', '{}'::jsonb, 'insufficient_privilege');
  END IF;
  SELECT s.user_id INTO v_owner FROM public.suggestions s WHERE s.id = p_suggestion_id AND s.status <> 'withdrawn';
  IF v_owner IS NULL OR (NOT v_workshop AND v_owner <> v_user) THEN
    PERFORM public.app_error('ybank.suggestion_not_found', 'No encontramos esa ficha', '{}'::jsonb, 'no_data_found');
  END IF;
  -- Reading in one seat leaves the other seat's unread notes as they were.
  UPDATE public.suggestions SET
    author_last_read_at = CASE WHEN v_workshop THEN author_last_read_at ELSE clock_timestamp() END,
    admin_last_read_at = CASE WHEN v_workshop THEN clock_timestamp() ELSE admin_last_read_at END
  WHERE id = p_suggestion_id;
END $$;

-- The deck was shown: every stage it punched counts as seen, so it is punched only once.
CREATE FUNCTION public.mark_suggestions_seen()
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  UPDATE public.suggestions SET author_seen_status = status
  WHERE user_id = (SELECT auth.uid()) AND author_seen_status IS DISTINCT FROM status AND status <> 'withdrawn'
$$;

-- Pull a card back while nobody has reviewed it yet. It leaves the deck but still counts toward
-- the day's limit.
CREATE FUNCTION public.withdraw_suggestion(p_suggestion_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_s public.suggestions;
BEGIN
  SELECT * INTO v_s FROM public.suggestions s
  WHERE s.id = p_suggestion_id AND s.user_id = (SELECT auth.uid()) AND s.status <> 'withdrawn';
  IF v_s.id IS NULL THEN
    PERFORM public.app_error('ybank.suggestion_not_found', 'No encontramos esa ficha', '{}'::jsonb, 'no_data_found');
  END IF;
  IF v_s.status <> 'new' THEN
    PERFORM public.app_error('ybank.suggestion_closed', 'Esa ficha ya no se puede cambiar', '{}'::jsonb, 'check_violation');
  END IF;
  UPDATE public.suggestions SET status = 'withdrawn', updated_at = now(), status_changed_at = now()
  WHERE id = p_suggestion_id;
END $$;

-- The admin stamps a card: forward through the stages, or declined with a reason. "done" needs
-- the in-app destination for "Muéstrame". A card that reached YBank or was declined stays so.
CREATE FUNCTION public.set_suggestion_status(
  p_suggestion_id uuid, p_status text, p_decline_reason text DEFAULT NULL, p_shipped_path text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_s public.suggestions;
  v_reason text := nullif(btrim(coalesce(p_decline_reason, '')), '');
  v_path text := nullif(btrim(coalesce(p_shipped_path, '')), '');
BEGIN
  IF NOT public.is_app_admin() THEN
    PERFORM public.app_error('ybank.suggestion_not_admin', 'Solo el taller de YBank puede hacer eso', '{}'::jsonb, 'insufficient_privilege');
  END IF;
  SELECT * INTO v_s FROM public.suggestions s WHERE s.id = p_suggestion_id AND s.status <> 'withdrawn' FOR UPDATE;
  IF v_s.id IS NULL THEN
    PERFORM public.app_error('ybank.suggestion_not_found', 'No encontramos esa ficha', '{}'::jsonb, 'no_data_found');
  END IF;
  IF v_s.status IN ('done', 'declined') THEN
    PERFORM public.app_error('ybank.suggestion_closed', 'Esa ficha ya no se puede cambiar', '{}'::jsonb, 'check_violation');
  END IF;

  IF p_status = 'declined' THEN
    IF v_reason IS NULL OR char_length(v_reason) < 3 OR char_length(v_reason) > 500 THEN
      PERFORM public.app_error('ybank.suggestion_reason_required', 'Escribe por qué se descarta', '{}'::jsonb, 'check_violation');
    END IF;
  ELSIF public.suggestion_stage_rank(p_status) IS NULL
        OR public.suggestion_stage_rank(p_status) <= public.suggestion_stage_rank(v_s.status) THEN
    PERFORM public.app_error('ybank.suggestion_invalid', 'La ficha no es válida', '{}'::jsonb, 'check_violation');
  ELSIF p_status = 'done' AND (v_path IS NULL OR v_path !~ '^/[a-z0-9/_-]*(\?[a-z0-9=&_-]*)?$') THEN
    PERFORM public.app_error('ybank.suggestion_destination_required', 'Elige a qué pantalla lleva "Muéstrame"', '{}'::jsonb, 'check_violation');
  END IF;

  UPDATE public.suggestions SET
    status = p_status,
    decline_reason = CASE WHEN p_status = 'declined' THEN v_reason ELSE decline_reason END,
    shipped_path = CASE WHEN p_status = 'done' THEN v_path ELSE shipped_path END,
    admin_last_read_at = clock_timestamp(),
    updated_at = now(),
    status_changed_at = now()
  WHERE id = p_suggestion_id;
END $$;

-- The workshop: every card but withdrawn ones, oldest first, with the author's first name and
-- the notes from the author the admin has not read yet.
CREATE FUNCTION public.admin_list_suggestions()
RETURNS TABLE (
  id uuid, kind text, title text, body text, status text, author_name text,
  decline_reason text, shipped_path text, unread_count integer, note_count integer,
  created_at timestamptz, status_changed_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT public.is_app_admin() THEN
    PERFORM public.app_error('ybank.suggestion_not_admin', 'Solo el taller de YBank puede hacer eso', '{}'::jsonb, 'insufficient_privilege');
  END IF;
  RETURN QUERY
  SELECT s.id, s.kind, s.title, s.body, s.status,
    nullif(split_part(btrim(coalesce(p.full_name, '')), ' ', 1), ''),
    s.decline_reason, s.shipped_path,
    (SELECT count(*)::integer FROM public.suggestion_messages m
      WHERE m.suggestion_id = s.id AND m.author_role = 'user'
        AND (s.admin_last_read_at IS NULL OR m.created_at > s.admin_last_read_at)),
    (SELECT count(*)::integer FROM public.suggestion_messages m WHERE m.suggestion_id = s.id),
    s.created_at, s.status_changed_at
  FROM public.suggestions s
  LEFT JOIN public.profiles p ON p.id = s.user_id
  WHERE s.status <> 'withdrawn'
  ORDER BY s.created_at, s.id;
END $$;

REVOKE ALL ON FUNCTION public.suggestion_stage_rank(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.suggestion_stage_rank(text) TO authenticated;
REVOKE ALL ON FUNCTION public.submit_suggestion(text, text, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_suggestion(text, text, text, uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.my_suggestions() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_suggestions() TO authenticated;
REVOKE ALL ON FUNCTION public.suggestion_notes(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.suggestion_notes(uuid, boolean) TO authenticated;
REVOKE ALL ON FUNCTION public.post_suggestion_message(uuid, text, boolean, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.post_suggestion_message(uuid, text, boolean, boolean) TO authenticated;
REVOKE ALL ON FUNCTION public.mark_suggestion_read(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_suggestion_read(uuid, boolean) TO authenticated;
REVOKE ALL ON FUNCTION public.mark_suggestions_seen() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_suggestions_seen() TO authenticated;
REVOKE ALL ON FUNCTION public.withdraw_suggestion(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.withdraw_suggestion(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.set_suggestion_status(uuid, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_suggestion_status(uuid, text, text, text) TO authenticated;
REVOKE ALL ON FUNCTION public.admin_list_suggestions() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_suggestions() TO authenticated;
