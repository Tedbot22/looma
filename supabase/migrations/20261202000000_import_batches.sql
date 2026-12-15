-- 20261202000000_import_batches.sql
-- Upload history for the bulk product import.
--
--   import_batches          one row per upload: when, who, an optional name, the file it came from, how many went in.
--   import_batch_products   which products came from which upload.
--
-- The link lives in its own table (not a column on products) so nothing customers can read changes: shoppers never
-- see upload history. Only the owner can read or change either table. Deleting a product removes its link
-- automatically; deleting an upload record removes only the links, never the products.
--
-- Safe to run more than once.

create table if not exists public.import_batches (
  id            uuid        primary key default gen_random_uuid(),
  created_at    timestamptz not null default now(),
  created_by    uuid        default auth.uid() references auth.users (id) on delete set null,
  label         text        check (label is null or char_length(label) <= 120),
  source_file   text        check (source_file is null or char_length(source_file) <= 200),
  product_count integer     not null default 0 check (product_count >= 0)
);

create table if not exists public.import_batch_products (
  product_id uuid primary key references public.products (id) on delete cascade,
  batch_id   uuid not null references public.import_batches (id) on delete cascade
);

create index if not exists import_batch_products_batch_idx on public.import_batch_products (batch_id);
create index if not exists import_batches_created_idx on public.import_batches (created_at desc);

alter table public.import_batches enable row level security;
alter table public.import_batch_products enable row level security;

drop policy if exists "import batches admin" on public.import_batches;
create policy "import batches admin" on public.import_batches
  for all
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

drop policy if exists "import batch products admin" on public.import_batch_products;
create policy "import batch products admin" on public.import_batch_products
  for all
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

-- Browsers get only what the app uses; anonymous visitors get nothing.
revoke all on public.import_batches, public.import_batch_products from anon;
grant select, insert, update, delete on public.import_batches, public.import_batch_products to authenticated;
