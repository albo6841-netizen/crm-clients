-- Bon de livraison papier signé, remis par le livreur au bureau (10/12/2026).
-- Le bureau coche « קיבלתי את התעודה החתומה » dans la liste en bas de l'onglet משלוחים.
alter table public.tasks
  add column if not exists paper_received_at timestamptz,
  add column if not exists paper_received_by uuid references auth.users(id);
