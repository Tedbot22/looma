-- 20261218000000_returns_cycle.sql
-- The full return and refund cycle, with a staff member responsible for each return:
--
--   requested -> approved -> pickup arranged -> picked up -> received -> refund due -> completed          (refund)
--                                                                    \-> replacement being prepared -> replacement on its way -> completed   (exchange)
--   (a request can also be rejected, at the first step)
--
-- Every step is written to a timeline the customer sees in their order tracking, tells the customer by notification
-- and email, and tells the assigned staff member. Also here: the "returns_staff" role, the Paystack transaction ID on
-- orders (for a direct link to Paystack), helper functions to notify staff, and the owner's team performance report.
-- Safe to run twice.

/* ================================ role: returns_staff ================================ */

alter table public.profiles drop constraint if exists profiles_staff_role_check;
alter table public.profiles add constraint profiles_staff_role_check
  check (staff_role is null or staff_role in ('owner', 'manager', 'packer', 'customer_service', 'returns_staff'));

create or replace function public.set_staff_role(p_email text, p_role text)
returns void language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if not public.is_owner() then raise exception 'NOT_OWNER'; end if;
  if p_role is not null and p_role not in ('owner', 'manager', 'packer', 'customer_service', 'returns_staff') then raise exception 'BAD_ROLE'; end if;
  select id into v_id from auth.users where lower(email) = lower(trim(p_email));
  if v_id is null then raise exception 'NO_SUCH_USER'; end if;
  if v_id = auth.uid() then raise exception 'CANNOT_CHANGE_SELF'; end if;
  update profiles set is_admin = (p_role is not null), staff_role = p_role where id = v_id;
  if not found then raise exception 'NO_SUCH_USER'; end if;
end $$;

-- Owners, managers and returns staff can act on returns.
create or replace function public.is_returns_staff()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.staff_role() in ('owner', 'manager', 'returns_staff'), false)
$$;

/* ================================ Paystack link ================================ */

-- Paystack's own number for the payment, saved when the payment is verified. It makes the link into the
-- Paystack dashboard exact. Orders paid before this was added only have the reference (the page shows a copy button).
alter table public.orders add column if not exists paystack_transaction_id bigint;

/* ================================ the return itself ================================ */

alter table public.return_requests drop constraint if exists return_requests_status_check;
alter table public.return_requests add constraint return_requests_status_check
  check (status in ('pending', 'approved', 'pickup_assigned', 'picked_up', 'received', 'refund_due',
                    'replacement_assigned', 'replacement_out', 'completed', 'rejected'));

alter table public.return_requests add column if not exists assigned_to uuid references auth.users (id) on delete set null;
alter table public.return_requests add column if not exists assigned_at timestamptz;
alter table public.return_requests add column if not exists resolution text check (resolution is null or resolution in ('refund', 'exchange'));
alter table public.return_requests add column if not exists refund_amount numeric(12, 2) check (refund_amount is null or refund_amount >= 0);
alter table public.return_requests add column if not exists refund_note text check (refund_note is null or char_length(refund_note) <= 500);
alter table public.return_requests add column if not exists refunded_at timestamptz;
alter table public.return_requests add column if not exists received_at timestamptz;
alter table public.return_requests add column if not exists last_stage_at timestamptz not null default now();
create index if not exists return_requests_assignee_idx on public.return_requests (assigned_to, status);

drop policy if exists "returns own read" on public.return_requests;
create policy "returns own read" on public.return_requests for select
  using (user_id = (select auth.uid()) or (select public.staff_role()) in ('owner', 'manager', 'customer_service', 'returns_staff'));

-- Who carries the parcel: the pickup from the customer, and the replacement going back out.
create table if not exists public.return_legs (
  id          uuid primary key default gen_random_uuid(),
  return_id   uuid not null references public.return_requests (id) on delete cascade,
  kind        text not null check (kind in ('pickup', 'replacement')),
  rider_name  text not null check (char_length(rider_name) between 1 and 80),
  rider_phone text check (rider_phone is null or char_length(rider_phone) <= 30),
  company     text check (company is null or char_length(company) <= 80),
  status      text not null default 'assigned' check (status in ('assigned', 'done', 'failed')),
  assigned_by uuid default auth.uid(),
  created_at  timestamptz not null default now(),
  done_at     timestamptz
);
create index if not exists return_legs_return_idx on public.return_legs (return_id, created_at);

-- The timeline. Customers see the steps that are not internal (shown beside their order's tracking).
create table if not exists public.return_events (
  id         uuid primary key default gen_random_uuid(),
  return_id  uuid not null references public.return_requests (id) on delete cascade,
  order_id   uuid not null references public.orders (id) on delete cascade,
  stage      text not null,
  note       text check (note is null or char_length(note) <= 1000),
  actor      uuid,
  internal   boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists return_events_order_idx on public.return_events (order_id, created_at);
create index if not exists return_events_return_idx on public.return_events (return_id, created_at);

alter table public.return_legs enable row level security;
alter table public.return_events enable row level security;
drop policy if exists "legs staff read" on public.return_legs;
create policy "legs staff read" on public.return_legs for select
  using ((select public.staff_role()) in ('owner', 'manager', 'customer_service', 'returns_staff'));
drop policy if exists "events read" on public.return_events;
create policy "events read" on public.return_events for select using (
  (select public.staff_role()) in ('owner', 'manager', 'customer_service', 'returns_staff')
  or (not internal and exists (select 1 from public.return_requests r where r.id = return_id and r.user_id = (select auth.uid()))));
revoke all on public.return_legs, public.return_events from anon;
grant select on public.return_legs, public.return_events to authenticated;

/* ================================ telling people ================================ */

create or replace function public._push_staff(p_user uuid, p_title text, p_body text, p_url text, p_ref text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_user is null then return; end if;
  perform public.enqueue_job('push.staff',
    jsonb_build_object('user_id', p_user, 'title', p_title, 'body', p_body, 'url', p_url, 'ref', p_ref),
    'staff:' || p_ref || ':' || p_user, now(), 3, false);
end $$;
revoke all on function public._push_staff(uuid, text, text, text, text) from public, anon, authenticated;

create or replace function public._push_managers(p_title text, p_body text, p_url text, p_ref text)
returns void language plpgsql security definer set search_path = public as $$
declare m uuid;
begin
  for m in select id from profiles where is_admin and coalesce(staff_role, 'owner') in ('owner', 'manager') loop
    perform public._push_staff(m, p_title, p_body, p_url, p_ref);
  end loop;
end $$;
revoke all on function public._push_managers(text, text, text, text) from public, anon, authenticated;

-- The message a customer gets (notification and email) at each step.
create or replace function public._tell_customer_return(r public.return_requests, p_stage text, p_rider text, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_num bigint;
  v_title text;
  v_body text;
begin
  select order_number into v_num from orders where id = r.order_id;
  case p_stage
    when 'approved' then
      v_title := 'Return approved'; v_body := 'We approved your request for order #' || v_num || '. We will arrange a pickup and tell you who is coming.';
    when 'pickup_assigned' then
      v_title := 'Pickup arranged'; v_body := coalesce(nullif(p_rider, ''), 'A rider') || ' will collect the item for order #' || v_num || '. Please keep it ready, with its tags if you still have them.';
    when 'picked_up' then
      v_title := 'Item collected'; v_body := 'We have collected the item from order #' || v_num || '. We will check it as soon as it reaches us.';
    when 'received' then
      v_title := 'Item received'; v_body := 'The item from order #' || v_num || ' has reached us and is being checked.';
    when 'refund_due' then
      v_title := 'Refund on the way'; v_body := 'We are sending your refund for order #' || v_num || '. It can take a few business days to show in your account.';
    when 'replacement_assigned' then
      v_title := 'Replacement being prepared'; v_body := 'We are getting your replacement ready for order #' || v_num || '.';
    when 'replacement_out' then
      v_title := 'Replacement on its way'; v_body := coalesce(nullif(p_rider, ''), 'A rider') || ' is bringing your replacement for order #' || v_num || '.';
    when 'completed' then
      v_title := case r.resolution when 'exchange' then 'Exchange complete' else 'Refund sent' end;
      v_body := case r.resolution
        when 'exchange' then 'Your exchange for order #' || v_num || ' is complete. Thank you for your patience.'
        else 'Your refund of N' || to_char(coalesce(r.refund_amount, 0), 'FM999,999,990') || ' for order #' || v_num || ' has been sent. It can take a few business days to show in your account.' end;
    when 'rejected' then
      v_title := 'Return request update';
      v_body := 'We could not approve your request for order #' || v_num || '.' || case when coalesce(p_reason, '') <> '' then ' ' || left(p_reason, 300) else '' end;
    else return;
  end case;

  perform public.enqueue_job('push.customer',
    jsonb_build_object('user_id', r.user_id, 'kind', 'return_update', 'ref', r.id::text || ':' || p_stage,
                       'title', v_title, 'body', v_body, 'url', '/order/' || r.order_id, 'email', true),
    'return:' || r.id || ':' || p_stage, now(), 5, false);
end $$;
revoke all on function public._tell_customer_return(public.return_requests, text, text, text) from public, anon, authenticated;

/* ================================ who is responsible ================================ */

-- The returns staff member with the fewest open returns. Null when there is no returns staff yet.
create or replace function public._pick_returns_staff()
returns uuid language sql stable security definer set search_path = public as $$
  select p.id from profiles p
   where p.is_admin and p.staff_role = 'returns_staff'
   order by (select count(*) from return_requests r where r.assigned_to = p.id and r.status not in ('completed', 'rejected')),
            (select max(r.assigned_at) from return_requests r where r.assigned_to = p.id) nulls first, random()
   limit 1
$$;
revoke all on function public._pick_returns_staff() from public, anon, authenticated;

create or replace function public.request_return(
  p_order_id uuid, p_item_ids uuid[], p_reason text, p_wants text, p_details text, p_photos text[]
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_order orders;
  v_days int := coalesce((select nullif(value, '')::int from app_settings where key = 'return_window_days'), 3);
  v_delivered timestamptz;
  v_id uuid;
  v_staff uuid;
begin
  if auth.uid() is null then raise exception 'NOT_SIGNED_IN'; end if;
  select * into v_order from orders where id = p_order_id and user_id = auth.uid();
  if not found then raise exception 'NO_SUCH_ORDER'; end if;
  if v_order.status <> 'delivered' then raise exception 'NOT_DELIVERED'; end if;

  select max(created_at) into v_delivered from order_events where order_id = p_order_id and status = 'delivered';
  if coalesce(v_delivered, v_order.created_at) < now() - make_interval(days => v_days) then raise exception 'WINDOW_CLOSED'; end if;

  if exists (select 1 from return_requests where order_id = p_order_id and status not in ('completed', 'rejected')) then
    raise exception 'ALREADY_OPEN';
  end if;
  if coalesce(array_length(p_item_ids, 1), 0) = 0 then raise exception 'NO_ITEMS'; end if;
  if exists (select 1 from unnest(p_item_ids) i where not exists (select 1 from order_items oi where oi.id = i and oi.order_id = p_order_id)) then
    raise exception 'BAD_ITEMS';
  end if;

  v_staff := public._pick_returns_staff();
  insert into return_requests (order_id, user_id, item_ids, reason, wants, details, photos, assigned_to, assigned_at)
  values (p_order_id, auth.uid(), p_item_ids, p_reason, coalesce(p_wants, 'refund'),
          nullif(trim(coalesce(p_details, '')), ''), coalesce(p_photos, '{}'), v_staff, case when v_staff is null then null else now() end)
  returning id into v_id;

  insert into return_events (return_id, order_id, stage, actor) values (v_id, p_order_id, 'pending', auth.uid());
  if v_staff is not null then
    perform public._push_staff(v_staff, 'New return request', 'Order #' || v_order.order_number || ' needs your review.', '/admin/returns', 'return-new-' || v_id);
  else
    perform public._push_managers('Return request, nobody assigned', 'Order #' || v_order.order_number || ' has no returns staff yet.', '/admin/returns', 'return-new-' || v_id);
  end if;
  return v_id;
end $$;

-- The owner or a manager hands a return to someone else.
create or replace function public.assign_return(p_id uuid, p_staff uuid)
returns void language plpgsql security definer set search_path = public as $$
declare r return_requests; v_num bigint;
begin
  if not public.is_manager_up() then raise exception 'NOT_ALLOWED'; end if;
  if not exists (select 1 from profiles where id = p_staff and is_admin and coalesce(staff_role, 'owner') in ('returns_staff', 'manager', 'owner')) then
    raise exception 'NOT_RETURNS_STAFF';
  end if;
  update return_requests set assigned_to = p_staff, assigned_at = now() where id = p_id returning * into r;
  if not found then raise exception 'NO_SUCH_REQUEST'; end if;
  insert into return_events (return_id, order_id, stage, internal, actor) values (r.id, r.order_id, 'assigned', true, auth.uid());
  select order_number into v_num from orders where id = r.order_id;
  perform public._push_staff(p_staff, 'Return assigned to you', 'Order #' || v_num || ' was handed to you.', '/admin/returns', 'return-assign-' || r.id || '-' || extract(epoch from now())::bigint);
end $$;
grant execute on function public.assign_return(uuid, uuid) to authenticated;
revoke execute on function public.assign_return(uuid, uuid) from anon;

/* ================================ moving a return along ================================ */

-- One function for every step, so the rules are in one place:
--   pending -> approved | rejected            approved -> pickup_assigned (rider)       pickup_assigned -> picked_up
--   picked_up -> received                    received -> refund_due | replacement_assigned
--   refund_due -> completed (amount)         replacement_assigned -> replacement_out (rider)   replacement_out -> completed
-- p_data can carry: rider_name, rider_phone, company, refund_amount, refund_note.
-- Only the assigned returns staff member (or an owner or manager) can do this.
create or replace function public.advance_return(p_id uuid, p_to text, p_note text default null, p_data jsonb default '{}'::jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare
  r return_requests;
  v_rider text := nullif(trim(coalesce(p_data ->> 'rider_name', '')), '');
  v_amount numeric := nullif(p_data ->> 'refund_amount', '')::numeric;
  v_note text := nullif(trim(coalesce(p_note, '')), '');
  v_ok boolean;
begin
  if not public.is_returns_staff() then raise exception 'NOT_ALLOWED'; end if;
  select * into r from return_requests where id = p_id for update;
  if not found then raise exception 'NO_SUCH_REQUEST'; end if;
  if public.staff_role() = 'returns_staff' and r.assigned_to is distinct from auth.uid() then raise exception 'NOT_YOUR_RETURN'; end if;

  v_ok := case r.status
    when 'pending'              then p_to in ('approved', 'rejected')
    when 'approved'             then p_to = 'pickup_assigned'
    when 'pickup_assigned'      then p_to in ('picked_up', 'pickup_assigned')   -- same step again = a different rider
    when 'picked_up'            then p_to = 'received'
    when 'received'             then p_to in ('refund_due', 'replacement_assigned')
    when 'refund_due'           then p_to = 'completed'
    when 'replacement_assigned' then p_to = 'replacement_out'
    when 'replacement_out'      then p_to in ('completed', 'replacement_out')
    else false end;
  if not v_ok then raise exception 'BAD_STEP'; end if;
  if p_to in ('pickup_assigned', 'replacement_out') and v_rider is null then raise exception 'RIDER_REQUIRED'; end if;
  if p_to = 'completed' and r.status = 'refund_due' and coalesce(v_amount, 0) <= 0 then raise exception 'AMOUNT_REQUIRED'; end if;
  if p_to = 'rejected' and v_note is null then raise exception 'REASON_REQUIRED'; end if;

  -- legs: who is carrying the parcel
  if p_to = 'pickup_assigned' then
    update return_legs set status = 'failed', done_at = now() where return_id = r.id and kind = 'pickup' and status = 'assigned';
    insert into return_legs (return_id, kind, rider_name, rider_phone, company)
    values (r.id, 'pickup', v_rider, nullif(trim(coalesce(p_data ->> 'rider_phone', '')), ''), nullif(trim(coalesce(p_data ->> 'company', '')), ''));
  elsif p_to = 'replacement_out' then
    update return_legs set status = 'failed', done_at = now() where return_id = r.id and kind = 'replacement' and status = 'assigned';
    insert into return_legs (return_id, kind, rider_name, rider_phone, company)
    values (r.id, 'replacement', v_rider, nullif(trim(coalesce(p_data ->> 'rider_phone', '')), ''), nullif(trim(coalesce(p_data ->> 'company', '')), ''));
  elsif p_to = 'picked_up' then
    update return_legs set status = 'done', done_at = now() where return_id = r.id and kind = 'pickup' and status = 'assigned';
  elsif p_to = 'completed' and r.status = 'replacement_out' then
    update return_legs set status = 'done', done_at = now() where return_id = r.id and kind = 'replacement' and status = 'assigned';
  end if;

  update return_requests set
      status = p_to,
      last_stage_at = now(),
      resolution = case when p_to = 'refund_due' then 'refund' when p_to = 'replacement_assigned' then 'exchange' else resolution end,
      received_at = case when p_to = 'received' then now() else received_at end,
      refund_amount = case when p_to = 'completed' and r.status = 'refund_due' then v_amount else refund_amount end,
      refund_note = case when p_to = 'completed' and r.status = 'refund_due' then left(nullif(trim(coalesce(p_data ->> 'refund_note', '')), ''), 500) else refund_note end,
      refunded_at = case when p_to = 'completed' and r.status = 'refund_due' then now() else refunded_at end,
      admin_note = case when p_to = 'rejected' then v_note else admin_note end,
      resolved_at = case when p_to in ('completed', 'rejected') then now() else resolved_at end,
      updated_at = now()
    where id = r.id returning * into r;

  -- a repeated "pickup assigned" or "replacement out" (new rider) is not a new customer-facing stage
  insert into return_events (return_id, order_id, stage, note, actor)
  values (r.id, r.order_id, p_to, case when p_to = 'rejected' then v_note else coalesce(v_rider, v_note) end, auth.uid());

  perform public._tell_customer_return(r, p_to, v_rider, v_note);

  -- someone other than the assigned staff moved it (a manager): tell the assigned staff
  if r.assigned_to is not null and r.assigned_to is distinct from auth.uid() then
    perform public._push_staff(r.assigned_to, 'Return updated', 'A manager moved a return you handle to "' || replace(p_to, '_', ' ') || '".', '/admin/returns',
                               'return-moved-' || r.id || '-' || p_to);
  end if;
end $$;
grant execute on function public.advance_return(uuid, text, text, jsonb) to authenticated;
revoke execute on function public.advance_return(uuid, text, text, jsonb) from anon;

drop function if exists public.resolve_return(uuid, text, text);

create or replace function public.count_open_returns()
returns integer language sql stable security definer set search_path = public as $$
  select case public.staff_role()
    when 'returns_staff' then (select count(*)::int from return_requests where status not in ('completed', 'rejected') and assigned_to = auth.uid())
    when 'owner' then (select count(*)::int from return_requests where status = 'pending')
    when 'manager' then (select count(*)::int from return_requests where status = 'pending')
    when 'customer_service' then 0
    else 0 end
$$;

/* ================================ the owner's view of the team ================================ */

-- What each staff member has done in a period, and what is open now. Times are measured from when the task was
-- handed to them: first reply for chats, first decision for returns, and the full time to finish a return.
create or replace function public.admin_team_performance(p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  f timestamptz := p_from::timestamptz;
  t timestamptz := (p_to + 1)::timestamptz;
begin
  if not public.is_manager_up() then raise exception 'NOT_ALLOWED'; end if;
  return jsonb_build_object(
    'unassigned', jsonb_build_object(
      'returns', (select count(*) from return_requests where assigned_to is null and status not in ('completed', 'rejected')),
      'chats',   (select count(*) from support_conversations where status = 'escalated' and agent_id is null)),
    'staff', coalesce((
      select jsonb_agg(x order by x.role, x.name) from (
        select p.id, coalesce(nullif(trim(p.full_name), ''), u.email) as name, coalesce(p.staff_role, 'owner') as role,
               (ap.last_seen_at > now() - interval '90 seconds' and ap.available) as online,
               -- chats
               (select count(*) from support_conversations c where c.agent_id = p.id and c.status = 'escalated') as chats_open,
               (select count(*) from support_conversations c where c.agent_id = p.id and c.status = 'resolved' and c.resolved_at >= f and c.resolved_at < t) as chats_resolved,
               (select round(avg(extract(epoch from (fm.first_reply - c.assigned_at)) / 60))::int
                  from support_conversations c
                  join lateral (select min(m.created_at) as first_reply from support_messages m
                                 where m.conversation_id = c.id and m.role = 'agent' and m.sender_id = p.id and m.created_at >= c.assigned_at) fm on fm.first_reply is not null
                 where c.agent_id = p.id and c.assigned_at >= f and c.assigned_at < t) as chat_first_reply_min,
               (select count(*) from support_messages m where m.sender_id = p.id and m.role = 'agent' and m.created_at >= f and m.created_at < t) as messages_sent,
               -- returns
               (select count(*) from return_requests r where r.assigned_to = p.id and r.status not in ('completed', 'rejected')) as returns_open,
               (select count(*) from return_requests r where r.assigned_to = p.id and r.status not in ('completed', 'rejected') and r.last_stage_at < now() - interval '48 hours') as returns_stuck,
               (select count(*) from return_requests r where r.assigned_to = p.id and r.status in ('completed', 'rejected') and r.resolved_at >= f and r.resolved_at < t) as returns_closed,
               (select round(avg(extract(epoch from (r.resolved_at - r.created_at)) / 3600)::numeric, 1)
                  from return_requests r where r.assigned_to = p.id and r.status = 'completed' and r.resolved_at >= f and r.resolved_at < t) as return_hours_to_finish,
               (select round(avg(extract(epoch from (e.first_action - coalesce(r.assigned_at, r.created_at))) / 60))::int
                  from return_requests r
                  join lateral (select min(e2.created_at) as first_action from return_events e2
                                 where e2.return_id = r.id and e2.stage in ('approved', 'rejected') and e2.actor = p.id) e on e.first_action is not null
                 where r.assigned_to = p.id and r.created_at >= f and r.created_at < t) as return_first_decision_min
          from profiles p
          join auth.users u on u.id = p.id
          left join agent_presence ap on ap.user_id = p.id
         where p.is_admin and coalesce(p.staff_role, 'owner') in ('customer_service', 'returns_staff', 'manager')) x), '[]'::jsonb));
end $$;
grant execute on function public.admin_team_performance(date, date) to authenticated;

-- Open work, so the owner can hand it to someone else.
create or replace function public.admin_open_tasks()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_manager_up() then raise exception 'NOT_ALLOWED'; end if;
  return jsonb_build_object(
    'returns', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'order_number', o.order_number, 'status', r.status, 'assigned_to', r.assigned_to,
                                                              'since', r.last_stage_at, 'customer', pr.full_name) order by r.last_stage_at)
                           from return_requests r join orders o on o.id = r.order_id left join profiles pr on pr.id = r.user_id
                          where r.status not in ('completed', 'rejected')), '[]'::jsonb),
    'chats', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'agent_id', c.agent_id, 'since', c.last_message_at, 'customer', pr.full_name, 'summary', left(c.summary, 140))
                                        order by c.last_message_at)
                         from support_conversations c left join profiles pr on pr.id = c.user_id where c.status = 'escalated'), '[]'::jsonb));
end $$;
grant execute on function public.admin_open_tasks() to authenticated;

-- A manager hands a chat to an agent.
create or replace function public.assign_support_chat(p_id uuid, p_agent uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_manager_up() then raise exception 'NOT_ALLOWED'; end if;
  if not exists (select 1 from profiles where id = p_agent and is_admin and coalesce(staff_role, 'owner') in ('customer_service', 'manager', 'owner')) then
    raise exception 'NOT_AN_AGENT';
  end if;
  update support_conversations set agent_id = p_agent, assigned_at = now() where id = p_id and status = 'escalated';
  if not found then raise exception 'CHAT_CLOSED'; end if;
  perform public._push_staff(p_agent, 'Chat assigned to you', 'A customer is waiting for you in Customer service.', '/admin/service', 'chat-assign-' || p_id || '-' || extract(epoch from now())::bigint);
end $$;
grant execute on function public.assign_support_chat(uuid, uuid) to authenticated;
revoke execute on function public.assign_support_chat(uuid, uuid) from anon;
