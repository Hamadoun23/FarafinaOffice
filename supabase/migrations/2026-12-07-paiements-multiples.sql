-- =============================================================
--  Paiements multiples — 7 decembre 2026
--
--  Un client regle souvent une facture en plusieurs fois. Le champ
--  unique « Deja regle » (invoices.paid_amount) ne gardait que le
--  cumul : ni la date, ni le mode, ni le detail de chaque versement.
--
--  invoice_payments garde chaque encaissement : date, montant, mode
--  de paiement et note facultative de l'admin.
--
--  invoices.paid_amount reste en place (liste, impression, rapports,
--  page publique le lisent) mais devient un cumul tenu par trigger :
--  la somme des paiements de la facture. On ne l'ecrit plus a la main.
--
--  Reprise : chaque facture qui avait deja un montant regle recoit un
--  paiement unique de ce montant, date du jour de la facture.
--
--  Relancable sans risque.
-- =============================================================

create table if not exists public.invoice_payments (
  id          uuid primary key default gen_random_uuid(),
  invoice_id  uuid not null references public.invoices(id) on delete cascade,
  paid_on     date not null default current_date,
  amount      numeric(12,2) not null check (amount > 0),
  method      text not null default 'especes',
    -- especes | orange_money | moov_money | wave | virement | cheque | carte | transfert | autre
  note        text not null default '',
  created_at  timestamptz not null default now()
);
create index if not exists invoice_payments_invoice_idx on public.invoice_payments(invoice_id);

comment on table public.invoice_payments is
  'Encaissements d''une facture, un par versement. invoices.paid_amount en est la somme (trigger).';

-- ---------- reprise de l'existant (avant le trigger) ----------
insert into public.invoice_payments (invoice_id, paid_on, amount, method, note)
select i.id, i.issue_date, i.paid_amount, 'autre',
       'Montant regle avant l''historique des paiements'
from public.invoices i
where i.paid_amount > 0
  and not exists (select 1 from public.invoice_payments p where p.invoice_id = i.id);

-- ---------- cumul tenu par trigger ----------
create or replace function public.maj_paid_amount()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  fac uuid;
begin
  foreach fac in array array[
    case when tg_op <> 'INSERT' then old.invoice_id end,
    case when tg_op <> 'DELETE' then new.invoice_id end
  ] loop
    if fac is not null then
      update public.invoices
         set paid_amount = coalesce((select sum(amount) from public.invoice_payments where invoice_id = fac), 0)
       where id = fac;
    end if;
  end loop;
  return null;
end;
$$;

drop trigger if exists trg_paiements_cumul on public.invoice_payments;
create trigger trg_paiements_cumul
after insert or update or delete on public.invoice_payments
for each row execute function public.maj_paid_amount();

-- ---------- securite ----------
alter table public.invoice_payments enable row level security;
drop policy if exists "acces equipe invoice_payments" on public.invoice_payments;
create policy "acces equipe invoice_payments" on public.invoice_payments
  for all to authenticated using (true) with check (true);

-- ---------- temps reel ----------
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'invoice_payments'
  ) then
    alter publication supabase_realtime add table public.invoice_payments;
  end if;
end $$;
