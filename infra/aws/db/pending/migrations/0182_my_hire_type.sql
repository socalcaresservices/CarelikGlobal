-- 0182 (PENDING: infra/aws/db/pending) | CLASS: FUNCTION. No table, column or existing row is added, changed or removed. Needs 0181.
-- Owner, 2026-12-31: after sign-in a Direct Hire caregiver lands on My Schedule and every EOR caregiver (Fixed or Flexible scheduling) on My clients.
-- The screen needs the signed-in caregiver's own hire type and nothing else: 'eor', 'direct_hire', or null when it is not set or the person has no caregiver record here.
-- It answers only for the signed-in person. It decides no access: which screens and records a caregiver may open is unchanged.
-- Rollback: pending/rollback/0182_my_hire_type.down.sql

create function ogevia_api.my_hire_type(p_organization_id uuid) returns text
language sql stable security definer set search_path = ogevia, pg_temp as $$
  select c.hire_type::text from ogevia.caregiver_records c
   where c.organization_id = p_organization_id and c.linked_user_id = ogevia.require_actor() and c.deleted_at is null
   order by c.created_at limit 1;
$$;
revoke all on function ogevia_api.my_hire_type(uuid) from public;
grant execute on function ogevia_api.my_hire_type(uuid) to ogevia_app;
