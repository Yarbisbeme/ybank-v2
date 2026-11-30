-- D1 (doc 07): the default "Efectivo" account created for every new profile looked its
-- institution up by name = 'Efectivo', but the seeded institution is 'Efectivo / Cartera'. The
-- lookup never matched in any environment; it only worked because a hard-coded fallback UUID
-- happens to be that row's id. accounts.institution_id has a foreign key, so with a different
-- id the trigger would fail and abort the whole sign-up.
--
-- Now: the known id first, then any institution named "Efectivo…", and otherwise NULL (the
-- column is nullable). Sign-up never fails because of this lookup. Same account as before.

CREATE OR REPLACE FUNCTION public.crear_cuenta_efectivo_inicial()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_institution_id uuid;
BEGIN
  SELECT i.id INTO v_institution_id
  FROM public.institutions i
  WHERE i.id = '82467063-0b53-4fb1-961c-04d34c9fa535'
     OR i.name ILIKE 'Efectivo%'
  ORDER BY (i.id = '82467063-0b53-4fb1-961c-04d34c9fa535') DESC, i.name
  LIMIT 1;

  INSERT INTO public.accounts (
    user_id, institution_id, name, type, currency, initial_balance, current_balance,
    is_active, color, savings_goal, custom_pattern, custom_text_theme
  ) VALUES (
    NEW.id, v_institution_id, 'Efectivo', 'cash', 'DOP', 0, 0,
    true, '#69b9bf', 0, 'solid', 'dark'
  );

  RETURN NEW;
END;
$$;
