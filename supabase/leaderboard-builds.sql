-- Sticktime FPV: the leaderboard says which aircraft a flight was flown on,
-- and a second board counts only flights on the stock five-inch.
--
-- For a database set up before the workshop existed. Run once in the Supabase
-- SQL editor (it is safe to run again). It changes two views and nothing else:
-- no table, no stored flight, no access rule. A new database gets the same from
-- schema.sql and does not need this file.
--
-- Until it is run the game works as before: the leaderboard shows no aircraft
-- and does not offer the stock-only board.

-- Each pilot's best completed flight of each operation. Only these columns are public.
-- (quad names the aircraft: a reference aircraft's key, or the code of a build from the workshop.)
create or replace view public.leaderboard as
  select distinct on (r.task, r.username)
    r.task,
    r.username,
    r.score,
    r.stars,
    r.task_time as time,
    r.assist,
    r.created_at,
    r.quad
  from public.runs r
  where r.kind = 'operation' and r.completed and r.score is not null
  order by r.task, r.username, r.score desc, r.task_time asc;

grant select on public.leaderboard to anon, authenticated;

-- The same, counting only flights on the stock five-inch: the one aircraft every pilot has,
-- so equipment and skill can be told apart.
create or replace view public.leaderboard_stock as
  select distinct on (r.task, r.username)
    r.task,
    r.username,
    r.score,
    r.stars,
    r.task_time as time,
    r.assist,
    r.created_at,
    r.quad
  from public.runs r
  where r.kind = 'operation' and r.completed and r.score is not null and r.quad = 'freestyle5'
  order by r.task, r.username, r.score desc, r.task_time asc;

grant select on public.leaderboard_stock to anon, authenticated;
