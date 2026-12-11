-- Sticktime FPV: lets the game ask "is there a pilot by this name?" without
-- creating one and without being able to list pilots.
--
-- For a database set up before the game asked for a pilot name at the start.
-- Run once in the Supabase SQL editor (it is safe to run again). It adds one
-- function and nothing else: no table, no stored flight, no access rule
-- changes. A new database gets the same from schema.sql.
--
-- Until it is run the game still works: a returning pilot who mistypes their
-- name is told that a new pilot was created under the name they typed,
-- instead of being told there is no such pilot.

create or replace function public.pilot_exists(name text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.pilots p where p.username = lower(name));
$$;

revoke all on function public.pilot_exists(text) from public;
grant execute on function public.pilot_exists(text) to anon, authenticated;
