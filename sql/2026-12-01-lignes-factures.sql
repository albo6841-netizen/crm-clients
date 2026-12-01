-- Lignes de produits des factures Morning (01/12/2026)
-- Pour les retours (חזרות) : proposer les produits que CE client a achetés, avec leur prix sur la facture.
-- Rempli par la synchro (serveur) ; null = pas encore demandé à Morning. Lecture seule pour l'équipe (règles existantes).
alter table public.morning_documents add column if not exists lines jsonb;   -- [{ name, qty, price, sku }]
create index if not exists morning_documents_lines_todo on public.morning_documents(doc_date desc) where lines is null and type in (305, 320);
