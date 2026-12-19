-- 20261219000000_chat_timers.sql
-- Timers for live chats (a person on the other end). Everything below runs once a minute from support_tick():
--
--   1. The CUSTOMER goes quiet after an agent wrote (default 3 min):  a reminder is sent in the chat
--      ("We are still waiting for your response..."). If they stay quiet for another 3 min, the chat is closed.
--   2. The AGENT does not answer a waiting customer (default 3 min): the chat is handed to the next agent who is online
--      (everyone gets a turn before anyone gets it again), and that agent is notified.
--   3. Nobody has answered the customer after 10 minutes (busy day): the chat goes back to the virtual assistant,
--      which apologises and explains. The customer can ask for an agent again at any time.
--
-- Every number can be changed in app_settings: chat_nudge_minutes, chat_close_minutes, chat_agent_reply_minutes,
-- chat_ai_fallback_minutes. Safe to run twice.

alter table public.support_conversations add column if not exists nudged_at timestamptz;
alter table public.support_conversations add column if not exists tried_agents uuid[] not null default '{}';
alter table public.support_conversations add column if not exists closed_reason text;
alter table public.support_conversations drop constraint if exists support_conversations_closed_reason_check;
alter table public.support_conversations add constraint support_conversations_closed_reason_check
  check (closed_reason is null or closed_reason in ('agent', 'no_reply', 'manager', 'system'));

-- What happened to a chat (reminders, hand-overs because an agent did not answer, fall-backs to the assistant).
create table if not exists public.support_events (
  id              uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.support_conversations (id) on delete cascade,
  kind            text not null check (kind in ('nudged', 'closed_no_reply', 'reassigned_timeout', 'ai_fallback', 'closed_agent')),
  agent_id        uuid,   -- the agent who missed it (reassigned_timeout, ai_fallback) or who closed it
  created_at      timestamptz not null default now()
);
create index if not exists support_events_conv_idx on public.support_events (conversation_id, created_at);
create index if not exists support_events_agent_idx on public.support_events (agent_id, kind, created_at);
alter table public.support_events enable row level security;
drop policy if exists "support events managers" on public.support_events;
create policy "support events managers" on public.support_events for select using ((select public.is_manager_up()));
revoke all on public.support_events from anon;
grant select on public.support_events to authenticated;

create or replace function public._chat_minutes(p_key text, p_default numeric)
returns numeric language sql stable set search_path = public as $$
  select greatest(0.5, coalesce((select nullif(value, '')::numeric from app_settings where key = p_key), p_default))
$$;

-- An online customer-service agent for a chat: the one with the fewest open chats, skipping agents who already
-- missed this one. If everybody online has had their turn, anyone except the current agent.
create or replace function public._pick_support_agent(p_tried uuid[], p_current uuid)
returns uuid language plpgsql stable security definer set search_path = public as $$
declare v uuid;
begin
  select ap.user_id into v
    from agent_presence ap join profiles p on p.id = ap.user_id
   where p.is_admin and p.staff_role = 'customer_service' and ap.available and ap.last_seen_at > now() - interval '90 seconds'
     and ap.user_id <> coalesce(p_current, '00000000-0000-0000-0000-000000000000') and not (ap.user_id = any (p_tried))
   order by (select count(*) from support_conversations c where c.agent_id = ap.user_id and c.status = 'escalated'), random()
   limit 1;
  if v is not null then return v; end if;
  select ap.user_id into v
    from agent_presence ap join profiles p on p.id = ap.user_id
   where p.is_admin and p.staff_role = 'customer_service' and ap.available and ap.last_seen_at > now() - interval '90 seconds'
     and ap.user_id <> coalesce(p_current, '00000000-0000-0000-0000-000000000000')
   order by (select count(*) from support_conversations c where c.agent_id = ap.user_id and c.status = 'escalated'), random()
   limit 1;
  return v;
end $$;
revoke all on function public._pick_support_agent(uuid[], uuid) from public, anon, authenticated;

create or replace function public.support_tick()
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_nudge   interval := make_interval(secs => (public._chat_minutes('chat_nudge_minutes', 3) * 60)::int);
  v_close   interval := make_interval(secs => (public._chat_minutes('chat_close_minutes', 3) * 60)::int);
  v_reply   interval := make_interval(secs => (public._chat_minutes('chat_agent_reply_minutes', 3) * 60)::int);
  v_fall    interval := make_interval(secs => (public._chat_minutes('chat_ai_fallback_minutes', 10) * 60)::int);
  r record;
  v_next uuid;
  n_nudged int := 0; n_closed int := 0; n_moved int := 0; n_ai int := 0;
begin
  if not pg_try_advisory_xact_lock(hashtext('looma_support_tick')) then return null; end if;

  -- The customer owes a reply: the last thing said by a person was said by the agent.
  for r in
    select c.id, c.agent_id, c.nudged_at, h.created_at as last_agent_at
      from support_conversations c
      join lateral (select m.role, m.created_at from support_messages m
                     where m.conversation_id = c.id and m.role in ('user', 'agent') order by m.created_at desc limit 1) h on h.role = 'agent'
     where c.status = 'escalated' and c.agent_id is not null
  loop
    if r.nudged_at is not null and r.nudged_at >= r.last_agent_at then
      if now() - r.nudged_at >= v_close then
        insert into support_messages (conversation_id, role, content)
        values (r.id, 'assistant', 'We haven''t heard back, so we''ve closed this conversation for now. You can start a new one whenever you need us.');
        update support_conversations set status = 'resolved', resolved_at = now(), closed_reason = 'no_reply', last_message_at = now() where id = r.id;
        insert into support_events (conversation_id, kind, agent_id) values (r.id, 'closed_no_reply', r.agent_id);
        n_closed := n_closed + 1;
      end if;
    elsif now() - r.last_agent_at >= v_nudge then
      insert into support_messages (conversation_id, role, content)
      values (r.id, 'assistant', 'We are still waiting for your response. Are you still there? If we don''t hear back soon, we''ll close this conversation, and you can start a new one any time.');
      update support_conversations set nudged_at = now(), last_message_at = now() where id = r.id;
      insert into support_events (conversation_id, kind, agent_id) values (r.id, 'nudged', r.agent_id);
      n_nudged := n_nudged + 1;
    end if;
  end loop;

  -- The customer is waiting for an agent. "Waiting since" starts at the first customer message nobody has answered
  -- (or at the request for a person, if no agent has written yet).
  for r in
    select c.id, c.agent_id, c.assigned_at, c.tried_agents, w.since
      from support_conversations c
      join lateral (
        select coalesce(
                 (select min(m.created_at) from support_messages m
                   where m.conversation_id = c.id and m.role = 'user'
                     and m.created_at > coalesce((select max(a.created_at) from support_messages a where a.conversation_id = c.id and a.role = 'agent'),
                                                 c.escalated_at - interval '1 second')),
                 case when not exists (select 1 from support_messages a where a.conversation_id = c.id and a.role = 'agent') then c.escalated_at end
               ) as since) w on w.since is not null
     where c.status = 'escalated'
  loop
    if now() - r.since >= v_fall then
      -- Too long without a person: back to the assistant, with an apology and an explanation.
      insert into support_messages (conversation_id, role, content)
      values (r.id, 'assistant', 'I''m sorry for the wait. Our customer care team is dealing with a lot of chats right now, and nobody was free to reply to you in time. I''ll do my best to help you myself in the meantime. If you''d still like a person, just tap "Talk to an agent" again and we''ll put you back in the queue.');
      update support_conversations set status = 'ai', agent_id = null, assigned_at = null, tried_agents = '{}', nudged_at = null, last_message_at = now() where id = r.id;
      insert into support_events (conversation_id, kind, agent_id) values (r.id, 'ai_fallback', r.agent_id);
      n_ai := n_ai + 1;
    elsif r.agent_id is null then
      -- Nobody had it: give it to an agent who has come online since.
      v_next := public._pick_support_agent(r.tried_agents, null);
      if v_next is not null then
        update support_conversations set agent_id = v_next, assigned_at = now() where id = r.id;
        perform public._push_staff(v_next, 'New customer chat', 'A customer is waiting for you in Customer service.', '/admin/service', 'chat-tick-' || r.id || '-' || extract(epoch from now())::bigint);
        n_moved := n_moved + 1;
      end if;
    elsif now() - greatest(r.since, coalesce(r.assigned_at, r.since)) >= v_reply then
      -- The agent did not answer in time: hand it to the next one (or back to the queue if nobody else is online).
      v_next := public._pick_support_agent(r.tried_agents || r.agent_id, r.agent_id);
      update support_conversations
         set agent_id = v_next, assigned_at = case when v_next is null then null else now() end,
             tried_agents = case when array_position(tried_agents, r.agent_id) is null then tried_agents || r.agent_id else tried_agents end
       where id = r.id;
      insert into support_events (conversation_id, kind, agent_id) values (r.id, 'reassigned_timeout', r.agent_id);
      if v_next is not null then
        perform public._push_staff(v_next, 'Chat handed to you', 'A customer has been waiting. Please reply now.', '/admin/service', 'chat-tick-' || r.id || '-' || extract(epoch from now())::bigint);
      end if;
      n_moved := n_moved + 1;
    end if;
  end loop;

  return jsonb_build_object('nudged', n_nudged, 'closed', n_closed, 'moved', n_moved, 'to_assistant', n_ai);
end $$;
revoke all on function public.support_tick() from public, anon, authenticated;
grant execute on function public.support_tick() to service_role;

do $$ begin perform cron.unschedule('looma-support-tick'); exception when others then null; end $$;
do $$
begin
  perform cron.schedule_in_database('looma-support-tick', '* * * * *', 'select public.support_tick()', 'postgres', null, true);
exception when others then
  raise notice 'pg_cron is not available: chat timers will not run until support_tick() is scheduled.';
end $$;

-- An agent answering clears the "missed" list: the customer is being looked after.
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
  update support_conversations set last_message_at = now(), tried_agents = '{}', nudged_at = null where id = p_id;

  perform public.enqueue_job('push.customer',
    jsonb_build_object('user_id', c.user_id, 'kind', 'agent_reply', 'ref', v_msg::text,
                       'title', case when v_name = 'Customer care' then 'Customer care replied' else v_name || ' from customer care' end, 'body', left(v_text, 100), 'url', '/?help=1'),
    'agent_reply:' || p_id || ':' || floor(extract(epoch from now()) / 60)::text, now(), 3, false);
  return v_msg;
end $$;

-- Closing a chat sends the customer a thank-you first (the agent's own text if they wrote one).
drop function if exists public.resolve_support_chat(uuid);
create or replace function public.resolve_support_chat(p_id uuid, p_message text default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  c support_conversations;
  v_name text;
  v_text text := coalesce(nullif(trim(coalesce(p_message, '')), ''), 'Thank you for taking the time to chat with us today. Have a great day!');
begin
  if not public.is_service_staff() then raise exception 'NOT_ALLOWED'; end if;
  select * into c from support_conversations where id = p_id;
  if not found or c.status = 'resolved' then return; end if;
  if c.agent_id is not null and c.agent_id <> auth.uid() and not public.is_manager_up() then raise exception 'NOT_YOUR_CHAT'; end if;

  if c.status = 'escalated' then
    select coalesce(nullif(split_part(trim(full_name), ' ', 1), ''), 'Customer care') into v_name from profiles where id = auth.uid();
    insert into support_messages (conversation_id, role, content, sender_id, sender_name) values (p_id, 'agent', left(v_text, 1000), auth.uid(), v_name);
  end if;
  update support_conversations
     set status = 'resolved', resolved_at = now(), last_message_at = now(),
         closed_reason = case when public.staff_role() = 'customer_service' then 'agent' else 'manager' end
   where id = p_id;
  insert into support_events (conversation_id, kind, agent_id) values (p_id, 'closed_agent', auth.uid());
end $$;
grant execute on function public.resolve_support_chat(uuid, text) to authenticated;
revoke execute on function public.resolve_support_chat(uuid, text) from anon;

-- How often each agent missed a chat (it moved on because they did not answer in time) in a period.
create or replace function public.admin_missed_chats(p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_manager_up() then raise exception 'NOT_ALLOWED'; end if;
  return jsonb_build_object(
    'missed', coalesce((select jsonb_object_agg(agent_id, n) from (
        select agent_id, count(*) as n from support_events
         where kind in ('reassigned_timeout', 'ai_fallback') and agent_id is not null
           and created_at >= p_from::timestamptz and created_at < (p_to + 1)::timestamptz group by agent_id) x), '{}'::jsonb),
    'to_assistant', (select count(*) from support_events where kind = 'ai_fallback' and created_at >= p_from::timestamptz and created_at < (p_to + 1)::timestamptz),
    'closed_no_reply', (select count(*) from support_events where kind = 'closed_no_reply' and created_at >= p_from::timestamptz and created_at < (p_to + 1)::timestamptz));
end $$;
grant execute on function public.admin_missed_chats(date, date) to authenticated;
