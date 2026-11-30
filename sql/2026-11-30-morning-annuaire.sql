-- Annuaire Morning (30/11/2026) : TOUS les clients Morning, pour l'onglet « מורנינג » de l'administrateur
-- (clients présents dans Morning mais pas dans le CRM). Rempli par la synchro (clé serveur) et l'alerte
-- Morning « client/created ». Lecture : administrateur seulement. Écriture depuis l'appli : seulement le
-- masquage (hidden_at / hidden_by) — le reste vient de Morning.
create table if not exists public.morning_directory (
  morning_id          text primary key,
  name                text,
  tax_id              text,
  active              boolean not null default true,
  address             text,
  city                text,
  zip                 text,
  phone               text,
  mobile              text,
  emails              text[] not null default '{}',
  contact             text,
  bank_name           text,
  bank_branch         text,
  bank_account        text,
  balance_amount      numeric,
  morning_created_at  timestamptz,
  synced_at           timestamptz,
  hidden_at           timestamptz,                                         -- « הסתרה » choisi par l'administrateur
  hidden_by           uuid references auth.users(id) on delete set null
);

alter table public.morning_directory enable row level security;
revoke all on public.morning_directory from anon, authenticated;
grant select on public.morning_directory to authenticated;
grant update (hidden_at, hidden_by) on public.morning_directory to authenticated;   -- rien d'autre

drop policy if exists "admin reads directory" on public.morning_directory;
create policy "admin reads directory" on public.morning_directory for select to authenticated
  using ((select public.is_admin()));
drop policy if exists "admin hides directory" on public.morning_directory;
create policy "admin hides directory" on public.morning_directory for update to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

-- Temps réel : un client créé dans Morning apparaît dans l'onglet sans recharger
do $$ begin
  begin alter publication supabase_realtime add table public.morning_directory; exception when duplicate_object then null; end;
end $$;
