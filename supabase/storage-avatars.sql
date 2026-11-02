-- Bucket `avatars` para las fotos de perfil.
--
-- No lo gestiona Drizzle (`tablesFilter` solo cubre `public.*`): se
-- aplica una vez en el proyecto Supabase (Dashboard → SQL editor) o con
-- `supabase db execute`. Es idempotente: se puede repetir sin romper nada.
--
-- Diseño: lectura pública (las fotos de perfil se enseñan a cualquier
-- piloto) y escritura mediada por el backend con `service_role`
-- (`POST /api/auth/avatar`). Las policies limitan además la escritura
-- directa al prefijo propio (`<userId>/...`), como segunda barrera.

insert into storage.buckets (id, name, public)
values ('avatars', 'avatars', true)
on conflict (id) do update set public = true;

drop policy if exists "avatars_select_public" on storage.objects;
create policy "avatars_select_public" on storage.objects
	for select using (bucket_id = 'avatars');

drop policy if exists "avatars_insert_own" on storage.objects;
create policy "avatars_insert_own" on storage.objects
	for insert with check (
		bucket_id = 'avatars'
		and auth.uid()::text = (storage.foldername(name))[1]
	);

drop policy if exists "avatars_update_own" on storage.objects;
create policy "avatars_update_own" on storage.objects
	for update using (
		bucket_id = 'avatars'
		and auth.uid()::text = (storage.foldername(name))[1]
	)
	with check (
		bucket_id = 'avatars'
		and auth.uid()::text = (storage.foldername(name))[1]
	);

drop policy if exists "avatars_delete_own" on storage.objects;
create policy "avatars_delete_own" on storage.objects
	for delete using (
		bucket_id = 'avatars'
		and auth.uid()::text = (storage.foldername(name))[1]
	);
