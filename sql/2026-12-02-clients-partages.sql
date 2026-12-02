-- Clients partagés (02/12/2026)
-- L'administrateur voit TOUS les clients ; le reste de l'équipe seulement ceux « partagés » (shared = true).
-- Les clients Morning absents du CRM y entrent tout seuls, réservés à l'administrateur (shared = false) ;
-- dans l'onglet « מורנינג », « הוספה לסוכן » les partage avec l'équipe.
-- Les 52 clients existants restent partagés (valeur par défaut).

alter table public.customers
  add column if not exists shared boolean not null default true,
  add column if not exists morning_id text unique;   -- fiche Morning d'origine (import automatique)

-- Un client est-il visible pour l'utilisateur connecté ?
create or replace function public.customer_visible(p_customer uuid)
returns boolean language sql stable security definer set search_path to 'public' as $$
  select public.is_admin() or exists (select 1 from public.customers c where c.id = p_customer and c.shared)
$$;
revoke all on function public.customer_visible(uuid) from public, anon;
grant execute on function public.customer_visible(uuid) to authenticated;

-- Clients : lecture / modification limitées aux clients partagés (sauf administrateur)
drop policy if exists "team customers read" on public.customers;
drop policy if exists "team customers add" on public.customers;
drop policy if exists "team customers edit" on public.customers;
create policy "team customers read" on public.customers for select to authenticated
  using ((select public.is_staff()) and (shared or (select public.is_admin())));
create policy "team customers add" on public.customers for insert to authenticated
  with check ((select public.is_staff()) and (shared or (select public.is_admin())));
create policy "team customers edit" on public.customers for update to authenticated
  using ((select public.is_staff()) and (shared or (select public.is_admin())))
  with check ((select public.is_staff()) and (shared or (select public.is_admin())));

-- Factures et fiches Morning : seulement celles des clients visibles
drop policy if exists "team read" on public.morning_documents;
create policy "team read" on public.morning_documents for select to authenticated
  using ((select public.is_staff()) and public.customer_visible(customer_id));
drop policy if exists "team read" on public.morning_clients;
create policy "team read" on public.morning_clients for select to authenticated
  using ((select public.is_staff()) and public.customer_visible(customer_id));

-- Nom comparable (même règle que l'appli : sans בע"מ, ponctuation, espaces)
create or replace function public.norm_name(p text)
returns text language sql immutable as $$
  select btrim(regexp_replace(regexp_replace(regexp_replace(lower(coalesce(p, '')),
    'בע["״׳'']?מ', '', 'g'), '["״׳''`.,()\-]', '', 'g'), '\s+', ' ', 'g'))
$$;

-- Import d'une fiche de l'annuaire Morning comme client réservé à l'administrateur,
-- sauf si le CRM a déjà ce client (même fiche, même ח.פ, ou même nom) ou si elle est masquée / inactive
create or replace function public.import_directory_row(d public.morning_directory)
returns uuid language plpgsql security definer set search_path to 'public' as $$
declare v_tax text := nullif(regexp_replace(regexp_replace(coalesce(d.tax_id, ''), '\D', '', 'g'), '^0+', ''), '');
        v_id uuid;
begin
  if d.hidden_at is not null or d.active is false then return null; end if;
  if exists (select 1 from public.customers c where c.morning_id = d.morning_id) then return null; end if;
  if v_tax is not null and exists (select 1 from public.customers c
      where nullif(regexp_replace(regexp_replace(coalesce(c.tax_id, ''), '\D', '', 'g'), '^0+', ''), '') = v_tax) then return null; end if;
  if length(public.norm_name(d.name)) >= 3 and exists (select 1 from public.customers c where public.norm_name(c.name) = public.norm_name(d.name)) then return null; end if;
  insert into public.customers (name, tax_id, street, city, zip, phone, phone2, emails, contact, bank_name, bank_branch, bank_account, shared, morning_id)
  values (coalesce(nullif(btrim(d.name), ''), 'ללא שם'), nullif(btrim(coalesce(d.tax_id, '')), ''), nullif(btrim(coalesce(d.address, '')), ''),
          nullif(btrim(coalesce(d.city, '')), ''), nullif(btrim(coalesce(d.zip, '')), ''),
          coalesce(nullif(btrim(coalesce(d.phone, '')), ''), nullif(btrim(coalesce(d.mobile, '')), '')),
          case when nullif(btrim(coalesce(d.phone, '')), '') is not null and nullif(btrim(coalesce(d.mobile, '')), '') is not null
                    and btrim(d.mobile) <> btrim(d.phone) then btrim(d.mobile) end,
          coalesce(d.emails, '{}'), nullif(btrim(coalesce(d.contact, '')), ''), nullif(btrim(coalesce(d.bank_name, '')), ''),
          nullif(btrim(coalesce(d.bank_branch, '')), ''), nullif(btrim(coalesce(d.bank_account, '')), ''), false, d.morning_id)
  on conflict (morning_id) do nothing
  returning id into v_id;
  return v_id;
end $$;
revoke all on function public.import_directory_row(public.morning_directory) from public, anon, authenticated;

-- À chaque arrivée / mise à jour d'une fiche Morning (synchro de nuit, ouverture de l'appli, alerte « client créé »)
create or replace function public.trg_directory_import()
returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  perform public.import_directory_row(new);
  return new;
end $$;
drop trigger if exists directory_import on public.morning_directory;
create trigger directory_import after insert or update on public.morning_directory
  for each row execute function public.trg_directory_import();

-- Les fiches déjà présentes aujourd'hui
select public.import_directory_row(d) from public.morning_directory d;
