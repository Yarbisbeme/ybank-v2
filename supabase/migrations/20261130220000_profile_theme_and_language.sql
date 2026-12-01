-- Preferences audit (doc 07, P4 and P6).
--
-- P4: "Automático" (follow the device) could not be saved: profiles.theme_preference used the
-- enum custom_text_theme (light|dark). That enum is shared with accounts.custom_text_theme and
-- institutions.text_theme (a card's text colour), where 'system' means nothing, so the enum is
-- NOT extended: only this column becomes text with its own check. Existing values are kept;
-- new profiles start on 'system'.
--
-- P6: the app becomes multilingual; the profile stores the chosen language.
-- Table-level grants and the existing RLS policies on profiles already cover both columns.

ALTER TABLE public.profiles ALTER COLUMN theme_preference DROP DEFAULT;
ALTER TABLE public.profiles ALTER COLUMN theme_preference TYPE text USING theme_preference::text;
UPDATE public.profiles SET theme_preference = 'system' WHERE theme_preference IS NULL;
ALTER TABLE public.profiles
  ALTER COLUMN theme_preference SET DEFAULT 'system',
  ALTER COLUMN theme_preference SET NOT NULL,
  ADD CONSTRAINT profiles_theme_preference_check CHECK (theme_preference IN ('light', 'dark', 'system'));

ALTER TABLE public.profiles
  ADD COLUMN language text NOT NULL DEFAULT 'es' CONSTRAINT profiles_language_check CHECK (language IN ('es', 'en'));
