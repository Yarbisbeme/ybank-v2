-- Fixed keys for the system categories (doc 07 P7, i18n): the screens translate
-- categories.<key> from their catalogs (es/en), like ybank.* error codes and reason_code; a
-- category without a key (the ones each person creates) is shown by its name as is.
ALTER TABLE public.categories
  ADD COLUMN key text CHECK (key ~ '^[a-z0-9_]+$'),
  ADD CONSTRAINT categories_key_system_only CHECK (key IS NULL OR user_id IS NULL);
COMMENT ON COLUMN public.categories.key IS 'Translation key of a system category (user_id IS NULL); NULL for user categories.';
CREATE UNIQUE INDEX categories_system_key ON public.categories (key) WHERE user_id IS NULL;

-- The 58 system categories of seed.sql (exported from production on 2026-11-25). A system
-- row not listed keeps key NULL and is shown by its name. Not a balance table: no trigger involved.
UPDATE public.categories c SET key = v.key
FROM (VALUES
  ('96f4577b-32f5-42d8-ae31-7bb69e2604fd', 'food'),
  ('2c57316d-7d3b-4f55-a7ac-7bd0c069b9c9', 'shopping'),
  ('02f9f96e-0a07-44a2-80c3-4d22026ea94c', 'personal_care'),
  ('dbd79e10-d201-4acd-bf81-24db0f42a62a', 'education'),
  ('5d3affd9-813f-437b-afec-5b281c64c603', 'entertainment'),
  ('3ef94b5e-b8a3-432d-81c1-4eade405f4b9', 'financial'),
  ('d0b163a4-017d-4cb5-a9cc-b543eaae4630', 'income'),
  ('9df8681a-1c50-4268-96ed-467f4422656a', 'pets'),
  ('3d4fb171-6c30-40fa-a6b7-0eb295ebc0bf', 'health'),
  ('5e2dae4d-2307-42d2-96f7-3ee604327691', 'services_tech'),
  ('6523a5cf-6805-4e18-bd9a-ea4f406703ce', 'transport'),
  ('bcd11ecd-2e92-4421-9f22-acbb44096858', 'travel'),
  ('8c2f2d49-b9d0-4792-a066-ce774fb5c624', 'housing'),
  ('4efa7b95-0fa5-47aa-b49e-10943d41773b', 'barber_salon'),
  ('f7ec6ed4-b9db-429b-a84d-b20159fdaa9f', 'cosmetics_hygiene'),
  ('463accea-8b85-4855-afd8-888bec9ab25c', 'spa_massage'),
  ('1c75d84c-75eb-40db-bead-3afa429e9cdc', 'home_decor'),
  ('b742cca4-6c83-4643-98d2-cb31dff71825', 'gifts'),
  ('11f8d892-7841-4fab-a7a3-fdc45878b4ef', 'clothing_shoes'),
  ('93b79683-db70-44f9-a806-54aa023010b6', 'medical_visits'),
  ('288a1af1-4ee6-4513-906c-425af97acaa8', 'dentist'),
  ('42fe2a26-d37e-4823-8e73-383f22bd19f2', 'pharmacy'),
  ('9133bbfe-8d57-4c6d-9ccc-37730f7888b3', 'gym_sports'),
  ('146b1910-4624-4529-bcc0-d3520524e629', 'health_insurance'),
  ('668ac616-4abf-4472-a7e9-98fe20d90133', 'bank_fees'),
  ('79986a0a-f285-4e76-ac6e-a5833d836a87', 'taxes'),
  ('fc9dcb0b-137b-4509-a3b5-252c9d4e67fc', 'interest_withholding'),
  ('c77d6017-dd70-402d-b8e2-c6480c5df032', 'insurance'),
  ('2ed15109-2dbe-4fb4-bf60-b477651ed764', 'cinema'),
  ('f6ecdc86-e712-4907-b7a5-977c14da1e13', 'going_out'),
  ('15b0baeb-2283-4836-a154-edd93c5ff1e4', 'subscriptions'),
  ('244cbf2f-6ae1-45fc-88de-db617aea0d1f', 'electronics'),
  ('6054e0ae-c771-4769-8def-13dfa2c7dc77', 'phone_plan'),
  ('88a64a41-4536-42a5-a2f6-c8d346c3ce87', 'software_apps'),
  ('a537b6c1-b67c-4582-92ea-7a45f1a17e89', 'fuel'),
  ('6736e4b2-d3d2-43a4-a244-43c864452e76', 'mechanic'),
  ('addba1d1-03b0-4780-84d4-90f8f7801dc8', 'transit'),
  ('65ed01a5-6521-43a8-aaf9-7c97dc12495a', 'ride_hailing'),
  ('41e855de-4b03-45c3-b029-c19753e58bc7', 'rent_mortgage'),
  ('0c57eb1c-f1e4-4a27-a43d-d4cd134d3ef6', 'electricity'),
  ('5108ebb8-9998-4883-8960-ea6bcd03d603', 'internet_cable'),
  ('88290b16-95ae-4ad5-b84e-7c8ddb112000', 'maintenance'),
  ('ec93c4ba-79c6-4206-94b4-72cbf7cb1e37', 'fast_food'),
  ('9bccee2a-47d0-4300-a639-8b1c7b6b8ea2', 'delivery'),
  ('9d8fb2ce-edd0-4ac9-8f9d-6dd28a76ca0c', 'restaurants'),
  ('afad66d6-07b3-4879-b3ed-6d72f97a1623', 'groceries'),
  ('6eaf86d8-5fe4-4679-baba-572bf4a6154f', 'pet_food'),
  ('a8eb8330-91e1-4526-99cf-73253ce47edd', 'pet_toys'),
  ('55733c60-2d5d-4995-a2a0-dd76c15c29d3', 'vet'),
  ('acab82d1-dc18-4454-9ba3-cefe9ad3d7f0', 'lodging'),
  ('5ea72488-493f-47d0-9d6a-9ccf897306d0', 'travel_transport'),
  ('d9b24d44-b37a-4cb9-8967-ed983ef7bfe3', 'flights'),
  ('0a87d8da-4350-4200-b9e7-a83ed8a99420', 'salary'),
  ('30e18c04-9c77-42db-bcce-0d31fb33feb3', 'refunds'),
  ('1aebc1c6-a6d7-449a-9c64-4595163ef40b', 'gifts_received'),
  ('8d36bfc1-b040-4ad8-9d82-7a6d51fd18ab', 'school'),
  ('385a7d29-b063-40a1-a0d5-00e9df64c257', 'courses'),
  ('10ab542e-d73e-434b-a8ed-562c9c039f32', 'books_supplies')
) AS v (id, key)
WHERE c.id = v.id::uuid AND c.user_id IS NULL;

-- The month breakdown on Inicio translates its categories too: the key next to the name.
-- Its result changes, so it is dropped and created again with the same grants.
DROP FUNCTION public.spending_by_day(date, date);
CREATE FUNCTION public.spending_by_day(p_from date, p_to date)
RETURNS TABLE (day date, currency text, category_id uuid, category_name text, category_key text, source text, total numeric)
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT
    t.date,
    a.currency::text,
    t.category_id,
    c.name,
    c.key,
    CASE WHEN t.type = 'expense' THEN 'expense' ELSE 'external_transfer' END,
    sum(t.amount)
  FROM public.transactions t
  JOIN public.accounts a ON a.id = t.account_id
  LEFT JOIN public.categories c ON c.id = t.category_id
  WHERE t.date BETWEEN p_from AND p_to
    AND NOT t.is_balance_adjustment
    AND (t.type = 'expense' OR (t.type = 'transfer' AND t.transfer_to_account_id IS NULL))
  GROUP BY 1, 2, 3, 4, 5, 6
$$;
REVOKE ALL ON FUNCTION public.spending_by_day(date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.spending_by_day(date, date) TO authenticated, service_role;
