-- Administrateur de l'équipe (30/11/2026) : peut supprimer n'importe quel retour client (חזרות),
-- même traité ou fermé. Les autres membres de l'équipe ne suppriment qu'un retour encore ouvert.
-- Qui est administrateur : app_staff.is_admin, posé à la main (aucun e-mail dans ce dépôt public) :
--   update public.app_staff set is_admin = true where user_id = (select id from auth.users where email = '<e-mail>');

alter table public.app_staff add column if not exists is_admin boolean not null default false;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.app_staff where user_id = auth.uid() and is_admin)
$$;
revoke all on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated;

-- Retours : lire / noter / modifier = l'équipe ; supprimer = l'équipe si encore ouvert, sinon l'administrateur seulement
drop policy if exists "team returns" on public.customer_returns;
drop policy if exists "team returns read" on public.customer_returns;
drop policy if exists "team returns add" on public.customer_returns;
drop policy if exists "team returns edit" on public.customer_returns;
drop policy if exists "team returns delete" on public.customer_returns;
create policy "team returns read" on public.customer_returns for select to authenticated using ((select public.is_staff()));
create policy "team returns add" on public.customer_returns for insert to authenticated with check ((select public.is_staff()));
create policy "team returns edit" on public.customer_returns for update to authenticated
  using ((select public.is_staff())) with check ((select public.is_staff()));
create policy "team returns delete" on public.customer_returns for delete to authenticated
  using ((select public.is_staff()) and (handled_at is null or (select public.is_admin())));
