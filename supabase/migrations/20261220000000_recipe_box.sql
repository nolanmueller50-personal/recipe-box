-- Recipe Box schema. Every row belongs to one user, and row level security
-- makes sure people can only ever see or change their own data.

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  name text not null default '' check (char_length(name) <= 80),
  created_at timestamptz not null default now()
);

create table public.categories (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 50),
  created_at timestamptz not null default now()
);
create unique index categories_user_name on public.categories (user_id, lower(name));

create table public.recipes (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 200),
  description text not null default '',
  image text,
  scans jsonb not null default '[]',
  source_url text,
  source_name text,
  source_type text not null default 'manual',
  servings text not null default '',
  prep_minutes int check (prep_minutes > 0),
  cook_minutes int check (cook_minutes > 0),
  total_minutes int check (total_minutes > 0),
  ingredients jsonb not null default '[]',
  instructions jsonb not null default '[]',
  notes text not null default '',
  rating smallint not null default 0 check (rating between 0 and 5),
  favorite boolean not null default false,
  original jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index recipes_user on public.recipes (user_id);

create table public.recipe_categories (
  recipe_id bigint not null references public.recipes (id) on delete cascade,
  category_id bigint not null references public.categories (id) on delete cascade,
  primary key (recipe_id, category_id)
);
create index recipe_categories_category on public.recipe_categories (category_id);

create table public.cook_logs (
  id bigint generated always as identity primary key,
  recipe_id bigint not null references public.recipes (id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  cooked_on date not null default current_date,
  rating smallint not null default 0 check (rating between 0 and 5),
  note text not null default '',
  created_at timestamptz not null default now()
);
create index cook_logs_recipe on public.cook_logs (recipe_id);

create table public.shopping_items (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  text text not null check (char_length(text) between 1 and 500),
  recipe_id bigint references public.recipes (id) on delete set null,
  checked boolean not null default false,
  created_at timestamptz not null default now()
);
create index shopping_items_user on public.shopping_items (user_id);

-- ---------- row level security ----------
alter table public.profiles enable row level security;
alter table public.categories enable row level security;
alter table public.recipes enable row level security;
alter table public.recipe_categories enable row level security;
alter table public.cook_logs enable row level security;
alter table public.shopping_items enable row level security;

create policy "own profile" on public.profiles for all to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

create policy "own categories" on public.categories for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

create policy "own recipes" on public.recipes for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

create policy "own recipe categories" on public.recipe_categories for all to authenticated
  using (exists (select 1 from public.recipes r where r.id = recipe_id and r.user_id = (select auth.uid())))
  with check (
    exists (select 1 from public.recipes r where r.id = recipe_id and r.user_id = (select auth.uid()))
    and exists (select 1 from public.categories c where c.id = category_id and c.user_id = (select auth.uid()))
  );

create policy "own cook logs" on public.cook_logs for all to authenticated
  using (user_id = (select auth.uid()))
  with check (
    user_id = (select auth.uid())
    and exists (select 1 from public.recipes r where r.id = recipe_id and r.user_id = (select auth.uid()))
  );

create policy "own shopping items" on public.shopping_items for all to authenticated
  using (user_id = (select auth.uid()))
  with check (
    user_id = (select auth.uid())
    and (recipe_id is null or exists (select 1 from public.recipes r where r.id = recipe_id and r.user_id = (select auth.uid())))
  );

revoke all on public.profiles, public.categories, public.recipes, public.recipe_categories, public.cook_logs, public.shopping_items from anon;
grant select, insert, update, delete on public.profiles, public.categories, public.recipes, public.recipe_categories, public.cook_logs, public.shopping_items to authenticated;

-- ---------- new accounts get a profile and starter categories ----------
create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, name)
  values (new.id, left(coalesce(new.raw_user_meta_data ->> 'name', ''), 80));
  insert into public.categories (user_id, name)
  select new.id, n from unnest(array[
    'Breakfast', 'Appetizers', 'Soups & Stews', 'Salads', 'Main Dishes',
    'Sides', 'Breads', 'Desserts', 'Drinks', 'Grilling'
  ]) as n;
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Accounts created before this setup ran get their profile and starter categories too.
insert into public.profiles (id, name)
select u.id, left(coalesce(u.raw_user_meta_data ->> 'name', ''), 80) from auth.users u
on conflict (id) do nothing;
insert into public.categories (user_id, name)
select u.id, n from auth.users u, unnest(array[
  'Breakfast', 'Appetizers', 'Soups & Stews', 'Salads', 'Main Dishes',
  'Sides', 'Breads', 'Desserts', 'Drinks', 'Grilling'
]) as n
where not exists (select 1 from public.categories c where c.user_id = u.id);

-- ---------- private photo storage: each user has a folder named after their id ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('photos', 'photos', false, 15728640, array['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif'])
on conflict (id) do nothing;

create policy "read own photos" on storage.objects for select to authenticated
  using (bucket_id = 'photos' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "add own photos" on storage.objects for insert to authenticated
  with check (bucket_id = 'photos' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "change own photos" on storage.objects for update to authenticated
  using (bucket_id = 'photos' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "delete own photos" on storage.objects for delete to authenticated
  using (bucket_id = 'photos' and (storage.foldername(name))[1] = (select auth.uid())::text);
