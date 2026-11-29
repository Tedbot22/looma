-- 20261127010000_tighten_grants.sql
-- Removes browser permissions the app never uses. Nothing the app relies on is changed: reading and writing
-- through row-level security works exactly as before.
--
--   * TRUNCATE, TRIGGER and REFERENCES on tables for anonymous and logged-in browsers. TRUNCATE ignores row
--     security entirely, so it is the one permission that should never be left lying around.
--   * INSERT, UPDATE and DELETE on views. Today none of the public_* views can be written to, but one simplified
--     view later would silently become a way to change data around the row-level rules.
--
-- Safe to run more than once.

do $$
declare
  r record;
begin
  for r in
    select c.oid::regclass as rel, c.relkind
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind in ('r', 'p', 'v', 'm')
  loop
    if r.relkind in ('r', 'p') then
      execute format('revoke truncate, references, trigger on %s from anon, authenticated', r.rel);
      begin
        execute format('revoke maintain on %s from anon, authenticated', r.rel);   -- Postgres 17 and later only
      exception when others then
        null;
      end;
    else
      execute format('revoke insert, update, delete, truncate, references, trigger on %s from anon, authenticated', r.rel);
    end if;
  end loop;
end $$;

-- Tables created from now on do not get these permissions either.
alter default privileges in schema public revoke truncate, references, trigger on tables from anon, authenticated;
