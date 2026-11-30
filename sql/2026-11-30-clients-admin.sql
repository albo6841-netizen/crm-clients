-- Clients (30/11/2026) : seul l'administrateur de l'équipe (app_staff.is_admin, voir 2026-11-30-retours-admin.sql)
-- peut supprimer un client. Lire / ajouter / modifier : toute l'équipe, comme avant.
drop policy if exists "team access" on public.customers;
drop policy if exists "team customers read" on public.customers;
drop policy if exists "team customers add" on public.customers;
drop policy if exists "team customers edit" on public.customers;
drop policy if exists "team customers delete" on public.customers;
create policy "team customers read" on public.customers for select to authenticated using ((select public.is_staff()));
create policy "team customers add" on public.customers for insert to authenticated with check ((select public.is_staff()));
create policy "team customers edit" on public.customers for update to authenticated
  using ((select public.is_staff())) with check ((select public.is_staff()));
create policy "team customers delete" on public.customers for delete to authenticated
  using ((select public.is_staff()) and (select public.is_admin()));
