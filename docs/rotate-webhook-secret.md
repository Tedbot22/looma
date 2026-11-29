# Rotating the webhook secret

Do this if the secret was ever shown anywhere it should not have been (for example committed to GitHub). Rotating means
replacing it with a new one, so the old one stops working. Deleting it from a file is **not** enough: git keeps every
old version.

## What the secret is

A password your database uses to prove to your server functions (`push-scheduler`, `notify-order`, `notify-customer`)
that a request really came from your own system. It is stored in **three places**, and all three must match:

| # | Where | What uses it |
| --- | --- | --- |
| 1 | The function secret `WEBHOOK_SECRET` in Supabase | The functions check incoming requests against it |
| 2 | The `private_settings` table, row `notify_secret` | The new-order and order-update notifications send it |
| 3 | The scheduled job `looma-push-scheduler` | The 5-minute timer sends it |

## Steps (about 10 minutes)

**1. Make a new secret.** On your computer: `openssl rand -base64 36`. Copy the result. Keep it private: never paste it
into chat, GitHub, or a file you commit.

**2. Update the function secret.**

```
npx supabase secrets set WEBHOOK_SECRET=OR4xfo8S+5Xn/DixGcJSEZGUHpjDPBYWdz0DHDlVMu4vQoBD
```

(or Supabase dashboard > Edge Functions > Secrets > `WEBHOOK_SECRET`). The functions use the new value straight away,
so the old one stops working here first.

**3. Update the database copy.** In the Supabase SQL Editor:

```sql
update public.private_settings set value = 'PASTE-THE-NEW-SECRET' where key = 'notify_secret';
```

**4. Update the timer.** First find it, then replace it:

```sql
select jobid, jobname from cron.job;           -- note the jobid of looma-push-scheduler
select cron.unschedule(PASTE-THE-JOBID);

select cron.schedule(
  'looma-push-scheduler',
  '*/5 * * * *',
  $$
  select net.http_post(
    url     := 'https://YOUR-PROJECT-REF.supabase.co/functions/v1/push-scheduler',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-webhook-secret', 'PASTE-THE-NEW-SECRET'),
    body    := '{}'::jsonb,
    timeout_milliseconds := 55000
  );
  $$
);
```

**5. Test.**

- Place a test order. Your phone should get the "new order" alert (this checks step 3).
- Wait for the next timer run, then run the query below. `200` means it worked; `401` means the secret does not match
  (check step 2 and step 4 use exactly the same value):

```sql
select status_code, created from net._http_response order by created desc limit 5;
```

**6. Remove the old secret from the repository** (only after step 2, so the leaked value no longer works):

```
sh scripts/scrub-leaked-secret.sh
git diff --stat      # only the baseline file should change, by one line
git commit -am "Remove leaked secret from the schema baseline"
```

The old value stays in git history, but once rotated it is harmless. Rewriting history is optional.

## Keeping it from happening again

- `supabase db dump` copies the timer's command into the dump. Run `sh scripts/scrub-leaked-secret.sh` after every dump.
- The CI build now fails, naming the file, if a secret like this is committed.
- Better long term: keep the secret in Supabase Vault and read it inside the job, so it is never written in a command.
