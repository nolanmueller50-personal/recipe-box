-- Family & friends: add someone by email; once both people have added each other,
-- each can browse the other's recipes (read-only, without private notes or journal).
--
-- We store the email that was typed, not the other person's account, so adding an
-- email never reveals whether that person has an account.

create table public.friend_adds (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  email text not null check (email = lower(email) and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' and char_length(email) <= 254),
  created_at timestamptz not null default now(),
  primary key (user_id, email)
);
create index friend_adds_email on public.friend_adds (email);

alter table public.friend_adds enable row level security;
create policy "own adds: read" on public.friend_adds for select to authenticated
  using (user_id = (select auth.uid()));
create policy "own adds: add" on public.friend_adds for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and (select count(*) from public.friend_adds f where f.user_id = (select auth.uid())) < 200
  );
create policy "own adds: remove" on public.friend_adds for delete to authenticated
  using (user_id = (select auth.uid()));
revoke all on public.friend_adds from anon;
grant select, insert, delete on public.friend_adds to authenticated;

-- Helpers that must not be callable through the API live in a private schema.
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create function private.are_friends(a uuid, b uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select a is not null and b is not null and a <> b
    and exists (select 1 from public.friend_adds x join auth.users ub on ub.id = b
                where x.user_id = a and x.email = lower(ub.email))
    and exists (select 1 from public.friend_adds y join auth.users ua on ua.id = a
                where y.user_id = b and y.email = lower(ua.email));
$$;

-- Everything on the Family & friends page.
create function public.friend_overview() returns jsonb
language sql stable security definer set search_path = '' as $$
  with me as (
    select u.id, lower(u.email) as email from auth.users u where u.id = auth.uid()
  ),
  mine as (
    select f.email, f.created_at from public.friend_adds f, me where f.user_id = me.id
  ),
  -- accounts whose email I added and who added me back
  friends as (
    select u.id, lower(u.email) as email, coalesce(p.name, '') as name
    from auth.users u join mine on mine.email = lower(u.email)
    left join public.profiles p on p.id = u.id, me
    where u.id <> me.id
      and exists (select 1 from public.friend_adds b where b.user_id = u.id and b.email = me.email)
  ),
  -- people who added me that I haven't added
  incoming as (
    select u.id, lower(u.email) as email, coalesce(p.name, '') as name, a.created_at
    from public.friend_adds a join me on a.email = me.email
    join auth.users u on u.id = a.user_id
    left join public.profiles p on p.id = u.id
    where u.id <> me.id and not exists (select 1 from mine where mine.email = lower(u.email))
  )
  select jsonb_build_object(
    'friends', coalesce((select jsonb_agg(jsonb_build_object(
        'id', f.id, 'email', f.email, 'name', f.name,
        'recipe_count', (select count(*) from public.recipes r where r.user_id = f.id))
        order by lower(f.name), f.email) from friends f), '[]'::jsonb),
    'incoming', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'email', i.email, 'name', i.name)
        order by i.created_at desc) from incoming i), '[]'::jsonb),
    'waiting', coalesce((select jsonb_agg(jsonb_build_object('email', m.email) order by m.created_at desc)
        from mine m where not exists (select 1 from friends f where f.email = m.email)), '[]'::jsonb)
  )
  where auth.uid() is not null;
$$;

-- A friend's recipe list (only when both have added each other).
create function public.friend_recipes(friend uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'name', coalesce((select nullif(p.name, '') from public.profiles p where p.id = friend), 'Your friend'),
    'recipes', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', r.id, 'title', r.title, 'image', r.image, 'rating', r.rating,
        'total_minutes', r.total_minutes, 'prep_minutes', r.prep_minutes, 'cook_minutes', r.cook_minutes,
        'description', r.description, 'ingredients', r.ingredients, 'created_at', r.created_at,
        'categories', coalesce((select jsonb_agg(c.name order by c.name) from public.recipe_categories rc
                                join public.categories c on c.id = rc.category_id where rc.recipe_id = r.id), '[]'::jsonb)
      ) order by r.created_at desc)
      from public.recipes r where r.user_id = friend), '[]'::jsonb)
  )
  where private.are_friends(auth.uid(), friend);
$$;

-- One of a friend's recipes.
create function public.friend_recipe(friend uuid, recipe bigint) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', r.id, 'title', r.title, 'description', r.description, 'image', r.image,
    'source_url', r.source_url, 'source_name', r.source_name, 'servings', r.servings,
    'prep_minutes', r.prep_minutes, 'cook_minutes', r.cook_minutes, 'total_minutes', r.total_minutes,
    'ingredients', r.ingredients, 'instructions', r.instructions, 'rating', r.rating, 'notes', '',
    'shared_by', coalesce((select nullif(p.name, '') from public.profiles p where p.id = friend), 'Your friend'),
    'categories', coalesce((select jsonb_agg(c.name order by c.name) from public.recipe_categories rc
                            join public.categories c on c.id = rc.category_id where rc.recipe_id = r.id), '[]'::jsonb)
  )
  from public.recipes r
  where r.id = recipe and r.user_id = friend and private.are_friends(auth.uid(), friend);
$$;

-- Friends can view the main picture of each other's recipes.
create function public.is_friend_photo(object_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.recipes r
    where r.image = object_name and private.are_friends(auth.uid(), r.user_id)
  );
$$;

revoke all on function public.friend_overview(), public.friend_recipes(uuid), public.friend_recipe(uuid, bigint), public.is_friend_photo(text) from public, anon;
grant execute on function public.friend_overview(), public.friend_recipes(uuid), public.friend_recipe(uuid, bigint), public.is_friend_photo(text) to authenticated;

create policy "read friends' recipe photos" on storage.objects for select to authenticated
  using (bucket_id = 'photos' and public.is_friend_photo(name));
