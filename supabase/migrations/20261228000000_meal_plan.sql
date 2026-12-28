-- The meal planner: what someone wants to cook on which day. An entry is one of
-- their recipes, or a few words such as "Leftovers".
create table public.meal_plan (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  planned_on date not null,
  recipe_id bigint references public.recipes (id) on delete cascade,
  note text not null default '' check (char_length(note) <= 200),
  factor numeric not null default 1 check (factor > 0 and factor <= 100),
  created_at timestamptz not null default now(),
  check (recipe_id is not null or note <> '')
);
create index meal_plan_user_day on public.meal_plan (user_id, planned_on);
create index meal_plan_recipe on public.meal_plan (recipe_id);

alter table public.meal_plan enable row level security;

create policy "own meal plan" on public.meal_plan for all to authenticated
  using (user_id = (select auth.uid()))
  with check (
    user_id = (select auth.uid())
    and (recipe_id is null or exists (select 1 from public.recipes r where r.id = recipe_id and r.user_id = (select auth.uid())))
  );

revoke all on public.meal_plan from anon;
grant select, insert, update, delete on public.meal_plan to authenticated;
