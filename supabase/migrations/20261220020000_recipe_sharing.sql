-- Sharing a recipe with a private link.
-- The owner creates a link (a long random token). Anyone with the link can view
-- that one recipe (signed in or not) and save a copy to their own recipe box.
-- Nothing else about the owner's account is visible.

create table public.recipe_shares (
  token uuid primary key default gen_random_uuid(),
  recipe_id bigint not null unique references public.recipes (id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  include_notes boolean not null default false,
  created_at timestamptz not null default now()
);
create index recipe_shares_user on public.recipe_shares (user_id);

alter table public.recipe_shares enable row level security;

create policy "own shares: read" on public.recipe_shares for select to authenticated
  using (user_id = (select auth.uid()));
create policy "own shares: add" on public.recipe_shares for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and exists (select 1 from public.recipes r where r.id = recipe_id and r.user_id = (select auth.uid()))
  );
create policy "own shares: change" on public.recipe_shares for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
create policy "own shares: remove" on public.recipe_shares for delete to authenticated
  using (user_id = (select auth.uid()));

revoke all on public.recipe_shares from anon;
grant select, insert, update, delete on public.recipe_shares to authenticated;

-- Read one shared recipe by its link token. Returns null for unknown or stopped links.
create function public.get_shared_recipe(share_token uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'title', r.title,
    'description', r.description,
    'image', r.image,
    'source_url', r.source_url,
    'source_name', r.source_name,
    'servings', r.servings,
    'prep_minutes', r.prep_minutes,
    'cook_minutes', r.cook_minutes,
    'total_minutes', r.total_minutes,
    'ingredients', r.ingredients,
    'instructions', r.instructions,
    'rating', r.rating,
    'notes', case when s.include_notes then r.notes else '' end,
    'shared_by', coalesce(nullif(p.name, ''), 'Someone'),
    'is_mine', s.user_id = auth.uid(),
    'recipe_id', case when s.user_id = auth.uid() then r.id end
  )
  from public.recipe_shares s
  join public.recipes r on r.id = s.recipe_id
  left join public.profiles p on p.id = s.user_id
  where s.token = share_token;
$$;
revoke all on function public.get_shared_recipe(uuid) from public;
grant execute on function public.get_shared_recipe(uuid) to anon, authenticated;

-- The main picture of a shared recipe can be viewed by people who have the link
-- (photo names are random, so they can only be found through the shared recipe).
create function public.is_shared_photo(object_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.recipe_shares s
    join public.recipes r on r.id = s.recipe_id
    where r.image = object_name
  );
$$;
revoke all on function public.is_shared_photo(text) from public;
grant execute on function public.is_shared_photo(text) to anon, authenticated;

create policy "read shared recipe photos" on storage.objects for select to anon, authenticated
  using (bucket_id = 'photos' and public.is_shared_photo(name));
