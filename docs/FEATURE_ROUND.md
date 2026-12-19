# Feature round: setup notes

## 1. Database (required)
Run the new migration once: `supabase/migrations/20261215000000_feature_round.sql` (Supabase CLI `supabase db push`, or paste it into the SQL editor). It is safe to run twice.

What it adds: sorting and filters, condition and measurements, sold-out tracking, returns, back-in-stock alerts, flash sales, customer segments and campaigns, reports, inventory, staff roles.

Everyone who is an admin today becomes an **owner**, so nobody loses access.

Flash rounds are checked every 10 minutes by pg_cron (if your project has it). If not, a round starts the next time a shopper opens a page that asks for it, so nothing breaks.

## 2. Emails (to turn on the new emails)
Verify a sending domain in Resend, then set these secrets and redeploy `notify-customer` and `push-scheduler`:

    supabase secrets set RESEND_API_KEY=... EMAIL_FROM="Looma <hello@yourdomain.com>" SITE_URL=https://your-store STORE_NAME=Looma
    supabase functions deploy notify-customer --no-verify-jwt
    supabase functions deploy push-scheduler

Until `EMAIL_FROM` and `RESEND_API_KEY` are both set, customer emails are skipped and push notifications carry on as before.
Abandoned-cart, back-in-stock and campaign messages go through the reminder queue, so the queue must be switched on (Admin, Reminders).

## 3. Analytics (optional)
Set `VITE_GA_MEASUREMENT_ID` (starts with G-) and/or `VITE_META_PIXEL_ID` in Vercel, then redeploy. Nothing loads while they are blank.

## 4. Settings you can add in the app_settings table (all optional)
`return_window_days` (3), `just_sold_days` (7), `low_stock_threshold` (1), `vip_min_spend` (50000),
`flash_sale_hours` (6), `flash_sale_size` (12), `flash_sale_enabled` (true).

## 5. Customer service, returns desk and team view (update 3)
Run the two new migrations in order: `20261217000000_customer_service.sql`, then `20261218000000_returns_cycle.sql`. Redeploy `support-chat`, `push-scheduler` and `paystack-verify` / `paystack-webhook` (they share the Paystack code that now saves each payment's transaction number).

New staff roles (Admin, Staff): **Customer service** (live chats) and **Returns and refunds** (the returns assigned to them). The role called "Support" from the last round is now "Customer service".

- **Chats:** when a customer asks for a person, the chat goes to the online customer-service agent with the fewest open chats. If nobody is online it waits under Customer service, Waiting, and any agent can take it. Agents tick "I'm online" in their panel.
- **Returns:** each new return is assigned to the returns staff member with the fewest open returns. Steps: approve, assign pickup rider, picked up, received, then refund or replacement (with a delivery rider), then complete. The customer sees every step in their order's Tracking card, and gets a notification and email each time. The assigned staff member (or, with nobody assigned, the owners and managers) gets a phone notification when a return arrives or a manager moves it. Staff need to switch on notifications in the admin area on their phone.
- **Refunds:** the staff page has an "Open in Paystack" button that goes straight to the payment (payments made before this update open the transactions list instead, with a Copy reference button). Refund there, then record the amount.
- **Team:** Admin, Team shows each person's open and closed chats and returns, reply and decision times, returns stuck for 48 hours or more, and lets an owner or manager hand a chat or a return to someone else.

## 6. Chat timers (update 5)
Run `supabase/migrations/20261219000000_chat_timers.sql`. It schedules `support_tick()` every minute with pg_cron (the same way your other jobs run). Without pg_cron the timers do not run.

When a person is on the other end of a chat:
- The customer goes quiet for 3 minutes after an agent wrote: a reminder appears in the chat ("We are still waiting for your response..."). Another 3 minutes of silence and the chat is closed.
- An agent does not answer a waiting customer within 3 minutes: the chat moves to the next online agent (everyone gets a turn before anyone gets it again), who is notified. Each miss is counted on the Team page.
- Nobody answers within 10 minutes: the chat goes back to the virtual assistant, which apologises and explains. The customer can tap "Talk to an agent" to rejoin the queue.

Change the times in the app_settings table: `chat_nudge_minutes`, `chat_close_minutes`, `chat_agent_reply_minutes`, `chat_ai_fallback_minutes`.

## 7. New chat window and survey (update 6)
Run `supabase/migrations/20261220000000_chat_feedback.sql`.

The customer care window now follows the reference screens: a home screen with "New Conversation" (greyed out while one is open) and the customer's past conversations; a chat screen with a back arrow, timestamps under each message and the assistant's choice menus (the typing box is locked until a choice is made); and a closed-conversation footer with a "New Conversation" button. After a chat with an agent ends, the customer can open a two-question survey. The Team page shows each agent's satisfied and resolved percentages.

## 8. Guided help, no auto-start, surveys for every chat (update 7)
Run `supabase/migrations/20261221000000_chat_guided.sql` and redeploy the `support-chat` function.

- The customer chat now guides people with menus (orders, delivery, payments, returns, items and sizing, account) and answers from what the store really does, using the customer's own orders where relevant. The typing box is locked while a menu is showing. A person is only offered when the problem is beyond the assistant (for example a payment that went wrong, an order marked delivered that never arrived, a refund that failed, or a closed return window), and only when the customer confirms. There is no "Talk to an agent" button; the assistant brings one in itself when it cannot solve something.
- A conversation that has ended stays ended. Nothing starts a new one except the customer choosing "Start a conversation" (or a topic tile) on the home screen, and only when none is open. The old behaviour created a new chat every time the open chat was refreshed.
- Chats still with the assistant now also get the reminder and automatic close, so an abandoned chat can never block a new one.
- The survey is offered after every conversation, and Admin, Team shows managers the satisfaction and resolution rates and the written comments.
- Joining a chat no longer posts a "has joined the chat" message.
