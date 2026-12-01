-- i18n: keep the language the person was using when they created their account (doc 07 P6).
-- profiles.language defaults to 'es', so someone browsing in English switched to Spanish on
-- sign-in (the profile wins). complete_onboarding() is where every user passes (email or Google;
-- signInWithOAuth cannot send extra data at sign-up), and it writes the profile atomically.
-- p->>'language' in ('es','en') is stored; anything else keeps the current value.

CREATE OR REPLACE FUNCTION public.complete_onboarding(p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE
  v_user uuid := auth.uid();
  v_full_name text := btrim(coalesce(p->>'full_name', ''));
  v_currency public.currency_code := coalesce(nullif(p->>'currency', ''), 'DOP')::public.currency_code;
  -- The language the person was using when signing up; anything else is ignored (never an error:
  -- an old client must not break onboarding).
  v_language text := CASE WHEN p->>'language' IN ('es', 'en') THEN p->>'language' END;
  v_account_name text := btrim(coalesce(p->>'account_name', ''));
  v_institution uuid := nullif(p->>'institution_id', '')::uuid;
  v_type public.account_type := coalesce(nullif(p->>'account_type', ''), 'savings')::public.account_type;
  v_balance numeric := coalesce(nullif(p->>'initial_balance', '')::numeric, 0);
  v_done boolean;
  v_primary uuid;
  v_account uuid;
BEGIN
  IF v_user IS NULL THEN
    PERFORM public.app_error('ybank.not_authenticated', 'Inicia sesión para continuar', '{}'::jsonb, 'insufficient_privilege');
  END IF;

  -- Serialise concurrent submits of the same user (double click, two tabs).
  PERFORM pg_advisory_xact_lock(hashtext('complete_onboarding:' || v_user::text));

  SELECT pr.onboarding_completed, pr.primary_account_id INTO v_done, v_primary
  FROM public.profiles pr WHERE pr.id = v_user;
  IF coalesce(v_done, false) THEN
    RETURN v_primary;
  END IF;

  IF v_full_name = '' THEN
    PERFORM public.app_error('ybank.name_required', 'El nombre es requerido', '{}'::jsonb, 'check_violation');
  END IF;
  IF v_account_name = '' THEN
    PERFORM public.app_error('ybank.account_name_required', 'El nombre de la cuenta es requerido', '{}'::jsonb, 'check_violation');
  END IF;
  IF v_type NOT IN ('checking', 'savings', 'cash') THEN
    -- Cards need a limit and investments other fields; they are added later from Cuentas.
    PERFORM public.app_error('ybank.onboarding_account_type_invalid', 'Tipo de cuenta no válido para el inicio', '{}'::jsonb, 'check_violation');
  END IF;
  IF v_type <> 'cash' AND (v_institution IS NULL OR NOT EXISTS (SELECT 1 FROM public.institutions i WHERE i.id = v_institution)) THEN
    PERFORM public.app_error('ybank.institution_required', 'Selecciona una institución financiera', '{}'::jsonb, 'check_violation');
  END IF;

  INSERT INTO public.accounts (user_id, institution_id, name, type, currency, initial_balance, current_balance, is_active)
  VALUES (v_user, v_institution, v_account_name, v_type, v_currency, v_balance, v_balance, true)
  RETURNING id INTO v_account;

  INSERT INTO public.profiles (id, full_name, currency_preference, onboarding_completed, primary_account_id, language)
  VALUES (v_user, v_full_name, v_currency, true, v_account, coalesce(v_language, 'es'))
  ON CONFLICT (id) DO UPDATE SET
    full_name = EXCLUDED.full_name,
    currency_preference = EXCLUDED.currency_preference,
    onboarding_completed = true,
    primary_account_id = EXCLUDED.primary_account_id,
    language = coalesce(v_language, public.profiles.language);

  RETURN v_account;
END $function$;
