-- The 200-adds limit was checked inside the insert policy by reading the same table,
-- which makes Postgres re-apply the policy to itself (infinite recursion).
-- Check it in a trigger instead.
drop policy "own adds: add" on public.friend_adds;
create policy "own adds: add" on public.friend_adds for insert to authenticated
  with check (user_id = (select auth.uid()));

create function private.limit_friend_adds() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if (select count(*) from public.friend_adds f where f.user_id = new.user_id) >= 200 then
    raise exception 'You can add up to 200 people.' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

create trigger friend_adds_limit
  before insert on public.friend_adds
  for each row execute function private.limit_friend_adds();
