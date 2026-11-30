-- Retours clients (30/11/2026, suite) : c'est TOUJOURS le commercial qui confirme « ראיתי »,
-- même pour un retour noté par le bureau. Le bureau = l'administrateur (app_staff.is_admin).
--  * traité par l'administrateur → en attente du « ראיתי » d'un membre non administrateur (le commercial)
--  * traité par un non-administrateur (le commercial règle lui-même) → fermé tout de suite
--  * l'administrateur ne peut pas confirmer « ראיתי » (admin_cannot_ack)
--  * on garde l'e-mail de celui qui a confirmé (seen_by_email) pour l'afficher au bureau
alter table public.customer_returns add column if not exists seen_by_email text;

create or replace function public.tg_customer_returns_stamp() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_uid   uuid := auth.uid();
  v_email text := nullif(auth.jwt() ->> 'email', '');
  v_admin boolean := exists (select 1 from public.app_staff where user_id = auth.uid() and is_admin);
begin
  if tg_op = 'INSERT' then
    new.created_at := now(); new.created_by := v_uid; new.created_by_email := v_email;
    new.handled_at := null; new.handled_by := null; new.handled_by_email := null; new.handled_note := null;
    new.refund_path := null; new.refund_name := null; new.seen_at := null; new.seen_by := null; new.seen_by_email := null;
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
    new.seen_at := old.seen_at; new.seen_by := old.seen_by; new.seen_by_email := old.seen_by_email;
  elsif new.handled_at is null then
    new.seen_at := null; new.seen_by := null; new.seen_by_email := null;
  elsif old.handled_at is null then                                        -- traité à l'instant
    if not v_admin then                                                    -- le commercial a réglé lui-même : rien à confirmer
      new.seen_at := new.handled_at; new.seen_by := v_uid; new.seen_by_email := v_email;
    else
      new.seen_at := null; new.seen_by := null; new.seen_by_email := null;
    end if;
  elsif new.seen_at is not null then                                       -- confirmation demandée
    if v_admin then raise exception 'admin_cannot_ack'; end if;
    new.seen_at := now(); new.seen_by := v_uid; new.seen_by_email := v_email;
  end if;

  new.updated_at := now();
  return new;
end $$;
