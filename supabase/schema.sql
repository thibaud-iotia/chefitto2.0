-- Chefitto — schéma Supabase. À exécuter une fois dans Supabase › SQL editor.
-- Chaque ligne appartient à un utilisateur ; RLS garantit qu'il ne voit que ses données.

create extension if not exists "pgcrypto";

-- Profils ---------------------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  name text not null default '',
  email text not null default '',
  seeded boolean not null default false,
  household smallint not null default 2 check (household between 1 and 50),
  created_at timestamptz not null default now()
);

-- Migration (bases créées avant le nombre de personnes) : taille du foyer, valeur de départ des recettes.
alter table public.profiles
  add column if not exists household smallint not null default 2 check (household between 1 and 50);

-- Crée le profil automatiquement à l'inscription.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email, name)
  values (new.id, new.email, coalesce(new.raw_user_meta_data ->> 'name', split_part(new.email, '@', 1)))
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Recettes --------------------------------------------------------------
create table if not exists public.recipes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 120),
  category text not null check (category in ('Entrées', 'Plats', 'Desserts', 'Boissons')),
  price text not null default '—',
  time_min int not null default 10 check (time_min between 1 and 1440),
  level text not null default 'Facile' check (level in ('Facile', 'Moyen', 'Difficile')),
  description text not null default '',
  ingredients text[] not null default '{}',
  steps text[] not null default '{}',
  servings smallint not null default 4 check (servings between 1 and 50),
  image_url text check (image_url is null or (image_url ~ '^https://' and char_length(image_url) <= 2048)),
  created_at timestamptz not null default now()
);
create index if not exists recipes_user_idx on public.recipes (user_id, created_at desc);

-- Migration (bases créées avant les photos) : photo du plat, importée ou trouvée automatiquement.
alter table public.recipes
  add column if not exists image_url text
  check (image_url is null or (image_url ~ '^https://' and char_length(image_url) <= 2048));

-- Migration (bases créées avant le nombre de personnes) : personnes pour lesquelles les quantités sont écrites.
alter table public.recipes
  add column if not exists servings smallint not null default 4 check (servings between 1 and 50);

-- Favoris ---------------------------------------------------------------
create table if not exists public.favorites (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  recipe_id uuid not null references public.recipes (id) on delete cascade,
  primary key (user_id, recipe_id)
);

-- Frigo -----------------------------------------------------------------
create table if not exists public.fridge_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  category text not null check (category in ('Légume', 'Fruit', 'Viande', 'Poisson', 'Autre')),
  created_at timestamptz not null default now()
);
create index if not exists fridge_user_idx on public.fridge_items (user_id, created_at desc);

-- Planning daté (midi / soir), sur plusieurs semaines --------------------
create table if not exists public.planned_meals (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  meal_date date not null,
  meal smallint not null check (meal between 0 and 1),
  recipe_id uuid not null references public.recipes (id) on delete cascade,
  primary key (user_id, meal_date, meal)
);
-- Suppression d'une recette : la cascade retrouve ses repas sans parcourir tout le planning.
create index if not exists planned_meals_recipe_idx on public.planned_meals (recipe_id);

-- Ancien planning « semaine type » (jour 0 = lundi, sans date). Gardé pour les anciennes versions de l'app
-- encore en cache ; son contenu est déplacé dans planned_meals par la migration en fin de fichier.
create table if not exists public.plan_entries (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  day smallint not null check (day between 0 and 6),
  meal smallint not null check (meal between 0 and 1),
  recipe_id uuid not null references public.recipes (id) on delete cascade,
  primary key (user_id, day, meal)
);

-- RLS -------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.recipes enable row level security;
alter table public.favorites enable row level security;
alter table public.fridge_items enable row level security;
alter table public.plan_entries enable row level security;
alter table public.planned_meals enable row level security;

drop policy if exists "own profile" on public.profiles;
create policy "own profile" on public.profiles
  for all using (auth.uid() = id) with check (auth.uid() = id);

drop policy if exists "own recipes" on public.recipes;
create policy "own recipes" on public.recipes
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "own favorites" on public.favorites;
create policy "own favorites" on public.favorites
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "own fridge" on public.fridge_items;
create policy "own fridge" on public.fridge_items
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "own plan" on public.plan_entries;
create policy "own plan" on public.plan_entries
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "own planned meals" on public.planned_meals;
create policy "own planned meals" on public.planned_meals
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Migration (bases créées avant le planning daté) : la semaine type devient la semaine en cours
-- (heure de Paris), puis l'ancienne table est vidée. Ré-exécuter le fichier ne déplace donc rien deux fois.
with moved as (
  delete from public.plan_entries returning user_id, day, meal, recipe_id
)
insert into public.planned_meals (user_id, meal_date, meal, recipe_id)
select user_id, date_trunc('week', now() at time zone 'Europe/Paris')::date + day, meal, recipe_id
from moved
on conflict (user_id, meal_date, meal) do nothing;

-- Vidéos du mode cuisine ------------------------------------------------
-- Cache partagé des vidéos YouTube trouvées par étape (clé = SHA-256 de la recette + étape normalisées).
-- Écrit et lu uniquement par l'Edge Function `step-videos` avec la clé service_role : RLS activée
-- sans aucune politique, donc invisible pour les clés anon / authenticated. `video` null = « aucune vidéo ».
create table if not exists public.step_videos_cache (
  key text primary key check (key ~ '^[0-9a-f]{64}$'),
  video jsonb,
  created_at timestamptz not null default now()
);
alter table public.step_videos_cache enable row level security;
revoke all on public.step_videos_cache from anon, authenticated;

-- Rappels de repas (notifications) ----------------------------------------
-- Réglages : une heure par repas (locale au fuseau de l'utilisateur), chacune activable.
create table if not exists public.reminder_settings (
  user_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  lunch_on boolean not null default false,
  lunch_at time not null default '11:00',
  dinner_on boolean not null default false,
  dinner_at time not null default '18:00',
  time_zone text not null default 'Europe/Paris' check (char_length(time_zone) between 1 and 64),
  updated_at timestamptz not null default now()
);

-- Un fuseau inconnu ferait échouer `at time zone` dans `due_reminders`, donc les rappels de tout le monde :
-- il est refusé à l'écriture.
create or replace function public.check_reminder_time_zone()
returns trigger language plpgsql set search_path = public as $$
begin
  perform now() at time zone new.time_zone;
  new.updated_at := now();
  return new;
end;
$$;
drop trigger if exists reminder_settings_time_zone on public.reminder_settings;
create trigger reminder_settings_time_zone before insert or update on public.reminder_settings
  for each row execute function public.check_reminder_time_zone();

-- Appareils abonnés (Web Push). Le serveur envoie des requêtes à `endpoint` : services de push connus seulement
-- (Apple, Google, Mozilla, Microsoft), jamais une adresse choisie par un client (SSRF).
create table if not exists public.push_subscriptions (
  endpoint text primary key check (
    char_length(endpoint) <= 1024
    and endpoint ~ '^https://(web\.push\.apple\.com|fcm\.googleapis\.com|([a-z0-9-]+\.)+push\.services\.mozilla\.com|([a-z0-9-]+\.)+notify\.windows\.com)/'
  ),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  p256dh text not null check (p256dh ~ '^[A-Za-z0-9_-]{87}$'),
  auth text not null check (auth ~ '^[A-Za-z0-9_-]{22}$'),
  updated_at timestamptz not null default now()
);
create index if not exists push_subscriptions_user_idx on public.push_subscriptions (user_id, updated_at desc);

-- Rappels déjà envoyés. L'heure fait partie de la clé : changer l'heure du rappel dans la journée en redonne un.
create table if not exists public.reminder_log (
  user_id uuid not null references auth.users (id) on delete cascade,
  meal_date date not null,
  meal smallint not null check (meal between 0 and 1),
  at time not null,
  sent_at timestamptz not null default now(),
  primary key (user_id, meal_date, meal, at)
);

-- Widget (Scriptable) : jeton secret en lecture seule, un par utilisateur. Seule son empreinte SHA-256 est gardée.
create table if not exists public.widget_tokens (
  user_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now()
);

alter table public.reminder_settings enable row level security;
alter table public.push_subscriptions enable row level security;
alter table public.reminder_log enable row level security; -- aucune politique : réservée au serveur
alter table public.widget_tokens enable row level security;
revoke all on public.reminder_log from anon, authenticated;
-- Abonnements : écrits par `save_push_subscription` seulement (limite par compte) ; lecture / suppression des siens.
revoke insert, update on public.push_subscriptions from anon, authenticated;

drop policy if exists "own reminder settings" on public.reminder_settings;
create policy "own reminder settings" on public.reminder_settings
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "own push subscriptions" on public.push_subscriptions;
create policy "own push subscriptions" on public.push_subscriptions
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "own widget token" on public.widget_tokens;
create policy "own widget token" on public.widget_tokens
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Abonne l'appareil au compte connecté. Un appareil n'appartient qu'à un compte : s'il était abonné à un autre
-- (téléphone partagé), il change de propriétaire. `security definer` car RLS cache la ligne de l'autre compte ;
-- l'adresse `endpoint` est un secret que seul l'appareil connaît. 10 appareils au plus, les plus récents.
create or replace function public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then
    raise exception 'Connexion requise' using errcode = '42501';
  end if;
  insert into push_subscriptions as s (endpoint, user_id, p256dh, auth, updated_at)
  values (p_endpoint, v_user, p_p256dh, p_auth, clock_timestamp())
  on conflict (endpoint) do update
    set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, updated_at = excluded.updated_at;
  delete from push_subscriptions d
  where d.user_id = v_user
    and d.endpoint not in (
      select k.endpoint from push_subscriptions k where k.user_id = v_user order by k.updated_at desc, k.endpoint limit 10
    );
end;
$$;

-- Rappels à envoyer à l'instant `p_now` : repas planifié ce jour (date locale de l'utilisateur), heure atteinte depuis
-- moins de 15 min (rattrapage si une exécution a échoué ; au-delà, trop tard), pas encore envoyé, au moins un appareil.
create or replace function public.due_reminders(p_now timestamptz default now())
returns table (user_id uuid, meal_date date, meal smallint, at time, recipe_id uuid, recipe_name text, time_min int)
language sql stable security definer set search_path = public as $$
  select s.user_id, p.meal_date, p.meal, s.at, r.id, r.name, r.time_min
  from (
    select rs.user_id, p_now at time zone rs.time_zone as local_now, v.meal::smallint as meal, v.at
    from reminder_settings rs
    cross join lateral (values (0, rs.lunch_on, rs.lunch_at), (1, rs.dinner_on, rs.dinner_at)) as v (meal, enabled, at)
    where v.enabled
  ) s
  join planned_meals p on p.user_id = s.user_id and p.meal_date = s.local_now::date and p.meal = s.meal
  -- Uniquement ses propres recettes : `planned_meals` n'empêche pas d'y citer l'id d'une recette d'autrui.
  join recipes r on r.id = p.recipe_id and r.user_id = s.user_id
  where s.local_now >= s.local_now::date + s.at
    and s.local_now < s.local_now::date + s.at + interval '15 minutes'
    and exists (select 1 from push_subscriptions ps where ps.user_id = s.user_id)
    and not exists (
      select 1 from reminder_log l
      where l.user_id = s.user_id and l.meal_date = p.meal_date and l.meal = s.meal and l.at = s.at
    );
$$;

-- Réserve les rappels à envoyer (insertion atomique : deux appels simultanés n'envoient jamais deux fois le même)
-- et renvoie leur contenu avec les appareils destinataires.
create or replace function public.claim_due_reminders(p_now timestamptz default now())
returns table (user_id uuid, meal_date date, meal smallint, at time, recipe_id uuid, recipe_name text, time_min int, subscriptions jsonb)
language sql volatile security definer set search_path = public as $$
  with due as materialized (
    select * from due_reminders(p_now)
  ), claimed as (
    insert into reminder_log (user_id, meal_date, meal, at)
    select d.user_id, d.meal_date, d.meal, d.at from due d
    on conflict do nothing
    returning reminder_log.user_id, reminder_log.meal_date, reminder_log.meal, reminder_log.at
  )
  select d.user_id, d.meal_date, d.meal, d.at, d.recipe_id, d.recipe_name, d.time_min,
    (select jsonb_agg(jsonb_build_object('endpoint', ps.endpoint, 'p256dh', ps.p256dh, 'auth', ps.auth))
     from push_subscriptions ps where ps.user_id = d.user_id)
  from due d
  join claimed c on c.user_id = d.user_id and c.meal_date = d.meal_date and c.meal = d.meal and c.at = d.at;
$$;

revoke execute on function public.save_push_subscription(text, text, text) from public, anon;
grant execute on function public.save_push_subscription(text, text, text) to authenticated;
revoke execute on function public.due_reminders(timestamptz) from public, anon, authenticated;
revoke execute on function public.claim_due_reminders(timestamptz) from public, anon, authenticated;
grant execute on function public.due_reminders(timestamptz) to service_role;
grant execute on function public.claim_due_reminders(timestamptz) to service_role;
