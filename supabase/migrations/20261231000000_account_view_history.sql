-- "Recently viewed" and "Recommended for you" follow the account, not the device.
-- Guests still keep their history in the browser.

create table if not exists public.product_views (
  user_id        uuid not null references auth.users(id) on delete cascade,
  product_id     uuid not null references public.products(id) on delete cascade,
  views          integer not null default 1,
  last_viewed_at timestamptz not null default now(),
  primary key (user_id, product_id)
);

create index if not exists product_views_recent on public.product_views (user_id, last_viewed_at desc);

alter table public.product_views enable row level security;

-- Each account can only read and clear its own history. Writing goes through the function below.
drop policy if exists "read own views" on public.product_views;
create policy "read own views" on public.product_views for select to authenticated using (user_id = auth.uid());
drop policy if exists "delete own views" on public.product_views;
create policy "delete own views" on public.product_views for delete to authenticated using (user_id = auth.uid());

revoke all on public.product_views from anon, authenticated;
grant select, delete on public.product_views to authenticated;

create or replace function public.record_product_view(p_product_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then return; end if;

  insert into product_views (user_id, product_id) values (auth.uid(), p_product_id)
  on conflict (user_id, product_id) do update set views = product_views.views + 1, last_viewed_at = now();

  -- Keep the newest 100 per account.
  delete from product_views
  where user_id = auth.uid()
    and product_id in (select product_id from product_views where user_id = auth.uid() order by last_viewed_at desc offset 100);
end;
$$;

revoke all on function public.record_product_view(uuid) from public, anon;
grant execute on function public.record_product_view(uuid) to authenticated;
