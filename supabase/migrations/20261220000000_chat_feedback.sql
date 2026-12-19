-- 20261220000000_chat_feedback.sql
-- The short survey a customer can fill in after a chat with an agent ends:
-- "Were you satisfied?" and "Was your issue resolved?" (plus an optional comment).
-- Each customer answers once per conversation. The owner sees satisfaction per agent on the Team page. Safe to run twice.

create table if not exists public.support_feedback (
  conversation_id uuid primary key references public.support_conversations (id) on delete cascade,
  user_id         uuid not null references auth.users (id) on delete cascade,
  agent_id        uuid references auth.users (id) on delete set null,
  satisfied       boolean not null,
  resolved        boolean not null,
  comment         text check (comment is null or char_length(comment) <= 500),
  created_at      timestamptz not null default now()
);
create index if not exists support_feedback_agent_idx on public.support_feedback (agent_id, created_at);

alter table public.support_feedback enable row level security;
drop policy if exists "feedback read" on public.support_feedback;
create policy "feedback read" on public.support_feedback for select
  using (user_id = (select auth.uid()) or (select public.is_manager_up()));
revoke all on public.support_feedback from anon;
revoke insert, update, delete on public.support_feedback from authenticated;
grant select on public.support_feedback to authenticated;

create or replace function public.submit_support_feedback(p_conversation uuid, p_satisfied boolean, p_resolved boolean, p_comment text default null)
returns void language plpgsql security definer set search_path = public as $$
declare c support_conversations;
begin
  if auth.uid() is null then raise exception 'NOT_SIGNED_IN'; end if;
  select * into c from support_conversations where id = p_conversation and user_id = auth.uid();
  if not found then raise exception 'NO_SUCH_CHAT'; end if;
  if c.status <> 'resolved' then raise exception 'CHAT_STILL_OPEN'; end if;
  if not exists (select 1 from support_messages where conversation_id = p_conversation and role = 'agent') then raise exception 'NO_AGENT_CHAT'; end if;
  if p_satisfied is null or p_resolved is null then raise exception 'ANSWER_REQUIRED'; end if;
  insert into support_feedback (conversation_id, user_id, agent_id, satisfied, resolved, comment)
  values (p_conversation, auth.uid(), c.agent_id, p_satisfied, p_resolved, nullif(trim(coalesce(p_comment, '')), ''))
  on conflict (conversation_id) do nothing;
end $$;
grant execute on function public.submit_support_feedback(uuid, boolean, boolean, text) to authenticated;
revoke execute on function public.submit_support_feedback(uuid, boolean, boolean, text) from anon;

-- Per agent: how many customers answered, how many were satisfied, how many said it was resolved.
create or replace function public.admin_chat_feedback(p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_manager_up() then raise exception 'NOT_ALLOWED'; end if;
  return coalesce((select jsonb_object_agg(agent_id, jsonb_build_object('answered', n, 'satisfied', sat, 'resolved', res)) from (
    select agent_id, count(*) as n, count(*) filter (where satisfied) as sat, count(*) filter (where resolved) as res
      from support_feedback
     where agent_id is not null and created_at >= p_from::timestamptz and created_at < (p_to + 1)::timestamptz
     group by agent_id) x), '{}'::jsonb);
end $$;
grant execute on function public.admin_chat_feedback(date, date) to authenticated;
