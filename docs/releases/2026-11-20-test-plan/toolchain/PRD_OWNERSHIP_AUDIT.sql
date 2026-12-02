-- READ-ONLY production audit: every object in schemas ogevia, ogevia_api and ogevia_meta that is NOT owned by ogevia_owner (the role the migrations run as).
-- Migrations that replace, rename or alter such an object fail with "must be owner of ...". Names and roles only: no row data. Writes nothing.
--   bash PRD_READONLY_SQL.sh PRD_OWNERSHIP_AUDIT.sql
begin read only;
select 'session user' as k, session_user as v, 'member of ogevia_owner: ' || pg_has_role(session_user, 'ogevia_owner', 'USAGE')::text as detail
union all select 'role ogevia_owner', rolname, 'superuser=' || rolsuper::text from pg_roles where rolname = 'ogevia_owner';
select 'function' as kind, n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' as object, p.proowner::regrole::text as owner,
       pg_has_role(session_user, p.proowner, 'USAGE') as i_can_act_as_owner, p.prosecdef as security_definer
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname in ('ogevia', 'ogevia_api', 'ogevia_meta') and p.proowner <> 'ogevia_owner'::regrole order by 2;
select case c.relkind when 'r' then 'table' when 'v' then 'view' when 'm' then 'matview' when 'S' then 'sequence' else c.relkind::text end as kind,
       n.nspname || '.' || c.relname as object, c.relowner::regrole::text as owner, pg_has_role(session_user, c.relowner, 'USAGE') as i_can_act_as_owner, false as security_definer
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where n.nspname in ('ogevia', 'ogevia_api', 'ogevia_meta') and c.relkind in ('r', 'v', 'm', 'S') and c.relowner <> 'ogevia_owner'::regrole order by 2;
select 'type' as kind, n.nspname || '.' || t.typname as object, t.typowner::regrole::text as owner, pg_has_role(session_user, t.typowner, 'USAGE') as i_can_act_as_owner, false as security_definer
  from pg_type t join pg_namespace n on n.oid = t.typnamespace
 where n.nspname in ('ogevia', 'ogevia_api', 'ogevia_meta') and t.typowner <> 'ogevia_owner'::regrole and t.typtype in ('e', 'd', 'c') and t.typrelid = 0 order by 2;
rollback;
