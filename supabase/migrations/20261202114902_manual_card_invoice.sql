alter table public.manual_entries add column invoice_account_id uuid;
alter table public.manual_entries add constraint manual_invoice_account_fk foreign key(user_id,invoice_account_id)
  references public.financial_accounts(user_id,id) on delete cascade;
create unique index one_reported_invoice_per_due_date on public.manual_entries(user_id,invoice_account_id,due_date)
  where invoice_account_id is not null;
