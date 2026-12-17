-- 20261217000000_customer_service.sql
-- Live customer service: a "customer_service" staff role, agents who are online, chats that get assigned to an
-- agent (a session both sides can type into), and the queue counts the panel shows. Safe to run twice.
--
-- The staff role called "support" (added in the last round) is renamed "customer_service", so there is only one.

/* ============================ role: customer_service ============================ */

alter table public.profiles drop constraint if exists profiles_staff_role_check;
update public.profiles set staff_role = 'customer_service' where staff_role = 'support';
alter table public.profiles add constraint profiles_staff_role_check
  check (staff_role is null or staff_role in ('owner', 'manager', 'packer', 'customer_service'));

create or replace function public.is_service_staff()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.staff_role() in ('owner', 'manager', 'customer_service'), false)
$$;

create or replace function public.set_staff_role(p_email text, p_role text)
returns void language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if not public.is_owner() then raise exception 'NOT_OWNER'; end if;
  if p_role is not null and p_role not in ('owner', 'manager', 'packer', 'customer_service') then raise exception 'BAD_ROLE'; end if;
  select id into v_id from auth.users where lower(email) = lower(trim(p_email));
  if v_id is null then raise exception 'NO_SUCH_USER'; end if;
  if v_id = auth.uid() then raise exception 'CANNOT_CHANGE_SELF'; end if;
  update profiles set is_admin = (p_role is not null), staff_role = p_role where id = v_id;
  if not found then raise exception 'NO_SUCH_USER'; end if;
end $$;

-- Returns were answered by the old "support" role; customer service takes that over.
drop policy if exists "returns own read" on public.return_requests;
create policy "returns own read" on public.return_requests for select
  using (user_id = (select auth.uid()) or (select public.staff_role()) in ('owner', 'manager', 'customer_service'));

create or replace function public.count_open_returns()
returns integer language sql stable security definer set search_path = public as $$
  select case when public.staff_role() in ('owner', 'manager', 'customer_service')
              then (select count(*)::int from return_requests where status = 'pending') else 0 end
$$;

create or replace function public.resolve_return(p_id uuid, p_status text, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  r return_requests;
  v_num bigint;
  v_title text;
  v_body text;
begin
  if coalesce(public.staff_role() not in ('owner', 'manager', 'customer_service'), true) then raise exception 'NOT_ALLOWED'; end if;
  if p_status not in ('approved', 'rejected', 'completed') then raise exception 'BAD_STATUS'; end if;

  update return_requests
     set status = p_status, admin_note = nullif(trim(coalesce(p_note, '')), ''), updated_at = now(),
         resolved_at = case when p_status in ('rejected', 'completed') then now() else resolved_at end
   where id = p_id
   returning * into r;
  if not found then raise exception 'NO_SUCH_REQUEST'; end if;

  select order_number into v_num from orders where id = r.order_id;
  v_title := case p_status when 'approved' then 'Return approved' when 'rejected' then 'Return request update' else 'Return completed' end;
  v_body := case p_status
    when 'approved' then 'Your request for order #' || v_num || ' was approved. We will contact you about the next step.'
    when 'rejected' then 'We could not approve your request for order #' || v_num || '. Open the order to see why.'
    else 'Your return for order #' || v_num || ' is complete. Thank you for your patience.' end;

  perform public.enqueue_job('push.customer',
    jsonb_build_object('user_id', r.user_id, 'kind', 'return_update', 'ref', r.id::text || ':' || p_status,
                       'title', v_title, 'body', v_body, 'url', '/account/orders?tab=delivered', 'email', true),
    'return:' || r.id || ':' || p_status, now(), 5, false);
end $$;

/* ============================ chats: agent, sender ============================ */

alter table public.support_conversations add column if not exists agent_id uuid references auth.users (id) on delete set null;
alter table public.support_conversations add column if not exists assigned_at timestamptz;
create index if not exists support_conversations_queue_idx on public.support_conversations (status, agent_id);

alter table public.support_messages add column if not exists sender_id uuid;
alter table public.support_messages add column if not exists sender_name text;
alter table public.support_messages drop constraint if exists support_messages_role_check;
alter table public.support_messages add constraint support_messages_role_check check (role in ('user', 'assistant', 'agent'));

-- Only people who work chats (owner, manager, customer service) read them, not every staff member.
drop policy if exists "owner reads chats" on public.support_conversations;
create policy "owner reads chats" on public.support_conversations for select using ((select public.is_service_staff()));
drop policy if exists "owner resolves chats" on public.support_conversations;
create policy "owner resolves chats" on public.support_conversations for update
  using ((select public.is_service_staff())) with check ((select public.is_service_staff()));
drop policy if exists "owner reads chat messages" on public.support_messages;
create policy "owner reads chat messages" on public.support_messages for select using ((select public.is_service_staff()));

/* ============================ agents who are online ============================ */

create table if not exists public.agent_presence (
  user_id      uuid primary key references auth.users (id) on delete cascade,
  available    boolean not null default true,
  last_seen_at timestamptz not null default now()
);
alter table public.agent_presence enable row level security;
drop policy if exists "presence read" on public.agent_presence;
create policy "presence read" on public.agent_presence for select using ((select public.is_service_staff()));
revoke all on public.agent_presence from anon;
grant select on public.agent_presence to authenticated;

-- The panel calls this every 30 seconds while it is open. An agent counts as online for 90 seconds after the last call.
create or replace function public.agent_heartbeat(p_available boolean default true)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_service_staff() then raise exception 'NOT_ALLOWED'; end if;
  insert into agent_presence (user_id, available, last_seen_at) values (auth.uid(), coalesce(p_available, true), now())
  on conflict (user_id) do update set available = excluded.available, last_seen_at = now();
end $$;
grant execute on function public.agent_heartbeat(boolean) to authenticated;
revoke execute on function public.agent_heartbeat(boolean) from anon;

/* ============================ routing a chat to an agent ============================ */

-- Picks the customer-service agent who is online and has the fewest open chats (ties: the one who has waited
-- longest since their last chat) and gives them the conversation. Returns null when nobody is online: the chat
-- then waits in the queue until someone takes it. Called by the support-chat function when a customer asks for a person.
create or replace function public.assign_support_agent(p_conversation uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_agent uuid;
begin
  select ap.user_id into v_agent
    from agent_presence ap
    join profiles p on p.id = ap.user_id
   where p.is_admin and p.staff_role = 'customer_service'
     and ap.available and ap.last_seen_at > now() - interval '90 seconds'
   order by (select count(*) from support_conversations c where c.agent_id = ap.user_id and c.status = 'escalated'),
            (select max(c.assigned_at) from support_conversations c where c.agent_id = ap.user_id) nulls first,
            random()
   limit 1;
  if v_agent is null then return null; end if;

  update support_conversations set agent_id = v_agent, assigned_at = now()
   where id = p_conversation and status = 'escalated' and agent_id is null;
  if not found then return null; end if;
  return v_agent;
end $$;
revoke all on function public.assign_support_agent(uuid) from public, anon, authenticated;
grant execute on function public.assign_support_agent(uuid) to service_role;

-- An agent takes a waiting chat. Allowed when it has no agent, it is already theirs, its agent has been offline for
-- 3 minutes, or the caller is an owner or manager (who can step in on any chat).
create or replace function public.claim_support_chat(p_id uuid)
returns boolean language plpgsql security definer set search_path = public as $$
declare v_name text;
begin
  if not public.is_service_staff() then raise exception 'NOT_ALLOWED'; end if;
  update support_conversations c set agent_id = auth.uid(), assigned_at = now()
   where c.id = p_id and c.status = 'escalated'
     and (c.agent_id is null or c.agent_id = auth.uid() or public.is_manager_up()
          or not exists (select 1 from agent_presence ap where ap.user_id = c.agent_id and ap.last_seen_at > now() - interval '3 minutes'));
  if not found then return false; end if;

  select coalesce(nullif(split_part(trim(full_name), ' ', 1), ''), 'An agent') into v_name from profiles where id = auth.uid();
  insert into support_messages (conversation_id, role, content) values (p_id, 'assistant', v_name || ' from customer care has joined the chat.');
  update support_conversations set last_message_at = now() where id = p_id;
  return true;
end $$;
grant execute on function public.claim_support_chat(uuid) to authenticated;
revoke execute on function public.claim_support_chat(uuid) from anon;

create or replace function public.release_support_chat(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_service_staff() then raise exception 'NOT_ALLOWED'; end if;
  update support_conversations set agent_id = null, assigned_at = null
   where id = p_id and status = 'escalated' and (agent_id = auth.uid() or public.is_manager_up());
end $$;
grant execute on function public.release_support_chat(uuid) to authenticated;
revoke execute on function public.release_support_chat(uuid) from anon;

-- The agent's reply. Only the agent who has the chat (or an owner or manager) can write into it.
create or replace function public.send_agent_message(p_id uuid, p_content text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  c support_conversations;
  v_text text := trim(coalesce(p_content, ''));
  v_name text;
  v_msg uuid;
begin
  if not public.is_service_staff() then raise exception 'NOT_ALLOWED'; end if;
  if char_length(v_text) < 1 or char_length(v_text) > 4000 then raise exception 'BAD_MESSAGE'; end if;

  select * into c from support_conversations where id = p_id;
  if not found or c.status <> 'escalated' then raise exception 'CHAT_CLOSED'; end if;
  if c.agent_id is distinct from auth.uid() and not public.is_manager_up() then raise exception 'NOT_YOUR_CHAT'; end if;

  select coalesce(nullif(split_part(trim(full_name), ' ', 1), ''), 'Customer care') into v_name from profiles where id = auth.uid();
  insert into support_messages (conversation_id, role, content, sender_id, sender_name)
  values (p_id, 'agent', v_text, auth.uid(), v_name) returning id into v_msg;
  update support_conversations set last_message_at = now() where id = p_id;

  -- A phone notification for a customer who has closed the chat (at most one a minute per conversation).
  perform public.enqueue_job('push.customer',
    jsonb_build_object('user_id', c.user_id, 'kind', 'agent_reply', 'ref', v_msg::text,
                       'title', case when v_name = 'Customer care' then 'Customer care replied' else v_name || ' from customer care' end, 'body', left(v_text, 100), 'url', '/?help=1'),
    'agent_reply:' || p_id || ':' || floor(extract(epoch from now()) / 60)::text, now(), 3, false);
  return v_msg;
end $$;
grant execute on function public.send_agent_message(uuid, text) to authenticated;
revoke execute on function public.send_agent_message(uuid, text) from anon;

create or replace function public.resolve_support_chat(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_service_staff() then raise exception 'NOT_ALLOWED'; end if;
  update support_conversations set status = 'resolved', resolved_at = now()
   where id = p_id and status <> 'resolved' and (agent_id = auth.uid() or agent_id is null or public.is_manager_up());
end $$;
grant execute on function public.resolve_support_chat(uuid) to authenticated;
revoke execute on function public.resolve_support_chat(uuid) from anon;

-- For the menu badge: chats nobody has yet, and chats that are mine.
create or replace function public.support_queue_counts()
returns jsonb language sql stable security definer set search_path = public as $$
  select case when public.is_service_staff() then jsonb_build_object(
      'waiting', (select count(*) from support_conversations where status = 'escalated' and agent_id is null),
      'mine',    (select count(*) from support_conversations where status = 'escalated' and agent_id = auth.uid()))
    else jsonb_build_object('waiting', 0, 'mine', 0) end
$$;
grant execute on function public.support_queue_counts() to authenticated;

/* ============================ push: agent replies ============================ */

alter table public.push_log drop constraint if exists push_log_kind_check;
alter table public.push_log add constraint push_log_kind_check
  check (kind = any (array['cart_1', 'cart_2', 'inactive', 'promo', 'stock_back', 'campaign', 'return_update', 'agent_reply']));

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

  -- Messages the customer asked for or is waiting on (back in stock, return updates, a live chat reply)
  -- do not depend on the offers switch.
  if p_payload ->> 'kind' in ('stock_back', 'return_update', 'agent_reply') then
    return false;
  end if;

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
