-- Only needed if you already ran the OLD setup.sql. Wipes the game tables so setup.sql can be run fresh.
-- (Photos and rooms from test games are deleted. The photo storage bucket itself is kept.)
drop policy if exists photos_bucket_read   on storage.objects;
drop policy if exists photos_bucket_insert on storage.objects;
drop policy if exists photos_bucket_delete on storage.objects;
drop table if exists public.guesses cascade;
drop table if exists public.photos  cascade;
drop table if exists public.members cascade;
drop table if exists public.rooms   cascade;
drop function if exists public.create_room(text);
drop function if exists public.join_room(text, text);
drop function if exists public.is_member(uuid);
drop function if exists public.has_guessed(uuid, int, int);
