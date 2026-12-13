-- Remember When: database setup (v2). Paste this whole file into Supabase > SQL Editor and press Run.
-- If you already ran an older version, run reset.sql first.

-- ---------- tables ----------
create table public.rooms (
  id                uuid primary key default gen_random_uuid(),
  code              text not null unique,
  created_by        uuid not null default auth.uid(),
  created_at        timestamptz not null default now(),
  status            text not null default 'lobby' check (status in ('lobby','playing')),
  start_view        text not null default 'ne' check (start_view in ('ne','us','world')),
  rounds            int  not null default 10 check (rounds between 1 and 100),
  round_secs        int  not null default 60 check (round_secs between 30 and 180 and round_secs % 15 = 0),
  game_no           int  not null default 0,
  round             int  not null default 0,
  deck              uuid[] not null default '{}',
  players           uuid[] not null default '{}',
  used              uuid[] not null default '{}',
  round_started_at  timestamptz
);

create table public.members (
  room_id     uuid not null references public.rooms(id) on delete cascade,
  user_id     uuid not null default auth.uid(),
  name        text not null check (char_length(name) between 1 and 30),
  status      text not null default 'pending' check (status in ('pending','approved','declined')),
  joined_at   timestamptz not null default now(),
  approved_at timestamptz,
  primary key (room_id, user_id)
);

create table public.photos (
  id          uuid primary key default gen_random_uuid(),
  room_id     uuid not null references public.rooms(id) on delete cascade,
  owner       uuid not null default auth.uid(),
  path        text not null,
  taken_on    date,
  lat         double precision check (lat between -90 and 90),
  lng         double precision check (lng between -180 and 180),
  enabled     boolean not null default true,
  sig         text,
  created_at  timestamptz not null default now()
);
create index photos_room_idx on public.photos(room_id);

-- a guess with null date and null place means the player ran out of time
create table public.guesses (
  room_id     uuid not null references public.rooms(id) on delete cascade,
  game_no     int  not null,
  round       int  not null,
  user_id     uuid not null,
  guess_date  date,
  lat         double precision check (lat between -90 and 90),
  lng         double precision check (lng between -180 and 180),
  created_at  timestamptz not null default now(),
  primary key (room_id, game_no, round, user_id)
);

-- ---------- helpers ----------
create or replace function public.is_member(rid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.members
                 where room_id = rid and user_id = auth.uid() and status = 'approved');
$$;

create or replace function public.has_guessed(rid uuid, gno int, rnd int)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.guesses
                 where room_id = rid and game_no = gno and round = rnd and user_id = auth.uid());
$$;

create or replace function public.is_host(rid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.rooms where id = rid and created_by = auth.uid());
$$;

-- ---------- game actions (the only way to change rooms, members and guesses) ----------
create or replace function public.server_now()
returns bigint language sql stable security definer set search_path = public as $$
  select (extract(epoch from clock_timestamp()) * 1000)::bigint;
$$;

create or replace function public.create_room(p_name text)
returns json language plpgsql security definer set search_path = public as $$
declare rid uuid; c text; nm text := left(trim(coalesce(p_name,'')), 30);
begin
  if auth.uid() is null then raise exception 'not_signed_in'; end if;
  if nm = '' then raise exception 'name_required'; end if;
  c := substr(replace(gen_random_uuid()::text, '-', ''), 1, 12);
  insert into public.rooms (code, created_by) values (c, auth.uid()) returning id into rid;
  insert into public.members (room_id, user_id, name, status, approved_at)
    values (rid, auth.uid(), nm, 'approved', now());
  return json_build_object('id', rid, 'code', c);
end $$;

-- asking to join creates a pending request that the host has to approve
create or replace function public.join_room(p_code text, p_name text)
returns json language plpgsql security definer set search_path = public as $$
declare r public.rooms; m public.members; n int; nm text := left(trim(coalesce(p_name,'')), 30);
begin
  if auth.uid() is null then raise exception 'not_signed_in'; end if;
  if nm = '' then raise exception 'name_required'; end if;
  select * into r from public.rooms where code = lower(trim(p_code));
  if not found then raise exception 'room_not_found'; end if;
  select * into m from public.members where room_id = r.id and user_id = auth.uid();
  if found then
    update public.members set name = nm where room_id = r.id and user_id = auth.uid();
    return json_build_object('status', m.status);
  end if;
  select count(*) into n from public.members where room_id = r.id and status = 'approved';
  if n >= 6 then raise exception 'room_full'; end if;
  select count(*) into n from public.members where room_id = r.id and status = 'pending';
  if n >= 12 then raise exception 'room_full'; end if;
  insert into public.members (room_id, user_id, name, status) values (r.id, auth.uid(), nm, 'pending');
  return json_build_object('status', 'pending');
end $$;

create or replace function public.my_membership(p_code text)
returns json language plpgsql stable security definer set search_path = public as $$
declare r public.rooms; m public.members;
begin
  select * into r from public.rooms where code = lower(trim(p_code));
  if not found then return json_build_object('status', 'none'); end if;
  select * into m from public.members where room_id = r.id and user_id = auth.uid();
  if not found then return json_build_object('status', 'none'); end if;
  return json_build_object('status', m.status, 'id', case when m.status = 'approved' then r.id end);
end $$;

create or replace function public.decide_member(p_room uuid, p_user uuid, p_accept boolean)
returns void language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not public.is_host(p_room) then raise exception 'host_only'; end if;
  if not exists (select 1 from public.members where room_id = p_room and user_id = p_user and status = 'pending') then
    raise exception 'no_such_request'; end if;
  if p_accept then
    select count(*) into n from public.members where room_id = p_room and status = 'approved';
    if n >= 6 then raise exception 'room_full'; end if;
    update public.members set status = 'approved', approved_at = now() where room_id = p_room and user_id = p_user;
  else
    update public.members set status = 'declined' where room_id = p_room and user_id = p_user;
  end if;
end $$;

create or replace function public.set_settings(p_room uuid, p_rounds int, p_view text, p_secs int default 60)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_host(p_room) then raise exception 'host_only'; end if;
  if p_rounds < 1 or p_rounds > 100 then raise exception 'bad_rounds'; end if;
  if p_secs < 30 or p_secs > 180 or p_secs % 15 <> 0 then raise exception 'bad_time'; end if;
  update public.rooms set rounds = p_rounds, start_view = p_view, round_secs = p_secs where id = p_room;
end $$;

-- p_reset = true starts a new cycle through every photo again
create or replace function public.start_game(p_room uuid, p_deck uuid[], p_reset boolean default false)
returns void language plpgsql security definer set search_path = public as $$
declare n int := coalesce(array_length(p_deck, 1), 0);
begin
  if not public.is_host(p_room) then raise exception 'host_only'; end if;
  if n = 0 then raise exception 'empty_deck'; end if;
  if (select count(*) from public.photos
      where room_id = p_room and id = any(p_deck) and enabled
        and taken_on is not null and lat is not null and lng is not null) <> n then
    raise exception 'bad_deck'; end if;
  update public.rooms set
    status = 'playing', game_no = game_no + 1, round = 0, deck = p_deck,
    players = array(select user_id from public.members
                    where room_id = p_room and status = 'approved' order by approved_at limit 6),
    used = case when p_reset then p_deck else used || p_deck end,
    round_started_at = now()
  where id = p_room;
end $$;

create or replace function public.next_round(p_room uuid, p_round int)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_member(p_room) then raise exception 'not_member'; end if;
  update public.rooms set round = round + 1, round_started_at = now()
   where id = p_room and status = 'playing' and round = p_round
     and round < coalesce(array_length(deck, 1), 0);
end $$;

create or replace function public.end_game(p_room uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_host(p_room) then raise exception 'host_only'; end if;
  update public.rooms set status = 'lobby' where id = p_room;
end $$;

-- accepted until the round time plus 4 seconds of grace
create or replace function public.submit_guess(p_room uuid, p_date date, p_lat double precision, p_lng double precision)
returns text language plpgsql security definer set search_path = public as $$
declare r public.rooms; n int;
begin
  select * into r from public.rooms where id = p_room;
  if not found or not public.is_member(p_room) then raise exception 'not_member'; end if;
  if r.status <> 'playing' or r.round >= coalesce(array_length(r.deck, 1), 0) then return 'closed'; end if;
  if not (auth.uid() = any(r.players)) then raise exception 'not_player'; end if;
  if now() > r.round_started_at + make_interval(secs => r.round_secs + 4) then return 'late'; end if;
  if p_date is not null and p_date > current_date + 1 then raise exception 'bad_date'; end if;
  insert into public.guesses (room_id, game_no, round, user_id, guess_date, lat, lng)
    values (p_room, r.game_no, r.round, auth.uid(), p_date, p_lat, p_lng)
    on conflict do nothing;
  get diagnostics n = row_count;
  return case when n = 0 then 'dup' else 'ok' end;
end $$;

-- once time is up, anyone still missing gets an empty guess (0 points) so the game moves on
create or replace function public.close_round(p_room uuid)
returns int language plpgsql security definer set search_path = public as $$
declare r public.rooms; n int;
begin
  select * into r from public.rooms where id = p_room;
  if not found or not public.is_member(p_room) then raise exception 'not_member'; end if;
  if r.status <> 'playing' or r.round >= coalesce(array_length(r.deck, 1), 0) then return 0; end if;
  if now() < r.round_started_at + make_interval(secs => r.round_secs + 5) then return -1; end if;
  insert into public.guesses (room_id, game_no, round, user_id)
    select p_room, r.game_no, r.round, u from unnest(r.players) u
    on conflict do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

create or replace function public.delete_room(p_room uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_host(p_room) then raise exception 'host_only'; end if;
  delete from public.rooms where id = p_room;
end $$;

revoke all on function
  public.server_now(), public.create_room(text), public.join_room(text, text), public.my_membership(text),
  public.decide_member(uuid, uuid, boolean), public.set_settings(uuid, int, text, int),
  public.start_game(uuid, uuid[], boolean), public.next_round(uuid, int), public.end_game(uuid),
  public.submit_guess(uuid, date, double precision, double precision), public.close_round(uuid),
  public.delete_room(uuid), public.is_member(uuid), public.has_guessed(uuid, int, int), public.is_host(uuid)
  from public, anon;
grant execute on function
  public.server_now(), public.create_room(text), public.join_room(text, text), public.my_membership(text),
  public.decide_member(uuid, uuid, boolean), public.set_settings(uuid, int, text, int),
  public.start_game(uuid, uuid[], boolean), public.next_round(uuid, int), public.end_game(uuid),
  public.submit_guess(uuid, date, double precision, double precision), public.close_round(uuid),
  public.delete_room(uuid), public.is_member(uuid), public.has_guessed(uuid, int, int), public.is_host(uuid)
  to authenticated;

-- ---------- row level security ----------
alter table public.rooms   enable row level security;
alter table public.members enable row level security;
alter table public.photos  enable row level security;
alter table public.guesses enable row level security;

grant usage on schema public to authenticated;
grant select on public.rooms, public.members, public.guesses to authenticated;
grant select, insert, update, delete on public.photos to authenticated;

create policy rooms_select   on public.rooms   for select to authenticated using (public.is_member(id));
-- you can always see your own membership row (so a waiting guest can see the answer)
create policy members_select on public.members for select to authenticated
  using (user_id = auth.uid() or public.is_member(room_id));

create policy photos_select on public.photos for select to authenticated using (public.is_member(room_id));
create policy photos_insert on public.photos for insert to authenticated
  with check (public.is_member(room_id) and owner = auth.uid());
create policy photos_update on public.photos for update to authenticated
  using (public.is_member(room_id) and owner = auth.uid()) with check (public.is_member(room_id) and owner = auth.uid());
create policy photos_delete on public.photos for delete to authenticated
  using (public.is_member(room_id) and owner = auth.uid());

-- you only see other players' guesses for a round after you have locked in your own
create policy guesses_select on public.guesses for select to authenticated
  using (public.is_member(room_id) and (user_id = auth.uid() or public.has_guessed(room_id, game_no, round)));

-- ---------- private photo storage ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('photos', 'photos', false, 5242880, array['image/jpeg'])
on conflict (id) do nothing;

create policy photos_bucket_read on storage.objects for select to authenticated
  using (bucket_id = 'photos' and public.is_member(((storage.foldername(name))[1])::uuid));
create policy photos_bucket_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'photos' and public.is_member(((storage.foldername(name))[1])::uuid));
create policy photos_bucket_delete on storage.objects for delete to authenticated
  using (bucket_id = 'photos' and public.is_member(((storage.foldername(name))[1])::uuid));

-- ---------- live updates ----------
alter table public.photos  replica identity full;
alter table public.rooms   replica identity full;
alter table public.members replica identity full;
do $$ begin alter publication supabase_realtime add table public.rooms;   exception when others then null; end $$;
do $$ begin alter publication supabase_realtime add table public.members; exception when others then null; end $$;
do $$ begin alter publication supabase_realtime add table public.photos;  exception when others then null; end $$;
do $$ begin alter publication supabase_realtime add table public.guesses; exception when others then null; end $$;
