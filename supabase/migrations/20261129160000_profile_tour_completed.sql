-- Persists whether the user has completed or skipped the first-run visual tour across devices.
alter table public.profiles
  add column if not exists tour_completed boolean not null default false;
