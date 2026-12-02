-- Paiement encaissé par le livreur (02/12/2026).
-- À la validation d'un arrêt « נמסר » ou « נמסר חלקית », le livreur répond obligatoirement « התקבל תשלום? » :
--   none   = pas de paiement
--   cash   = espèces : montant obligatoire
--   cheque = chèque  : photo obligatoire (chemin de la photo dans delivery-proofs, envoyée par la file du livreur)
-- Rien n'est envoyé à Morning : c'est un relevé pour le bureau.

alter table public.tasks
  add column if not exists payment_method text check (payment_method is null or payment_method in ('none', 'cash', 'cheque')),
  add column if not exists payment_amount numeric(12, 2) check (payment_amount is null or payment_amount > 0),
  add column if not exists payment_photo text;

-- Contrôle commun (livreur connecté ou lien) ; lève une erreur au code lisible par l'appli
create or replace function public._check_payment(p_trip uuid, p_task uuid, p_status text, p_method text, p_amount numeric, p_photo text)
returns void language plpgsql set search_path to 'public' as $$
begin
  if p_status not in ('delivered', 'partial') then return; end if;
  if p_method is null then raise exception 'payment_required' using errcode = '22023'; end if;
  if p_method not in ('none', 'cash', 'cheque') then raise exception 'bad_payment' using errcode = '22023'; end if;
  if p_method = 'cash' and (p_amount is null or p_amount <= 0 or p_amount > 10000000) then raise exception 'amount_required' using errcode = '22023'; end if;
  if p_method = 'cheque' and (p_photo is null or p_photo !~ ('^' || p_trip::text || '/' || p_task::text || '/[0-9a-f-]{36}\.(jpg|jpeg|png|webp)$')) then
    raise exception 'photo_required' using errcode = '22023';
  end if;
end $$;
revoke all on function public._check_payment(uuid, uuid, text, text, numeric, text) from public, anon, authenticated;

-- Livreur connecté (téléphone) : nouvelle version avec paiement
create or replace function public.driver_set_status(p_task uuid, p_status text, p_note text, p_pay_method text, p_pay_amount numeric, p_pay_photo text)
returns json language plpgsql security definer set search_path to 'public' as $$
declare v_driver uuid := public.current_driver_id(); v_cur text; v_trip uuid; v_at timestamptz := now();
begin
  if v_driver is null then raise exception 'not_driver' using errcode = '42501'; end if;
  select t.delivery_status, t.trip_id into v_cur, v_trip from public.tasks t join public.trips r on r.id = t.trip_id
   where t.id = p_task and r.driver_id = v_driver and r.published_at is not null for update of t;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  if not public.stop_published(p_task) then raise exception 'stop_unavailable' using errcode = 'P0002'; end if;
  if p_status is null or p_status not in ('delivered', 'partial', 'absent', 'impossible') then raise exception 'bad_status' using errcode = '22023'; end if;
  if p_status <> 'delivered' and length(trim(coalesce(p_note, ''))) < 3 then raise exception 'note_required' using errcode = '22023'; end if;
  if v_cur is not null then raise exception 'already_validated' using errcode = '55000'; end if;
  perform public._check_payment(v_trip, p_task, p_status, p_pay_method, p_pay_amount, p_pay_photo);
  update public.tasks set delivery_status = p_status, delivery_note = nullif(left(trim(coalesce(p_note, '')), 1000), ''),
         delivered_at = v_at, delivered_by = v_driver, problem_resolved_at = null,
         payment_method = case when p_status in ('delivered', 'partial') then p_pay_method end,
         payment_amount = case when p_status in ('delivered', 'partial') and p_pay_method = 'cash' then round(p_pay_amount, 2) end,
         payment_photo  = case when p_status in ('delivered', 'partial') and p_pay_method = 'cheque' then p_pay_photo end
   where id = p_task;
  return json_build_object('id', p_task, 'delivery_status', p_status, 'delivered_at', v_at);
end $$;
revoke all on function public.driver_set_status(uuid, text, text, text, numeric, text) from public, anon;
grant execute on function public.driver_set_status(uuid, text, text, text, numeric, text) to authenticated, service_role;

-- Lien privé (appelé par le serveur) : nouvelle version avec paiement
create or replace function public.link_set_status(p_hash text, p_task uuid, p_status text, p_note text, p_pay_method text, p_pay_amount numeric, p_pay_photo text)
returns json language plpgsql security definer set search_path to 'public' as $$
declare l public.driver_links; v_cur text; v_at timestamptz := now();
begin
  l := public.link_valid(p_hash);
  select t.delivery_status into v_cur from public.tasks t where t.id = p_task and t.trip_id = l.trip_id for update;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  if not public.stop_published(p_task) then raise exception 'stop_unavailable' using errcode = 'P0002'; end if;
  if p_status is null or p_status not in ('delivered', 'partial', 'absent', 'impossible') then raise exception 'bad_status' using errcode = '22023'; end if;
  if p_status <> 'delivered' and length(trim(coalesce(p_note, ''))) < 3 then raise exception 'note_required' using errcode = '22023'; end if;
  if v_cur is not null then raise exception 'already_validated' using errcode = '55000'; end if;
  perform public._check_payment(l.trip_id, p_task, p_status, p_pay_method, p_pay_amount, p_pay_photo);
  update public.tasks set delivery_status = p_status, delivery_note = nullif(left(trim(coalesce(p_note, '')), 1000), ''),
         delivered_at = v_at, delivered_by = l.driver_id, problem_resolved_at = null,
         payment_method = case when p_status in ('delivered', 'partial') then p_pay_method end,
         payment_amount = case when p_status in ('delivered', 'partial') and p_pay_method = 'cash' then round(p_pay_amount, 2) end,
         payment_photo  = case when p_status in ('delivered', 'partial') and p_pay_method = 'cheque' then p_pay_photo end
   where id = p_task;
  return json_build_object('id', p_task, 'delivery_status', p_status, 'delivered_at', v_at);
end $$;
revoke all on function public.link_set_status(text, uuid, text, text, text, numeric, text) from public, anon, authenticated;
grant execute on function public.link_set_status(text, uuid, text, text, text, numeric, text) to service_role;

-- Anciennes versions (page du livreur pas encore rechargée) : « נמסר » / « חלקית » refusés sans réponse sur le paiement
create or replace function public.driver_set_status(p_task uuid, p_status text, p_note text)
returns json language sql security definer set search_path to 'public' as $$
  select public.driver_set_status(p_task, p_status, p_note, null::text, null::numeric, null::text)
$$;
create or replace function public.link_set_status(p_hash text, p_task uuid, p_status text, p_note text)
returns json language sql security definer set search_path to 'public' as $$
  select public.link_set_status(p_hash, p_task, p_status, p_note, null::text, null::numeric, null::text)
$$;

-- La tournée envoyée au livreur et au bureau inclut le paiement de chaque arrêt
CREATE OR REPLACE FUNCTION public.trip_json(p_trip uuid)
 RETURNS json
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select json_build_object('id', r.id, 'date', r.date, 'name', r.name, 'published_at', r.published_at,
    'version', r.published_version, 'version_at', v.published_at,
    'start_addr', case when v.id is null then r.start_addr else v.start_addr end,
    'start_time', case when v.id is null then r.start_time else v.start_time end,
    'end_addr',   case when v.id is null then r.end_addr   else v.end_addr   end,
    'stops', coalesce((select json_agg(json_build_object(
        'id', t.id, 'position', coalesce(array_position(v.stop_ids, t.id), t.position), 'created_at', t.created_at,
        'name', case when b is not null then coalesce(c.name, t.title) || ' · ' || coalesce(nullif(trim(b->>'name'), ''), 'סניף')
                     else coalesce(c.name, t.title) end,
        'branch', b->>'name',
        'street', case when b is not null then nullif(trim(b->>'street'), '') else c.street end,
        'city', coalesce(case when b is not null then nullif(trim(b->>'city'), '') else nullif(trim(c.city), '') end, t.city),
        'contact', coalesce(nullif(trim(b->>'contact'), ''), c.contact),
        'phone', case when nullif(trim(b->>'phone'), '') is not null then b->>'phone' else c.phone end,
        'phone2', case when nullif(trim(b->>'phone'), '') is not null then nullif(trim(b->>'phone2'), '') else c.phone2 end,
        'gps', case when b is not null then nullif(trim(b->>'gps'), '') else c.gps end,
        'instructions', t.delivery_instructions,
        'delivery_status', t.delivery_status, 'delivery_note', t.delivery_note, 'delivered_at', t.delivered_at,
        'payment_method', t.payment_method, 'payment_amount', t.payment_amount, 'payment_photo', t.payment_photo,
        'docs', coalesce((select json_agg(json_build_object('morning_id', m.morning_id, 'type', m.type, 'number', m.number,
                    'doc_date', m.doc_date, 'pdf_path', m.pdf_path,
                    'signature', (select json_build_object('id', g.id, 'request_id', g.request_id, 'receiver_name', g.receiver_name,
                                    'signed_at', g.signed_at, 'signed_pdf_path', g.signed_pdf_path, 'image_path', g.image_path, 'document_sha256', g.document_sha256)
                                  from public.delivery_signatures g where g.task_id = t.id and g.morning_id = m.morning_id))
                    order by m.doc_date desc)
                  from public.delivery_documents dd join public.morning_documents m on m.morning_id = dd.morning_id
                  where dd.task_id = t.id), '[]'::json),
        'proofs', coalesce((select json_agg(json_build_object('id', p.id, 'path', p.storage_path, 'note', p.note,
                    'received_at', p.received_at) order by p.received_at)
                  from public.delivery_proofs p where p.task_id = t.id), '[]'::json)
      ) order by coalesce(array_position(v.stop_ids, t.id), t.position) nulls last, t.created_at)
      from public.tasks t left join public.customers c on c.id = t.customer_id
      cross join lateral (select public.stop_branch(c.branches, t.branch_id) as b) sb
      where t.trip_id = r.id and t.cancelled_at is null and (v.id is null or t.id = any(v.stop_ids))), '[]'::json))
  from public.trips r left join public.trip_versions v on v.trip_id = r.id and v.version = r.published_version
  where r.id = p_trip
$function$;
