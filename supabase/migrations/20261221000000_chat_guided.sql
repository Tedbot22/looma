-- 20261221000000_chat_guided.sql
-- Guided help in the customer chat (menus and answers), and the changes around it. Safe to run twice.
--   * Joining a chat no longer posts a "... has joined the chat" message.
--   * A customer can end their own conversation with the assistant ("No, thank you"), and the assistant's menu
--     steps and answers are saved in the chat so the assistant, and an agent if one is needed, can see them.
--   * Chats still with the assistant now get the same reminder and automatic close as live chats, so an abandoned
--     chat cannot block the customer from starting a new one.
--   * The survey after a conversation now covers every conversation (with the assistant or an agent), and managers
--     get an overview of the answers.

alter table public.support_conversations drop constraint if exists support_conversations_closed_reason_check;
alter table public.support_conversations add constraint support_conversations_closed_reason_check
  check (closed_reason is null or closed_reason in ('agent', 'no_reply', 'manager', 'system', 'customer'));

-- An agent taking a chat no longer posts a message into it.
create or replace function public.claim_support_chat(p_id uuid)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  if not public.is_service_staff() then raise exception 'NOT_ALLOWED'; end if;
  update support_conversations c set agent_id = auth.uid(), assigned_at = now()
   where c.id = p_id and c.status = 'escalated'
     and (c.agent_id is null or c.agent_id = auth.uid() or public.is_manager_up()
          or not exists (select 1 from agent_presence ap where ap.user_id = c.agent_id and ap.last_seen_at > now() - interval '3 minutes'));
  return found;
end $$;

-- The customer ends a conversation that is still with the assistant.
create or replace function public.close_my_support_chat(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'NOT_SIGNED_IN'; end if;
  perform 1 from support_conversations where id = p_id and user_id = auth.uid() and status = 'ai';
  if not found then return; end if;
  insert into support_messages (conversation_id, role, content)
  values (p_id, 'assistant', 'Thank you for taking the time to chat with us today. Have a great day!');
  update support_conversations set status = 'resolved', resolved_at = now(), last_message_at = now(), closed_reason = 'customer' where id = p_id;
end $$;
grant execute on function public.close_my_support_chat(uuid) to authenticated;
revoke execute on function public.close_my_support_chat(uuid) from anon;

-- Saves the menu choices a customer made and the answers shown, as messages in their own open chat with the assistant.
-- p_messages: [{"role": "user" | "assistant", "content": "..."}], at most 6 at a time.
create or replace function public.add_guided_messages(p_id uuid, p_messages jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare m jsonb;
begin
  if auth.uid() is null then raise exception 'NOT_SIGNED_IN'; end if;
  perform 1 from support_conversations where id = p_id and user_id = auth.uid() and status = 'ai';
  if not found then raise exception 'CHAT_NOT_OPEN'; end if;
  if jsonb_typeof(p_messages) <> 'array' or jsonb_array_length(p_messages) > 6 then raise exception 'BAD_MESSAGES'; end if;
  for m in select * from jsonb_array_elements(p_messages) loop
    if (m ->> 'role') not in ('user', 'assistant') or char_length(coalesce(m ->> 'content', '')) not between 1 and 1500 then raise exception 'BAD_MESSAGES'; end if;
    insert into support_messages (conversation_id, role, content) values (p_id, m ->> 'role', m ->> 'content');
  end loop;
  update support_conversations set last_message_at = now(), nudged_at = null where id = p_id;
end $$;
grant execute on function public.add_guided_messages(uuid, jsonb) to authenticated;
revoke execute on function public.add_guided_messages(uuid, jsonb) from anon;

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


  -- Conversations still with the virtual assistant: if the customer goes quiet, remind them, then close the chat
  -- (otherwise an abandoned chat would stay open for ever and block a new one).
  for r in
    select c.id, c.nudged_at, c.last_message_at,
           exists (select 1 from support_messages m where m.conversation_id = c.id and m.role = 'user' and c.nudged_at is not null and m.created_at > c.nudged_at) as replied
      from support_conversations c
     where c.status = 'ai'
  loop
    if r.nudged_at is not null and r.replied then
      update support_conversations set nudged_at = null where id = r.id;
    elsif r.nudged_at is not null then
      if now() - r.nudged_at >= v_close then
        insert into support_messages (conversation_id, role, content)
        values (r.id, 'assistant', 'We haven''t heard back, so we''ve closed this conversation for now. You can start a new one whenever you need us.');
        update support_conversations set status = 'resolved', resolved_at = now(), closed_reason = 'no_reply', last_message_at = now() where id = r.id;
        insert into support_events (conversation_id, kind) values (r.id, 'closed_no_reply');
        n_closed := n_closed + 1;
      end if;
    elsif now() - r.last_message_at >= v_nudge then
      insert into support_messages (conversation_id, role, content)
      values (r.id, 'assistant', 'We are still waiting for your response. Are you still there? If we don''t hear back soon, we''ll close this conversation, and you can start a new one any time.');
      update support_conversations set nudged_at = now(), last_message_at = now() where id = r.id;
      insert into support_events (conversation_id, kind) values (r.id, 'nudged');
      n_nudged := n_nudged + 1;
    end if;
  end loop;

  return jsonb_build_object('nudged', n_nudged, 'closed', n_closed, 'moved', n_moved, 'to_assistant', n_ai);
end $$;

-- The survey now covers every conversation, with the assistant or with an agent.
alter table public.support_feedback add column if not exists handled_by text not null default 'assistant';
alter table public.support_feedback drop constraint if exists support_feedback_handled_by_check;
alter table public.support_feedback add constraint support_feedback_handled_by_check check (handled_by in ('assistant', 'agent'));

create or replace function public.submit_support_feedback(p_conversation uuid, p_satisfied boolean, p_resolved boolean, p_comment text default null)
returns void language plpgsql security definer set search_path = public as $$
declare c support_conversations;
begin
  if auth.uid() is null then raise exception 'NOT_SIGNED_IN'; end if;
  select * into c from support_conversations where id = p_conversation and user_id = auth.uid();
  if not found then raise exception 'NO_SUCH_CHAT'; end if;
  if c.status <> 'resolved' then raise exception 'CHAT_STILL_OPEN'; end if;
  if p_satisfied is null or p_resolved is null then raise exception 'ANSWER_REQUIRED'; end if;
  insert into support_feedback (conversation_id, user_id, agent_id, satisfied, resolved, comment, handled_by)
  values (p_conversation, auth.uid(), c.agent_id, p_satisfied, p_resolved, nullif(trim(coalesce(p_comment, '')), ''),
          case when exists (select 1 from support_messages where conversation_id = p_conversation and role = 'agent') then 'agent' else 'assistant' end)
  on conflict (conversation_id) do nothing;
end $$;

-- For owners and managers: how customers rated their conversations, and what they wrote.
create or replace function public.admin_feedback_overview(p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare f timestamptz := p_from::timestamptz; t timestamptz := (p_to + 1)::timestamptz;
begin
  if not public.is_manager_up() then raise exception 'NOT_ALLOWED'; end if;
  return jsonb_build_object(
    'totals', (select jsonb_build_object(
        'answered', count(*), 'satisfied', count(*) filter (where satisfied), 'resolved', count(*) filter (where resolved),
        'agent_answered', count(*) filter (where handled_by = 'agent'), 'agent_satisfied', count(*) filter (where handled_by = 'agent' and satisfied),
        'assistant_answered', count(*) filter (where handled_by = 'assistant'), 'assistant_satisfied', count(*) filter (where handled_by = 'assistant' and satisfied))
       from support_feedback where created_at >= f and created_at < t),
    'ended', (select count(*) from support_conversations where status = 'resolved' and resolved_at >= f and resolved_at < t),
    'recent', coalesce((select jsonb_agg(x order by x.created_at desc) from (
        select fb.created_at, fb.satisfied, fb.resolved, fb.comment, fb.handled_by,
               nullif(trim(cust.full_name), '') as customer, nullif(trim(ag.full_name), '') as agent
          from support_feedback fb
          left join profiles cust on cust.id = fb.user_id
          left join profiles ag on ag.id = fb.agent_id
         where fb.created_at >= f and fb.created_at < t
         order by fb.created_at desc limit 40) x), '[]'::jsonb));
end $$;
grant execute on function public.admin_feedback_overview(date, date) to authenticated;
