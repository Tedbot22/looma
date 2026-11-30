-- 20261130000000_rider_get_delivery_grant.sql
-- Fixes the rider's page always showing "No connection, try again".
--
-- Cause: the earlier hardening step made rider_get_delivery private (service role only), treating it as an internal
-- helper. But the rider's page opens with this exact call, from a browser with no login, and so does the
-- rider-payment-account function. Both were refused, and the page reports any refusal as "no connection".
--
-- It is safe to open: like the other rider functions (start, verify, complete, report) it is SECURITY DEFINER and
-- answers only for a valid, unexpired secret link token. Without the token it returns LINK_INVALID.
--
-- Safe to run more than once.

revoke all on function public.rider_get_delivery(text) from public;
grant execute on function public.rider_get_delivery(text) to anon, authenticated, service_role;
