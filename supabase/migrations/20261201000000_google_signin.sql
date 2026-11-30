-- 20261201000000_google_signin.sql
-- Supports "Continue with Google".
--
-- 1. handle_new_user: a Google account arrives with a name but no phone number and no referral code. Use Google's
--    "name" when "full_name" is missing, and store a blank phone as NULL instead of an empty string. Email signups
--    behave exactly as before.
-- 2. claim_referral_code: email signups pass the referral code along with the signup form, so the trigger can link
--    the referrer. A Google signup cannot, so the code is claimed straight after, from the "finish your account" page.
--    Customers cannot edit referred_by themselves (only this function can), so the rules live here:
--      * only for a brand-new account (created in the last 24 hours)
--      * only if the account has no referrer yet
--      * never your own code, and an unknown code is quietly ignored (returns false)
--
-- Safe to run more than once.

create or replace function public.handle_new_user()
  returns trigger
  language plpgsql
  security definer
  set search_path to 'public'
as $function$
declare
  v_referrer uuid;
  v_code     text;
begin
  select id into v_referrer
  from profiles
  where referral_code = upper(new.raw_user_meta_data->>'referral_code');

  loop
    v_code := upper(substr(md5(random()::text || clock_timestamp()::text), 1, 8));
    exit when not exists (select 1 from profiles where referral_code = v_code);
  end loop;

  insert into profiles (id, full_name, phone, referral_code, referred_by)
  values (
    new.id,
    coalesce(nullif(btrim(new.raw_user_meta_data->>'full_name'), ''), nullif(btrim(new.raw_user_meta_data->>'name'), '')),
    nullif(btrim(new.raw_user_meta_data->>'phone'), ''),
    v_code,
    v_referrer
  );
  return new;
end;
$function$;

create or replace function public.claim_referral_code(p_code text)
  returns boolean
  language plpgsql
  security definer
  set search_path to 'public'
as $function$
declare
  v_me       uuid := auth.uid();
  v_referrer uuid;
begin
  if v_me is null or coalesce(btrim(p_code), '') = '' then
    return false;
  end if;

  select id into v_referrer from profiles where referral_code = upper(btrim(p_code));
  if v_referrer is null or v_referrer = v_me then
    return false;
  end if;

  update profiles
     set referred_by = v_referrer
   where id = v_me
     and referred_by is null
     and created_at > now() - interval '24 hours';

  return found;
end;
$function$;

revoke all on function public.claim_referral_code(text) from public, anon;
grant execute on function public.claim_referral_code(text) to authenticated, service_role;
