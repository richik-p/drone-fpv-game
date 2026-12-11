-- Sticktime FPV: pilots, recorded flights and the public leaderboard.
--
-- Run once in the Supabase SQL editor (it is safe to run again).
--
-- What the game's public key may do after this:
--   add a pilot name, add a flight and its recording file, read the leaderboard.
-- What it may not do: read, list, change or delete flights or recordings.
-- The recordings are read with the project's own (secret) access: the
-- dashboard, or an export script.

-- ---------------------------------------------------------------- pilots

create table if not exists public.pilots (
  -- The username is the account: lower case, 3 to 20 of a-z 0-9 _ -
  username   text primary key check (username ~ '^[a-z0-9_-]{3,20}$'),
  created_at timestamptz not null default now()
);

-- Is there a pilot by this name? The game asks before letting a returning pilot in.
-- It answers yes or no for one name; it cannot be used to list pilots.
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

-- ---------------------------------------------------------------- flights

create table if not exists public.runs (
  id         uuid primary key,                    -- made by the game, also in the file
  username   text not null references public.pilots (username),
  created_at timestamptz not null default now(),  -- when it reached the database
  started_at timestamptz not null,                -- when the flight began, by the player's clock
  game       text not null check (length(game) <= 40),        -- game version and build
  format     integer not null,                                -- recording format version
  kind       text not null check (kind in ('lesson', 'operation', 'free')),
  task       text check (length(task) <= 60),                 -- lesson or operation id
  assist     text check (length(assist) <= 20),
  quad       text not null check (length(quad) <= 40),
  input      text not null check (input in ('keyboard', 'gamepad', 'radio')),
  view       text check (length(view) <= 12),
  browser    text check (length(browser) <= 24),
  ticks      integer not null check (ticks between 0 and 3600000),   -- milliseconds of flight recorded
  fps        real not null,
  inexact    boolean not null default false,      -- true: do not expect it to re-fly exactly
  ended      text not null check (ended in ('completed', 'failed', 'abandoned', 'free')),
  completed  boolean not null default false,
  score      integer,
  stars      integer,
  medal      text check (length(medal) <= 12),
  task_time  real,                                -- the task's own clock at the end (s)
  reason     text check (length(reason) <= 160),  -- why it ended early
  crashes    integer not null default 0,
  bytes      integer not null check (bytes between 1 and 8388608),
  file       text not null unique check (length(file) <= 120)  -- path of the recording in the "runs" bucket
);

create index if not exists runs_by_pilot on public.runs (username, created_at);
create index if not exists runs_by_task on public.runs (task, created_at);

-- ---------------------------------------------------------------- who may do what

alter table public.pilots enable row level security;
alter table public.runs enable row level security;

drop policy if exists "the game may add a pilot" on public.pilots;
create policy "the game may add a pilot" on public.pilots
  for insert to anon, authenticated with check (true);

drop policy if exists "the game may add a flight" on public.runs;
create policy "the game may add a flight" on public.runs
  for insert to anon, authenticated with check (true);

-- No select, update or delete policy: with row level security on, that means none of them.

-- ---------------------------------------------------------------- leaderboard (public)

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

-- ---------------------------------------------------------------- recordings (private files)

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('runs', 'runs', false, 8388608, array['application/gzip', 'application/octet-stream'])
on conflict (id) do nothing;

drop policy if exists "the game may add a recording" on storage.objects;
create policy "the game may add a recording" on storage.objects
  for insert to anon, authenticated with check (bucket_id = 'runs');
