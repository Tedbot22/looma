-- 20261215000000_feature_round.sql
-- One migration for this round of features. Safe to run more than once.
--
--   A. Staff roles            owner / manager / packer / support (is_admin stays "any staff")
--   B. Products               condition, measurements, sold-out tracking, private cost price
--   C. Shop                   sorting + filters (browse_products), filter options, "just sold" window
--   D. Returns                return_requests + request_return / resolve_return
--   E. Back in stock          stock_alerts + planner
--   F. Flash sales            flash_sales, rotate_flash_sale (reshuffle + -5%..+5% price drift), get_flash_sale
--   G. Campaigns / segments   segment_users, admin_segment_counts, send_campaign
--   H. Reports / inventory    admin_reports, admin_inventory, admin_export_orders
--   I. Queue changes          new push kinds (stock_back, campaign, return_update), job_is_stale, plan_all
--   J. Email log              one row per customer email sent (stops duplicates)

/* ================================ A. staff roles ================================ */

alter table public.profiles add column if not exists staff_role text;
alter table public.profiles drop constraint if exists profiles_staff_role_check;
alter table public.profiles add constraint profiles_staff_role_check
  check (staff_role is null or staff_role in ('owner', 'manager', 'packer', 'support'));

-- Everyone who is staff today keeps full access.
update public.profiles set staff_role = 'owner' where is_admin and staff_role is null;

create or replace function public.staff_role()
returns text language sql stable security definer set search_path = public as $$
  select case when p.is_admin then coalesce(p.staff_role, 'owner') end from profiles p where p.id = auth.uid()
$$;

create or replace function public.is_owner()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.staff_role() = 'owner', false)
$$;

create or replace function public.is_manager_up()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.staff_role() in ('owner', 'manager'), false)
$$;

create or replace function public.admin_staff_list()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_owner() then raise exception 'NOT_OWNER'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', p.id, 'full_name', p.full_name, 'email', u.email,
                                        'staff_role', coalesce(p.staff_role, 'owner')) order by p.created_at)
      from profiles p join auth.users u on u.id = p.id
     where p.is_admin), '[]'::jsonb);
end $$;

-- p_role = null removes the person from staff. Owners cannot change their own role (so the store is never left without one).
create or replace function public.set_staff_role(p_email text, p_role text)
returns void language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if not public.is_owner() then raise exception 'NOT_OWNER'; end if;
  if p_role is not null and p_role not in ('owner', 'manager', 'packer', 'support') then raise exception 'BAD_ROLE'; end if;
  select id into v_id from auth.users where lower(email) = lower(trim(p_email));
  if v_id is null then raise exception 'NO_SUCH_USER'; end if;
  if v_id = auth.uid() then raise exception 'CANNOT_CHANGE_SELF'; end if;
  update profiles set is_admin = (p_role is not null), staff_role = p_role where id = v_id;
  if not found then raise exception 'NO_SUCH_USER'; end if;
end $$;

/* ================================ B. products ================================ */

alter table public.products add column if not exists condition text;
alter table public.products add column if not exists measurements text;
alter table public.products add column if not exists sold_out_at timestamptz;

alter table public.products drop constraint if exists products_condition_check;
alter table public.products add constraint products_condition_check
  check (condition is null or condition in ('new_with_tags', 'like_new', 'good', 'fair'));
alter table public.products drop constraint if exists products_measurements_check;
alter table public.products add constraint products_measurements_check
  check (measurements is null or char_length(measurements) <= 600);

-- What the owner paid for an item. A separate table so customers can never read it (products is public).
create table if not exists public.product_costs (
  product_id uuid primary key references public.products (id) on delete cascade,
  cost_price numeric(12, 2) not null check (cost_price >= 0)
);
alter table public.product_costs enable row level security;
drop policy if exists "costs managers" on public.product_costs;
create policy "costs managers" on public.product_costs for all
  using ((select public.is_manager_up())) with check ((select public.is_manager_up()));
revoke all on public.product_costs from anon;

-- When the last unit of an item sold. Cleared again on restock. Drives the "Just sold" badge and the sold archive.
create or replace function public.track_sold_out()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  pid uuid := coalesce(new.product_id, old.product_id);
  v_stock bigint;
begin
  select coalesce(sum(stock) filter (where is_active), 0) into v_stock from product_variants where product_id = pid;
  if v_stock = 0 then
    update products set sold_out_at = now() where id = pid and sold_out_at is null;
  else
    update products set sold_out_at = null where id = pid and sold_out_at is not null;
  end if;
  return null;
end $$;

drop trigger if exists product_variants_track_sold_out on public.product_variants;
create trigger product_variants_track_sold_out
  after insert or update of stock, is_active or delete on public.product_variants
  for each row execute function public.track_sold_out();

/* ================================ F. flash sales (tables first: the price guard needs them) ================================ */

create table if not exists public.flash_sales (
  id          uuid primary key default gen_random_uuid(),
  starts_at   timestamptz not null default now(),
  ends_at     timestamptz not null,
  product_ids uuid[] not null default '{}',
  created_at  timestamptz not null default now()
);
create index if not exists flash_sales_ends_idx on public.flash_sales (ends_at desc);

create table if not exists public.flash_sale_items (
  sale_id     uuid not null references public.flash_sales (id) on delete cascade,
  product_id  uuid not null references public.products (id) on delete cascade,
  base_price  numeric(12, 2) not null,   -- the owner's own price, put back when the round ends
  price       numeric(12, 2) not null,   -- the price during this round
  pct         numeric(5, 2)  not null,   -- how far it moved: -5.00 to +5.00
  restored_at timestamptz,
  primary key (sale_id, product_id)
);

alter table public.flash_sales enable row level security;
alter table public.flash_sale_items enable row level security;
drop policy if exists "flash sales read" on public.flash_sales;
create policy "flash sales read" on public.flash_sales for select using (true);
drop policy if exists "flash items managers" on public.flash_sale_items;
create policy "flash items managers" on public.flash_sale_items for select using ((select public.is_manager_up()));
revoke all on public.flash_sale_items from anon;

-- If the owner edits a price by hand while an item is in a flash round, their price wins: the item is simply not
-- restored later (otherwise the round would overwrite what they just typed).
create or replace function public.flash_price_guard()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.price is distinct from old.price and coalesce(current_setting('looma.flash', true), '') <> 'on' then
    update flash_sale_items set restored_at = now() where product_id = new.id and restored_at is null;
  end if;
  return new;
end $$;

drop trigger if exists products_flash_price_guard on public.products;
create trigger products_flash_price_guard
  after update of price on public.products
  for each row execute function public.flash_price_guard();

/* ================================ C. shop: sort, filters, just sold ================================ */

drop function if exists public.browse_products(bigint, uuid, numeric, numeric, integer, integer);

create or replace function public.browse_products (
  p_seed       bigint,
  p_category   uuid    default null,
  p_min        numeric default null,
  p_max        numeric default null,
  p_offset     integer default 0,
  p_limit      integer default 24,
  p_sort       text    default 'featured',   -- featured | newest | price_asc | price_desc
  p_sizes      text[]  default null,
  p_colors     text[]  default null,
  p_conditions text[]  default null
)
  returns jsonb
  language sql
  stable
  set search_path to 'public', 'extensions'
  as $function$
  with cfg as (
    select coalesce((select nullif(value, '')::int from app_settings where key = 'just_sold_days'), 7) as days
  ),
  base as (
    select p.id, p.price, p.created_at,
           1 - (row_number() over (order by p.created_at desc, p.id) - 1)::float8
                 / greatest(count(*) over () - 1, 1)                                   as newness,
           case when p.compare_at_price > p.price
                then round((p.compare_at_price - p.price) / p.compare_at_price * 100)
                else 0 end                                                              as off,
           count(*) over ()                                                             as total,
           exists (select 1 from product_variants v where v.product_id = p.id and v.is_active and v.stock > 0) as in_stock
      from public.products p, cfg
     where p.is_active
       and (p_category is null or p.category_id = p_category)
       and (p_min is null or p.price >= p_min)
       and (p_max is null or p.price <= p_max)
       and (p_conditions is null or p.condition = any (p_conditions))
       and (p_sizes is null or exists (select 1 from product_variants v
             where v.product_id = p.id and v.is_active and lower(v.size) in (select lower(x) from unnest(p_sizes) x)))
       and (p_colors is null or exists (select 1 from product_variants v
             where v.product_id = p.id and v.is_active and lower(v.color) in (select lower(x) from unnest(p_colors) x)))
       -- Sold-out items stay visible (as "Just sold") for a few days, then leave the shop.
       and (exists (select 1 from product_variants v where v.product_id = p.id and v.is_active and v.stock > 0)
            or p.sold_out_at > now() - make_interval(days => cfg.days))
  ),
  scored as (
    select id, total, in_stock, price, created_at,
           0.8 * ((hashtextextended(id::text, p_seed) & 2147483647) / 2147483648.0)
         + 0.2 * (0.6 * newness + 0.4 * least(off, 50) / 50.0)                           as score
      from base
  ),
  ranked as (
    select id, total,
           row_number() over (
             order by (not in_stock),
                      case when p_sort = 'price_asc'  then price end asc,
                      case when p_sort = 'price_desc' then price end desc,
                      case when p_sort = 'newest'     then created_at end desc,
                      score desc, id
           ) as rn
      from scored
  ),
  page as (
    select id, total, rn
      from ranked
     order by rn
    offset greatest(p_offset, 0)
     limit least(greatest(p_limit, 1), 60)
  )
  select jsonb_build_object(
    'total', coalesce((select max(total) from page), 0),
    'items', coalesce(jsonb_agg(
      (to_jsonb(p) || jsonb_build_object(
        'product_variants', (select coalesce(jsonb_agg(to_jsonb(v) order by v.id), '[]'::jsonb)
                               from public.product_variants v where v.product_id = p.id),
        'categories',       (select jsonb_build_object('name', c.name)
                               from public.categories c where c.id = p.category_id)
      )) order by pg.rn), '[]'::jsonb)
  )
  from page pg
  join public.products p on p.id = pg.id
$function$;

grant execute on function public.browse_products(bigint, uuid, numeric, numeric, integer, integer, text, text[], text[], text[])
  to public, anon, authenticated, service_role;

-- The sizes, colours and conditions that exist right now, so the filter panel only offers choices that find something.
create or replace function public.shop_filter_options(p_category uuid default null)
returns jsonb language sql stable set search_path = public as $$
  with live as (
    select p.id, p.condition from products p
     where p.is_active and (p_category is null or p.category_id = p_category)
       and exists (select 1 from product_variants v where v.product_id = p.id and v.is_active and v.stock > 0)
  ),
  v as (
    select pv.size, pv.color from product_variants pv join live on live.id = pv.product_id
     where pv.is_active and pv.stock > 0
  )
  select jsonb_build_object(
    'sizes',      coalesce((select jsonb_agg(s order by s) from (select distinct size s from v where coalesce(size, '') <> '') x), '[]'::jsonb),
    'colors',     coalesce((select jsonb_agg(c order by c) from (select distinct color c from v where coalesce(color, '') <> '') x), '[]'::jsonb),
    'conditions', coalesce((select jsonb_agg(c) from (select distinct condition c from live where condition is not null) x), '[]'::jsonb)
  )
$$;
grant execute on function public.shop_filter_options(uuid) to anon, authenticated;

/* ================================ D. returns ================================ */

create table if not exists public.return_requests (
  id          uuid primary key default gen_random_uuid(),
  order_id    uuid not null references public.orders (id) on delete cascade,
  user_id     uuid not null references auth.users (id) on delete cascade,
  item_ids    uuid[] not null default '{}',
  reason      text not null check (reason in ('wrong_item', 'damaged', 'not_as_described', 'wrong_size', 'changed_mind', 'other')),
  wants       text not null default 'refund' check (wants in ('refund', 'exchange')),
  details     text check (details is null or char_length(details) <= 1000),
  photos      text[] not null default '{}',
  status      text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'completed')),
  admin_note  text check (admin_note is null or char_length(admin_note) <= 1000),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  resolved_at timestamptz
);
create index if not exists return_requests_order_idx on public.return_requests (order_id);
create index if not exists return_requests_status_idx on public.return_requests (status, created_at desc);
create index if not exists return_requests_user_idx on public.return_requests (user_id, created_at desc);

alter table public.return_requests enable row level security;
drop policy if exists "returns own read" on public.return_requests;
create policy "returns own read" on public.return_requests for select
  using (user_id = (select auth.uid()) or (select public.staff_role()) in ('owner', 'manager', 'support'));
-- Customers file requests through request_return() only; staff answer them through resolve_return().
revoke all on public.return_requests from anon;
revoke insert, update, delete on public.return_requests from authenticated;

create or replace function public.request_return(
  p_order_id uuid, p_item_ids uuid[], p_reason text, p_wants text, p_details text, p_photos text[]
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_order orders;
  v_days int := coalesce((select nullif(value, '')::int from app_settings where key = 'return_window_days'), 3);
  v_delivered timestamptz;
  v_id uuid;
begin
  if auth.uid() is null then raise exception 'NOT_SIGNED_IN'; end if;
  select * into v_order from orders where id = p_order_id and user_id = auth.uid();
  if not found then raise exception 'NO_SUCH_ORDER'; end if;
  if v_order.status <> 'delivered' then raise exception 'NOT_DELIVERED'; end if;

  select max(created_at) into v_delivered from order_events where order_id = p_order_id and status = 'delivered';
  if coalesce(v_delivered, v_order.created_at) < now() - make_interval(days => v_days) then raise exception 'WINDOW_CLOSED'; end if;

  if exists (select 1 from return_requests where order_id = p_order_id and status in ('pending', 'approved')) then
    raise exception 'ALREADY_OPEN';
  end if;
  if coalesce(array_length(p_item_ids, 1), 0) = 0 then raise exception 'NO_ITEMS'; end if;
  if exists (select 1 from unnest(p_item_ids) i where not exists (select 1 from order_items oi where oi.id = i and oi.order_id = p_order_id)) then
    raise exception 'BAD_ITEMS';
  end if;

  insert into return_requests (order_id, user_id, item_ids, reason, wants, details, photos)
  values (p_order_id, auth.uid(), p_item_ids, p_reason, coalesce(p_wants, 'refund'),
          nullif(trim(coalesce(p_details, '')), ''), coalesce(p_photos, '{}'))
  returning id into v_id;
  return v_id;
end $$;
grant execute on function public.request_return(uuid, uuid[], text, text, text, text[]) to authenticated;
revoke execute on function public.request_return(uuid, uuid[], text, text, text, text[]) from anon;

create or replace function public.resolve_return(p_id uuid, p_status text, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  r return_requests;
  v_num bigint;
  v_title text;
  v_body text;
begin
  if coalesce(public.staff_role() not in ('owner', 'manager', 'support'), true) then raise exception 'NOT_ALLOWED'; end if;
  if p_status not in ('approved', 'rejected', 'completed') then raise exception 'BAD_STATUS'; end if;

  update return_requests
     set status = p_status, admin_note = nullif(trim(coalesce(p_note, '')), ''), updated_at = now(),
         resolved_at = case when p_status in ('rejected', 'completed') then now() else resolved_at end
   where id = p_id
   returning * into r;
  if not found then raise exception 'NO_SUCH_REQUEST'; end if;

  select order_number into v_num from orders where id = r.order_id;
  v_title := case p_status
    when 'approved'  then 'Return approved'
    when 'rejected'  then 'Return request update'
    else 'Return completed' end;
  v_body := case p_status
    when 'approved'  then 'Your request for order #' || v_num || ' was approved. We will contact you about the next step.'
    when 'rejected'  then 'We could not approve your request for order #' || v_num || '. Open the order to see why.'
    else 'Your return for order #' || v_num || ' is complete. Thank you for your patience.' end;

  perform public.enqueue_job('push.customer',
    jsonb_build_object('user_id', r.user_id, 'kind', 'return_update', 'ref', r.id::text || ':' || p_status,
                       'title', v_title, 'body', v_body, 'url', '/account/orders?tab=delivered', 'email', true),
    'return:' || r.id || ':' || p_status, now(), 5, false);
end $$;
grant execute on function public.resolve_return(uuid, text, text) to authenticated;
revoke execute on function public.resolve_return(uuid, text, text) from anon;

create or replace function public.count_open_returns()
returns integer language sql stable security definer set search_path = public as $$
  select case when public.staff_role() in ('owner', 'manager', 'support')
              then (select count(*)::int from return_requests where status = 'pending') else 0 end
$$;
grant execute on function public.count_open_returns() to authenticated;

/* ================================ E. back in stock ================================ */

create table if not exists public.stock_alerts (
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  product_id  uuid not null references public.products (id) on delete cascade,
  created_at  timestamptz not null default now(),
  notified_at timestamptz,
  primary key (user_id, product_id)
);
alter table public.stock_alerts enable row level security;
drop policy if exists "own stock alerts" on public.stock_alerts;
create policy "own stock alerts" on public.stock_alerts for all
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
revoke all on public.stock_alerts from anon;

-- Queues one "back in stock" message per waiting customer, once the item has stock again.
create or replace function public.plan_stock_alerts()
returns integer language plpgsql set search_path = public as $$
declare n integer;
begin
  with due as (
    update stock_alerts a set notified_at = now()
      from products p
     where p.id = a.product_id and a.notified_at is null and p.is_active
       and exists (select 1 from product_variants v where v.product_id = p.id and v.is_active and v.stock > 0)
    returning a.user_id, a.product_id, a.created_at, p.name
  )
  select count(public.enqueue_job('push.customer',
           jsonb_build_object('user_id', d.user_id, 'kind', 'stock_back', 'ref', d.product_id::text,
                              'first_item', d.name, 'title', 'Back in stock',
                              'body', left(d.name, 80) || ' is available again. Pieces like this go fast.',
                              'url', '/product/' || d.product_id, 'email', true),
           'stock_back:' || d.user_id || ':' || d.product_id || ':' || extract(epoch from d.created_at)::text,
           now(), 5, true))
    into n from due d;
  return coalesce(n, 0);
end $$;

/* ================================ F. flash sales: rotation ================================ */

-- Ends the current round and starts a new one.
--   * Prices from the last round go back to the owner's own prices.
--   * Picks the items: anything added since the last round comes first; the rest are shuffled, with items that
--     were in the last round slightly less likely to come straight back. If nothing new was added, the existing
--     items are simply reshuffled (and can repeat when there are few of them).
--   * Moves each picked item's price by a random -5.0% to +5.0%, so prices are never static. Prices below
--     N2,000 round to N10, others to N50, and the result always stays inside the -5%..+5% band.
--   * The price is the real price in the products table, so cart, checkout and Paystack all agree with what shoppers see.
create or replace function public.rotate_flash_sale(p_force boolean default false)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_enabled boolean := coalesce((select value from app_settings where key = 'flash_sale_enabled'), 'true') <> 'false';
  v_hours   numeric := greatest(0.25, least(72, coalesce((select nullif(value, '')::numeric from app_settings where key = 'flash_sale_hours'), 6)));
  v_size    integer := greatest(2, least(40, coalesce((select nullif(value, '')::int from app_settings where key = 'flash_sale_size'), 12)));
  v_prev    flash_sales;
  v_id      uuid;
  v_ids     uuid[] := '{}';
  r         record;
  v_pct     numeric;
  v_new     numeric;
  v_step    numeric;
begin
  if not pg_try_advisory_xact_lock(hashtext('looma_flash_rotate')) then return null; end if;

  if not p_force then
    select id into v_id from flash_sales where ends_at > now() order by ends_at desc limit 1;
    if v_id is not null then return v_id; end if;
  end if;

  perform set_config('looma.flash', 'on', true);

  -- 1. Put every unrestored price back (unless the owner has set a price by hand in the meantime).
  update products p set price = fi.base_price
    from flash_sale_items fi
   where fi.product_id = p.id and fi.restored_at is null and p.price is distinct from fi.base_price
     and (p.compare_at_price is null or p.compare_at_price > fi.base_price);
  update flash_sale_items set restored_at = now() where restored_at is null;
  update flash_sales set ends_at = least(ends_at, now()) where ends_at > now();

  if not v_enabled then return null; end if;

  select * into v_prev from flash_sales order by starts_at desc limit 1;

  insert into flash_sales (starts_at, ends_at)
  values (now(), now() + make_interval(secs => (v_hours * 3600)::int)) returning id into v_id;

  -- 2. Pick and re-price.
  for r in
    select p.id, p.price, p.compare_at_price
      from products p
     where p.is_active
       and exists (select 1 from product_variants v where v.product_id = p.id and v.is_active and v.stock > 0)
     order by (case when v_prev.id is not null and p.created_at > v_prev.starts_at then 2.0 else 0.0 end)
            + (case when v_prev.id is not null and p.id = any (v_prev.product_ids) then -0.35 else 0.0 end)
            + random() desc
     limit v_size
  loop
    v_pct  := round(((random() * 2 - 1) * 5)::numeric, 1);
    v_step := case when r.price < 2000 then 10 else 50 end;
    v_new  := round(r.price * (1 + v_pct / 100) / v_step) * v_step;
    v_new  := least(greatest(v_new, ceil(r.price * 0.95)), floor(r.price * 1.05));
    if v_new < 1 or (r.compare_at_price is not null and v_new >= r.compare_at_price) then v_new := r.price; end if;

    insert into flash_sale_items (sale_id, product_id, base_price, price, pct)
    values (v_id, r.id, r.price, v_new, round((v_new - r.price) / nullif(r.price, 0) * 100, 2));
    if v_new <> r.price then update products set price = v_new where id = r.id; end if;
    v_ids := v_ids || r.id;
  end loop;

  update flash_sales set product_ids = v_ids where id = v_id;
  return v_id;
end $$;
revoke all on function public.rotate_flash_sale(boolean) from public, anon, authenticated;

-- What the storefront asks for. Starts a round on the spot if none is running (so it works even if the timer job is off).
create or replace function public.get_flash_sale()
returns jsonb language plpgsql security definer set search_path = public as $$
declare s flash_sales;
begin
  select * into s from flash_sales where ends_at > now() order by ends_at desc limit 1;
  if not found and coalesce((select value from app_settings where key = 'flash_sale_enabled'), 'true') <> 'false' then
    perform public.rotate_flash_sale();
    select * into s from flash_sales where ends_at > now() order by ends_at desc limit 1;
  end if;
  if not found then return null; end if;
  return jsonb_build_object('id', s.id, 'starts_at', s.starts_at, 'ends_at', s.ends_at, 'product_ids', s.product_ids);
end $$;
grant execute on function public.get_flash_sale() to anon, authenticated;

create or replace function public.admin_rotate_flash_sale()
returns uuid language plpgsql security definer set search_path = public as $$
begin
  if not public.is_manager_up() then raise exception 'NOT_ALLOWED'; end if;
  return public.rotate_flash_sale(true);
end $$;
grant execute on function public.admin_rotate_flash_sale() to authenticated;

create or replace function public.admin_flash_sale_items()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_manager_up() then raise exception 'NOT_ALLOWED'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('product_id', fi.product_id, 'name', p.name, 'base_price', fi.base_price,
                                        'price', fi.price, 'pct', fi.pct) order by p.name)
      from flash_sale_items fi join products p on p.id = fi.product_id
     where fi.sale_id = (select id from flash_sales where ends_at > now() order by ends_at desc limit 1)), '[]'::jsonb);
end $$;
grant execute on function public.admin_flash_sale_items() to authenticated;

-- Checks every 10 minutes whether the round has ended (only does anything once it has). Skipped quietly where pg_cron is not installed.
do $$
begin
  perform cron.unschedule('looma-flash-rotate');
exception when others then null;
end $$;
do $$
begin
  perform cron.schedule('looma-flash-rotate', '*/10 * * * *', 'select public.rotate_flash_sale()');
exception when others then
  raise notice 'pg_cron is not available: flash rounds will start when a shopper opens the page after the timer ends.';
end $$;

/* ================================ G. segments and campaigns ================================ */

create or replace function public.segment_users(p_segment text)
returns setof uuid language sql stable security definer set search_path = public as $$
  select pr.id
    from profiles pr
   where not pr.is_admin and pr.deactivated_at is null
     and case p_segment
       when 'all'    then true
       when 'new'    then not exists (select 1 from orders o where o.user_id = pr.id and o.status not in ('cancelled', 'pending_payment'))
       when 'repeat' then (select count(*) from orders o where o.user_id = pr.id and o.status = 'delivered') >= 2
       when 'vip'    then coalesce((select sum(o.total) from orders o where o.user_id = pr.id and o.status = 'delivered'), 0)
                          >= coalesce((select nullif(value, '')::numeric from app_settings where key = 'vip_min_spend'), 50000)
       when 'cart'   then exists (select 1 from cart_items c where c.user_id = pr.id and c.variant_id is not null
                                   and c.updated_at < now() - interval '2 hours')
                          and not exists (select 1 from orders o where o.user_id = pr.id and o.status <> 'cancelled'
                                           and o.created_at > (select max(c.updated_at) from cart_items c where c.user_id = pr.id))
       when 'inactive' then greatest(coalesce(pr.last_seen_at, 'epoch'::timestamptz),
                                     coalesce((select max(o.created_at) from orders o where o.user_id = pr.id), 'epoch'::timestamptz))
                            < now() - interval '14 days'
       else false end
$$;
revoke all on function public.segment_users(text) from public, anon, authenticated;

create or replace function public.admin_segment_counts()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare s text; out jsonb := '{}'::jsonb;
begin
  if not public.is_manager_up() then raise exception 'NOT_ALLOWED'; end if;
  foreach s in array array['all', 'new', 'repeat', 'vip', 'cart', 'inactive'] loop
    out := out || jsonb_build_object(s, (select count(*) from public.segment_users(s)));
  end loop;
  return out;
end $$;
grant execute on function public.admin_segment_counts() to authenticated;

create table if not exists public.campaigns (
  id         uuid primary key default gen_random_uuid(),
  title      text not null check (char_length(title) between 1 and 60),
  body       text not null check (char_length(body) between 1 and 160),
  url        text not null default '/',
  segment    text not null,
  send_email boolean not null default false,
  recipients integer not null default 0,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
alter table public.campaigns enable row level security;
drop policy if exists "campaigns managers" on public.campaigns;
create policy "campaigns managers" on public.campaigns for select using ((select public.is_manager_up()));
revoke all on public.campaigns from anon;

-- Sends a message to one customer group. Customers who switched off offers and reminders are skipped when each job runs.
create or replace function public.send_campaign(p_title text, p_body text, p_url text, p_segment text, p_email boolean)
returns integer language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_n integer; v_link text := case when coalesce(p_url, '') like '/%' then p_url else '/' end;
begin
  if not public.is_manager_up() then raise exception 'NOT_ALLOWED'; end if;
  if p_segment not in ('all', 'new', 'repeat', 'vip', 'cart', 'inactive') then raise exception 'BAD_SEGMENT'; end if;

  insert into campaigns (title, body, url, segment, send_email) values (trim(p_title), trim(p_body), v_link, p_segment, coalesce(p_email, false))
  returning id into v_id;

  select count(public.enqueue_job('push.customer',
           jsonb_build_object('user_id', u, 'kind', 'campaign', 'ref', v_id::text, 'title', trim(p_title), 'body', trim(p_body),
                              'url', v_link, 'email', coalesce(p_email, false)),
           'campaign:' || v_id || ':' || u, now(), 5, true))
    into v_n from public.segment_users(p_segment) u;

  update campaigns set recipients = v_n where id = v_id;
  return v_n;
end $$;
grant execute on function public.send_campaign(text, text, text, text, boolean) to authenticated;

create or replace function public.admin_campaigns()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_manager_up() then raise exception 'NOT_ALLOWED'; end if;
  return coalesce((select jsonb_agg(to_jsonb(c) order by c.created_at desc) from (select * from campaigns order by created_at desc limit 30) c), '[]'::jsonb);
end $$;
grant execute on function public.admin_campaigns() to authenticated;

/* ================================ H. reports, inventory, exports ================================ */

create or replace function public.admin_reports(p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  f timestamptz := p_from::timestamptz;
  t timestamptz := (p_to + 1)::timestamptz;
  out jsonb;
begin
  if not public.is_manager_up() then raise exception 'NOT_ALLOWED'; end if;

  with sold as (
    select oi.name, oi.quantity, oi.unit_price, pv.product_id, pr.category_id, pc.cost_price
      from order_items oi
      join orders o on o.id = oi.order_id
      left join product_variants pv on pv.id = oi.variant_id
      left join products pr on pr.id = pv.product_id
      left join product_costs pc on pc.product_id = pr.id
     where o.created_at >= f and o.created_at < t and o.status not in ('cancelled', 'pending_payment')
  )
  select jsonb_build_object(
    'totals', jsonb_build_object(
      'orders',  (select count(*) from orders o where o.created_at >= f and o.created_at < t and o.status not in ('cancelled', 'pending_payment')),
      'revenue', coalesce((select sum(quantity * unit_price) from sold), 0),
      'cost',    coalesce((select sum(quantity * cost_price) from sold where cost_price is not null), 0),
      'items_without_cost', coalesce((select count(*) from sold where cost_price is null), 0)),
    'profit', coalesce((
      select jsonb_agg(x order by x.revenue desc) from (
        select coalesce(product_id::text, name) as key, max(name) as name, sum(quantity)::int as units,
               sum(quantity * unit_price) as revenue,
               sum(quantity * cost_price) filter (where cost_price is not null) as cost,
               bool_and(cost_price is not null) as has_cost
          from sold group by coalesce(product_id::text, name) order by sum(quantity * unit_price) desc limit 100) x), '[]'::jsonb),
    'by_category', coalesce((
      select jsonb_agg(x order by x.revenue desc) from (
        select coalesce(c.name, 'Other') as category, sum(s.quantity)::int as units, sum(s.quantity * s.unit_price) as revenue
          from sold s left join categories c on c.id = s.category_id group by coalesce(c.name, 'Other')) x), '[]'::jsonb),
    'riders', coalesce((
      select jsonb_agg(x order by x.delivered desc) from (
        select da.rider_name as name, max(da.rider_phone) as phone, max(da.dispatch_company) as company,
               count(*)::int as assigned,
               count(*) filter (where da.status = 'delivered')::int as delivered,
               count(*) filter (where da.status in ('failed', 'cancelled', 'reassigned'))::int as problems,
               round(avg(extract(epoch from (da.completed_at - da.created_at)) / 60) filter (where da.status = 'delivered'))::int as avg_minutes
          from delivery_assignments da where da.created_at >= f and da.created_at < t group by da.rider_name) x), '[]'::jsonb)
  ) into out;
  return out;
end $$;
grant execute on function public.admin_reports(date, date) to authenticated;

create or replace function public.admin_inventory()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare low int := coalesce((select nullif(value, '')::int from app_settings where key = 'low_stock_threshold'), 1);
begin
  if public.staff_role() is null then raise exception 'NOT_ALLOWED'; end if;
  return jsonb_build_object(
    'threshold', low,
    'low_stock', coalesce((
      select jsonb_agg(x order by x.stock, x.name) from (
        select p.id as product_id, p.name, v.color, v.size, v.stock
          from product_variants v join products p on p.id = v.product_id
         where p.is_active and v.is_active and v.stock > 0 and v.stock <= low limit 200) x), '[]'::jsonb),
    'sold_this_week', (select count(*) from products where sold_out_at > now() - interval '7 days'),
    'in_stock_items', (select count(*) from products p where p.is_active
                         and exists (select 1 from product_variants v where v.product_id = p.id and v.is_active and v.stock > 0)),
    'sold_archive', coalesce((
      select jsonb_agg(x order by x.sold_out_at desc) from (
        select p.id, p.name, p.price, p.images[1] as image, p.sold_out_at from products p
         where p.sold_out_at is not null order by p.sold_out_at desc limit 200) x), '[]'::jsonb));
end $$;
grant execute on function public.admin_inventory() to authenticated;

create or replace function public.admin_export_orders(p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_manager_up() then raise exception 'NOT_ALLOWED'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'order_number', o.order_number, 'date', o.created_at, 'customer', pr.full_name, 'phone', o.phone,
             'status', o.status, 'payment_method', o.payment_method, 'payment_status', o.payment_status,
             'subtotal', o.subtotal, 'delivery_fee', o.delivery_fee, 'discount', o.discount, 'total', o.total,
             'zone', o.delivery_zone,
             'items', (select string_agg(oi.quantity || ' x ' || oi.name, '; ') from order_items oi where oi.order_id = o.id))
           order by o.created_at)
      from orders o left join profiles pr on pr.id = o.user_id
     where o.created_at >= p_from::timestamptz and o.created_at < (p_to + 1)::timestamptz), '[]'::jsonb);
end $$;
grant execute on function public.admin_export_orders(date, date) to authenticated;

/* ================================ I. queue changes ================================ */

alter table public.push_log drop constraint if exists push_log_kind_check;
alter table public.push_log add constraint push_log_kind_check
  check (kind = any (array['cart_1', 'cart_2', 'inactive', 'promo', 'stock_back', 'campaign', 'return_update']));

create or replace function public.job_is_stale(p_kind text, p_payload jsonb)
returns boolean
language plpgsql
stable
set search_path = public
as $$
declare
  uid uuid := (p_payload ->> 'user_id')::uuid;
  ref text := p_payload ->> 'ref';
  last_change timestamptz;
  last_active timestamptz;
begin
  if p_kind <> 'push.customer' or uid is null then
    return false;
  end if;

  -- Messages the customer asked for (back in stock, return updates) do not depend on the offers switch.
  if p_payload ->> 'kind' in ('stock_back', 'return_update') then
    return false;
  end if;

  -- They have since switched off offers and reminders.
  if exists (select 1 from push_preferences pp where pp.user_id = uid and not pp.marketing) then
    return true;
  end if;

  case p_payload ->> 'kind'
    when 'cart_1', 'cart_2' then
      select max(c.updated_at) into last_change from cart_items c where c.user_id = uid and c.variant_id is not null;
      return last_change is null
          or last_change <> ref::timestamptz
          or exists (select 1 from orders o where o.user_id = uid and o.created_at > last_change and o.status <> 'cancelled');
    when 'inactive' then
      select greatest(coalesce(pr.last_seen_at, 'epoch'::timestamptz),
                      coalesce((select max(o.created_at) from orders o where o.user_id = uid), 'epoch'::timestamptz))
        into last_active from profiles pr where pr.id = uid;
      return last_active is null or last_active > ref::timestamptz;
    when 'promo' then
      return not exists (select 1 from promo_messages p where p.id = ref::uuid and p.status = 'sending');
    else
      return false;
  end case;
end $$;

create or replace function public.plan_all()
returns jsonb
language plpgsql
set search_path = public
as $$
declare
  s public.push_settings;
begin
  select * into s from push_settings where id = 1;
  if not found or not s.queue_enabled then
    return jsonb_build_object('enabled', false);
  end if;

  return jsonb_build_object(
    'enabled',   true,
    'reaped',    public.reap_expired_jobs(),
    'owner',     public.plan_owner_order_reminder(),
    'promos',    public.plan_due_promos(),
    'customers', public.plan_customer_reminders(),
    'stock',     public.plan_stock_alerts(),
    'purged',    public.purge_finished_jobs()
  );
end $$;

/* ================================ J. email log ================================ */

create table if not exists public.email_log (
  user_id uuid not null,
  kind    text not null,
  ref     text not null,
  sent_at timestamptz not null default now(),
  primary key (user_id, kind, ref)
);
alter table public.email_log enable row level security;   -- no policies: only the server (service role) touches it
revoke all on public.email_log from anon, authenticated;

/* ================================ K. browser permissions for the new tables ================================ */
-- Row-level security above decides WHICH rows; these grants decide whether the table can be touched at all.
grant select on public.return_requests to authenticated;
grant select, insert, update, delete on public.stock_alerts to authenticated;
grant select on public.flash_sales to anon, authenticated;
grant select on public.flash_sale_items to authenticated;
grant select, insert, update, delete on public.product_costs to authenticated;
grant select on public.campaigns to authenticated;
