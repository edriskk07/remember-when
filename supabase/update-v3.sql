-- v3 update: adds the "seconds per round" setting. Safe to run once on top of your existing setup.
-- Your rooms, photos and members are kept. Paste all of this into the Supabase SQL Editor and click Run.

alter table public.rooms add column if not exists round_secs int not null default 60;
alter table public.rooms drop constraint if exists rooms_round_secs_check;
alter table public.rooms add constraint rooms_round_secs_check check (round_secs between 30 and 180 and round_secs % 15 = 0);

drop function if exists public.set_settings(uuid, int, text);

create or replace function public.set_settings(p_room uuid, p_rounds int, p_view text, p_secs int default 60)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_host(p_room) then raise exception 'host_only'; end if;
  if p_rounds < 1 or p_rounds > 100 then raise exception 'bad_rounds'; end if;
  if p_secs < 30 or p_secs > 180 or p_secs % 15 <> 0 then raise exception 'bad_time'; end if;
  update public.rooms set rounds = p_rounds, start_view = p_view, round_secs = p_secs where id = p_room;
end $$;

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

revoke all on function public.set_settings(uuid, int, text, int) from public, anon;
grant execute on function public.set_settings(uuid, int, text, int) to authenticated;
grant execute on function public.submit_guess(uuid, date, double precision, double precision) to authenticated;
grant execute on function public.close_round(uuid) to authenticated;
