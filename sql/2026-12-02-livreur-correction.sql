-- Correction par le livreur (02/12/2026) : il peut annuler SA validation d'un arrêt (statut, note, paiement)
-- le jour même (heure d'Israël), puis la refaire. Les photos restent. Le changement est tracé (delivery_events,
-- via le déclencheur task_events). Après minuit, seul le bureau peut rouvrir (« פתיחה מחדש »).

create or replace function public._reopen_by_driver(p_task uuid, p_driver uuid)
returns json language plpgsql security definer set search_path to 'public' as $$
declare v_st text; v_by uuid; v_at timestamptz;
begin
  select delivery_status, delivered_by, delivered_at into v_st, v_by, v_at from public.tasks where id = p_task for update;
  if v_st is null then raise exception 'not_validated' using errcode = '55000'; end if;
  if v_by is distinct from p_driver then raise exception 'not_yours' using errcode = '42501'; end if;
  if (v_at at time zone 'Asia/Jerusalem')::date <> (now() at time zone 'Asia/Jerusalem')::date then
    raise exception 'too_late' using errcode = '55000'; end if;
  update public.tasks set delivery_status = null, delivery_note = null, delivered_at = null, delivered_by = null,
         problem_resolved_at = null, payment_method = null, payment_amount = null, payment_photo = null
   where id = p_task;
  return json_build_object('id', p_task, 'delivery_status', null);
end $$;
revoke all on function public._reopen_by_driver(uuid, uuid) from public, anon, authenticated;

-- Livreur connecté (téléphone)
create or replace function public.driver_reopen(p_task uuid)
returns json language plpgsql security definer set search_path to 'public' as $$
declare v_driver uuid := public.current_driver_id();
begin
  if v_driver is null then raise exception 'not_driver' using errcode = '42501'; end if;
  if not exists (select 1 from public.tasks t join public.trips r on r.id = t.trip_id
                  where t.id = p_task and r.driver_id = v_driver and r.published_at is not null) then
    raise exception 'not_found' using errcode = 'P0002'; end if;
  if not public.stop_published(p_task) then raise exception 'stop_unavailable' using errcode = 'P0002'; end if;
  return public._reopen_by_driver(p_task, v_driver);
end $$;
revoke all on function public.driver_reopen(uuid) from public, anon;
grant execute on function public.driver_reopen(uuid) to authenticated, service_role;

-- Lien privé (appelé par le serveur)
create or replace function public.link_reopen(p_hash text, p_task uuid)
returns json language plpgsql security definer set search_path to 'public' as $$
declare l public.driver_links;
begin
  l := public.link_valid(p_hash);
  if not exists (select 1 from public.tasks t where t.id = p_task and t.trip_id = l.trip_id) then
    raise exception 'not_found' using errcode = 'P0002'; end if;
  if not public.stop_published(p_task) then raise exception 'stop_unavailable' using errcode = 'P0002'; end if;
  return public._reopen_by_driver(p_task, l.driver_id);
end $$;
revoke all on function public.link_reopen(text, uuid) from public, anon, authenticated;
grant execute on function public.link_reopen(text, uuid) to service_role;
