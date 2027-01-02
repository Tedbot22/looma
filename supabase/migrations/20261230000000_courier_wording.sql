-- Shows "courier" instead of "rider" in messages sent from the database. Logic is unchanged.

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
      v_title := 'Pickup arranged'; v_body := coalesce(nullif(p_rider, ''), 'A courier') || ' will collect the item for order #' || v_num || '. Please keep it ready, with its tags if you still have them.';
    when 'picked_up' then
      v_title := 'Item collected'; v_body := 'We have collected the item from order #' || v_num || '. We will check it as soon as it reaches us.';
    when 'received' then
      v_title := 'Item received'; v_body := 'The item from order #' || v_num || ' has reached us and is being checked.';
    when 'refund_due' then
      v_title := 'Refund on the way'; v_body := 'We are sending your refund for order #' || v_num || '. It can take a few business days to show in your account.';
    when 'replacement_assigned' then
      v_title := 'Replacement being prepared'; v_body := 'We are getting your replacement ready for order #' || v_num || '.';
    when 'replacement_out' then
      v_title := 'Replacement on its way'; v_body := coalesce(nullif(p_rider, ''), 'A courier') || ' is bringing your replacement for order #' || v_num || '.';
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
