-- Clients potentiels (02/12/2026) : un commerce intéressé mais qui n'a pas encore commandé.
-- is_lead = true → affiché « לקוח פוטנציאלי » ; on le passe à false quand il devient client.
alter table public.customers add column if not exists is_lead boolean not null default false;
