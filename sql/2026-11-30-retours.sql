-- Retours clients (onglet « חזרות ») — 30/11/2026
-- Le commercial note un retour ; le bureau le traite (fichier de remboursement facultatif) ;
-- celui qui l'a noté confirme qu'il a vu (« ראיתי »). Équipe seulement (is_staff), comme les autres tables du CRM.
-- Qui / quand est toujours écrit par la base (déclencheur), jamais par l'écran.

create table if not exists public.customer_returns (
  id               uuid primary key default gen_random_uuid(),
  customer_id      uuid not null references public.customers(id) on delete cascade,
  items            text not null check (length(trim(items)) between 1 and 1000),          -- ce qui revient
  reason           text not null default 'other' check (reason in ('expired','damaged','wrong','other')),
  note             text check (note is null or length(note) <= 1000),
  photo_path       text,                                                                  -- bucket « returns »
  created_at       timestamptz not null default now(),
  created_by       uuid references auth.users(id) on delete set null,
  created_by_email text,
  handled_at       timestamptz,                                                           -- traité par le bureau
  handled_by       uuid references auth.users(id) on delete set null,
  handled_by_email text,
  handled_note     text check (handled_note is null or length(handled_note) <= 1000),
  refund_path      text,                                                                  -- fichier du remboursement (bucket « returns »)
  refund_name      text check (refund_name is null or length(refund_name) <= 200),
  seen_at          timestamptz,                                                           -- celui qui a noté a vu le traitement
  seen_by          uuid references auth.users(id) on delete set null,
  updated_at       timestamptz not null default now(),
  constraint customer_returns_seen_after_handled check (seen_at is null or handled_at is not null),
  constraint customer_returns_refund_when_handled check (refund_path is null or handled_at is not null)
);
create index if not exists customer_returns_customer on public.customer_returns(customer_id);

create or replace function public.tg_customer_returns_stamp() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_uid   uuid := auth.uid();
  v_email text := nullif(auth.jwt() ->> 'email', '');
begin
  if tg_op = 'INSERT' then
    new.created_at := now(); new.created_by := v_uid; new.created_by_email := v_email;
    new.handled_at := null; new.handled_by := null; new.handled_by_email := null; new.handled_note := null;
    new.refund_path := null; new.refund_name := null; new.seen_at := null; new.seen_by := null;
    new.updated_at := now();
    return new;
  end if;

  -- qui a noté le retour ne change jamais
  new.created_at := old.created_at; new.created_by := old.created_by; new.created_by_email := old.created_by_email;

  -- traitement
  if old.handled_at is null and new.handled_at is not null then            -- traité maintenant
    new.handled_at := now(); new.handled_by := v_uid; new.handled_by_email := v_email;
  elsif old.handled_at is not null and new.handled_at is null then         -- traitement annulé
    if old.seen_at is not null then raise exception 'return_closed'; end if;
    new.handled_by := null; new.handled_by_email := null; new.handled_note := null;
    new.refund_path := null; new.refund_name := null;
  elsif old.handled_at is not null then                                    -- déjà traité : qui et quand restent
    new.handled_at := old.handled_at; new.handled_by := old.handled_by; new.handled_by_email := old.handled_by_email;
  end if;

  -- « ראיתי »
  if old.seen_at is not null then                                          -- déjà vu : définitif
    new.seen_at := old.seen_at; new.seen_by := old.seen_by;
  elsif new.handled_at is null then
    new.seen_at := null; new.seen_by := null;
  elsif old.handled_at is null then                                        -- traité à l'instant
    if new.handled_by is not null and new.handled_by = new.created_by then -- noté et traité par la même personne : rien à confirmer
      new.seen_at := new.handled_at; new.seen_by := new.handled_by;
    else
      new.seen_at := null; new.seen_by := null;
    end if;
  elsif new.seen_at is not null then                                       -- confirmation demandée
    if new.created_by is not null and v_uid is distinct from new.created_by then raise exception 'not_reporter'; end if;
    new.seen_at := now(); new.seen_by := v_uid;
  end if;

  new.updated_at := now();
  return new;
end $$;

drop trigger if exists customer_returns_stamp on public.customer_returns;
create trigger customer_returns_stamp before insert or update on public.customer_returns
  for each row execute function public.tg_customer_returns_stamp();

-- Accès : l'équipe seulement
alter table public.customer_returns enable row level security;
revoke all on public.customer_returns from anon;
grant select, insert, update, delete on public.customer_returns to authenticated;
drop policy if exists "team returns" on public.customer_returns;
create policy "team returns" on public.customer_returns for all to authenticated
  using ((select public.is_staff())) with check ((select public.is_staff()));

-- Fichiers : photos du retour + fichier du remboursement (privé, liens temporaires)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('returns', 'returns', false, 15728640, array['image/jpeg','image/png','image/webp','image/heic','application/pdf'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
drop policy if exists "team read returns" on storage.objects;
create policy "team read returns" on storage.objects for select to authenticated using (bucket_id = 'returns' and (select public.is_staff()));
drop policy if exists "team upload returns" on storage.objects;
create policy "team upload returns" on storage.objects for insert to authenticated with check (bucket_id = 'returns' and (select public.is_staff()));
drop policy if exists "team delete returns" on storage.objects;
create policy "team delete returns" on storage.objects for delete to authenticated using (bucket_id = 'returns' and (select public.is_staff()));

-- Temps réel : le commercial voit le traitement arriver sans recharger
do $$ begin
  begin alter publication supabase_realtime add table public.customer_returns; exception when duplicate_object then null; end;
end $$;
