-- Remember When: database setup. Paste this whole file into Supabase > SQL Editor and press Run.
-- Safe to run once on a fresh project.

-- ---------- tables ----------
create table public.rooms (
  id          uuid primary key default gen_random_uuid(),
  code        text not null unique,
  created_by  uuid not null default auth.uid(),
  created_at  timestamptz not null default now(),
  status      text not null default 'lobby' check (status in ('lobby','playing')),
  start_view  text not null default 'ne' check (start_view in ('ne','us','world')),
  rounds      int  not null default 10 check (rounds between 1 and 100),
  game_no     int  not null default 0,
  round       int  not null default 0,
  deck        uuid[] not null default '{}'
);

create table public.members (
  room_id    uuid not null references public.rooms(id) on delete cascade,
  user_id    uuid not null default auth.uid(),
  name       text not null check (char_length(name) between 1 and 30),
  joined_at  timestamptz not null default now(),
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

create table public.guesses (
  room_id     uuid not null references public.rooms(id) on delete cascade,
  game_no     int  not null,
  round       int  not null,
  user_id     uuid not null default auth.uid(),
  guess_date  date,
  lat         double precision check (lat between -90 and 90),
  lng         double precision check (lng between -180 and 180),
  created_at  timestamptz not null default now(),
  primary key (room_id, game_no, round, user_id)
);

-- ---------- helper functions ----------
create or replace function public.is_member(rid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.members where room_id = rid and user_id = auth.uid());
$$;

create or replace function public.has_guessed(rid uuid, gno int, rnd int)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.guesses
                 where room_id = rid and game_no = gno and round = rnd and user_id = auth.uid());
$$;

create or replace function public.create_room(p_name text)
returns json language plpgsql security definer set search_path = public as $$
declare rid uuid; c text;
begin
  if auth.uid() is null then raise exception 'not_signed_in'; end if;
  c := substr(replace(gen_random_uuid()::text, '-', ''), 1, 12);
  insert into public.rooms (code, created_by) values (c, auth.uid()) returning id into rid;
  insert into public.members (room_id, user_id, name) values (rid, auth.uid(), left(trim(p_name), 30));
  return json_build_object('id', rid, 'code', c);
end $$;

create or replace function public.join_room(p_code text, p_name text)
returns json language plpgsql security definer set search_path = public as $$
declare r public.rooms; n int;
begin
  if auth.uid() is null then raise exception 'not_signed_in'; end if;
  select * into r from public.rooms where code = lower(trim(p_code));
  if not found then raise exception 'room_not_found'; end if;
  if exists (select 1 from public.members where room_id = r.id and user_id = auth.uid()) then
    update public.members set name = left(trim(p_name), 30) where room_id = r.id and user_id = auth.uid();
  else
    select count(*) into n from public.members where room_id = r.id;
    if n >= 2 then raise exception 'room_full'; end if;
    insert into public.members (room_id, user_id, name) values (r.id, auth.uid(), left(trim(p_name), 30));
  end if;
  return json_build_object('id', r.id, 'code', r.code);
end $$;

revoke all on function public.create_room(text), public.join_room(text, text) from public, anon;
grant execute on function public.create_room(text), public.join_room(text, text) to authenticated;
grant execute on function public.is_member(uuid), public.has_guessed(uuid, int, int) to authenticated;

-- ---------- row level security: only people in a room can see or change it ----------
alter table public.rooms   enable row level security;
alter table public.members enable row level security;
alter table public.photos  enable row level security;
alter table public.guesses enable row level security;

grant usage on schema public to authenticated;
grant select, update on public.rooms to authenticated;
grant select on public.members to authenticated;
grant select, insert, update, delete on public.photos to authenticated;
grant select, insert on public.guesses to authenticated;

create policy rooms_select on public.rooms for select to authenticated using (public.is_member(id));
create policy rooms_update on public.rooms for update to authenticated
  using (public.is_member(id)) with check (public.is_member(id));

create policy members_select on public.members for select to authenticated using (public.is_member(room_id));

create policy photos_select on public.photos for select to authenticated using (public.is_member(room_id));
create policy photos_insert on public.photos for insert to authenticated
  with check (public.is_member(room_id) and owner = auth.uid());
create policy photos_update on public.photos for update to authenticated
  using (public.is_member(room_id)) with check (public.is_member(room_id));
create policy photos_delete on public.photos for delete to authenticated
  using (public.is_member(room_id) and owner = auth.uid());

-- you only see your partner's guess for a round after you have locked in your own
create policy guesses_select on public.guesses for select to authenticated
  using (public.is_member(room_id) and (user_id = auth.uid() or public.has_guessed(room_id, game_no, round)));
create policy guesses_insert on public.guesses for insert to authenticated
  with check (public.is_member(room_id) and user_id = auth.uid());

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
alter table public.photos replica identity full;
alter table public.rooms replica identity full;
do $$ begin alter publication supabase_realtime add table public.rooms;   exception when others then null; end $$;
do $$ begin alter publication supabase_realtime add table public.members; exception when others then null; end $$;
do $$ begin alter publication supabase_realtime add table public.photos;  exception when others then null; end $$;
do $$ begin alter publication supabase_realtime add table public.guesses; exception when others then null; end $$;
