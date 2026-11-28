-- AGENCY ONBOARDING (operator procedure). Run as the RDS master user, AFTER migrations. The ONE parameterized procedure for adding an agency (organization) and its first owner.
-- It replaces nothing already deployed: 12_/13_prd_bootstrap_* created the first production tenant (SoCal Care Services) and are history, not a template.
--
--   psql -X -v ON_ERROR_STOP=1 -d <database> \
--        -v expected_db=ogevia_sv_test -v agency_slug=<slug> -v agency_name='<display name>' -v agency_timezone=America/Los_Angeles \
--        -v owner_sub=<cognito sub of the NEW dedicated owner> -v owner_name='<display name or empty>' -v approval_ref=<owner approval reference> \
--        -f 17_onboard_agency.sql
--
-- Safety (all inside ONE transaction; any failure rolls everything back):
--   * the connected database must equal :expected_db, and PRODUCTION (ogevia_prd) is refused: creating production agencies is not approved yet;
--   * the slug is validated (lowercase letters, digits and hyphens, 3-40 chars, not reserved) and must be new; re-running with the same slug, name and owner is a no-op
--     ("ALREADY ONBOARDED"); a slug that exists with anything else is refused, never merged;
--   * the owner is a dedicated sign-in: a sign-in that already belongs to ANY other agency is refused (no reuse of another agency's administrator identity);
--   * the new agency must come out EMPTY: in every organization-scoped table the only rows are its owner membership (1), its audit events and the default caregiver onboarding
--     checklist (5 rows, created by the organizations trigger). Zero clients, caregivers, shifts, visits, authorizations, reservations. Otherwise the transaction aborts;
--   * audit events: agency.created and agency.owner_assigned (actor = operator, approval reference recorded; no email, no sign-in id);
--   * only counts are printed.
\set ON_ERROR_STOP on
\if :{?expected_db}
\else
  do $$ begin raise exception 'Missing -v expected_db=<database name>'; end $$;
\endif
\if :{?agency_slug}
\else
  do $$ begin raise exception 'Missing -v agency_slug=<slug>'; end $$;
\endif
\if :{?agency_name}
\else
  do $$ begin raise exception 'Missing -v agency_name=<display name>'; end $$;
\endif
\if :{?agency_timezone}
\else
  do $$ begin raise exception 'Missing -v agency_timezone=<IANA zone>'; end $$;
\endif
\if :{?owner_sub}
\else
  do $$ begin raise exception 'Missing -v owner_sub=<cognito sub of the new owner>'; end $$;
\endif
\if :{?owner_name}
\else
  do $$ begin raise exception 'Missing -v owner_name=<display name or empty>'; end $$;
\endif
\if :{?approval_ref}
\else
  do $$ begin raise exception 'Missing -v approval_ref=<owner approval reference>'; end $$;
\endif
begin;
-- psql does not interpolate variables inside $$ bodies; pass them as transaction-local settings.
select set_config('ogevia.onb_expected_db', :'expected_db', true), set_config('ogevia.onb_slug', :'agency_slug', true), set_config('ogevia.onb_name', :'agency_name', true),
       set_config('ogevia.onb_tz', :'agency_timezone', true), set_config('ogevia.onb_sub', :'owner_sub', true), set_config('ogevia.onb_owner_name', :'owner_name', true),
       set_config('ogevia.onb_ref', :'approval_ref', true) \gset onb_
do $$
declare
  c_default_requirements constant int := 5;   -- the approved default checklist (0054 ensure_onboarding_defaults)
  v_db text := current_setting('ogevia.onb_expected_db');
  v_slug text := current_setting('ogevia.onb_slug');
  v_name text := btrim(current_setting('ogevia.onb_name'));
  v_tz text := current_setting('ogevia.onb_tz');
  v_sub text := current_setting('ogevia.onb_sub');
  v_owner_name text := nullif(btrim(current_setting('ogevia.onb_owner_name')), '');
  v_ref text := current_setting('ogevia.onb_ref');
  v_org uuid; v_user uuid; v_existing ogevia.organizations%rowtype; v_member ogevia.organization_memberships%rowtype;
  v_other_orgs int; t text; n int; v_bad text := ''; v_summary text := '';
begin
  if v_db = 'ogevia_prd' or current_database() = 'ogevia_prd' then
    raise exception 'Refusing: creating agencies in PRODUCTION is not approved. See docs/releases/2026-10-22-test-agency-onboarding/PRODUCTION_ROLLOUT_REQUIREMENTS.md';
  end if;
  if current_database() <> v_db then raise exception 'Refusing: connected to %, but expected_db is %', current_database(), v_db; end if;
  if v_ref !~ '^[A-Za-z0-9._-]{6,64}$' then raise exception 'approval_ref must be 6-64 letters, digits, dot, underscore or hyphen'; end if;
  if v_slug !~ '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$' or v_slug ~ '--' then
    raise exception 'agency_slug must be 3-40 characters: lowercase letters, digits and single hyphens, starting and ending with a letter or digit';
  end if;
  if v_slug = any (array['app','admin','platform','www','api','demo','ogevia','carelik','support','status','login','auth','static','assets','test','prod','prd','staging','socal-care-services']) then
    raise exception 'agency_slug "%" is reserved', v_slug;
  end if;
  if length(v_name) not between 3 and 80 then raise exception 'agency_name must be 3-80 characters'; end if;
  if not exists (select 1 from pg_timezone_names where name = v_tz) then raise exception 'agency_timezone "%" is not a known IANA time zone', v_tz; end if;
  if v_sub !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then raise exception 'owner_sub must be a Cognito sub (UUID)'; end if;

  select * into v_existing from ogevia.organizations where lower(slug) = v_slug;
  if v_existing.id is not null then
    select u.id into v_user from ogevia.app_users u where u.cognito_sub = v_sub;
    select * into v_member from ogevia.organization_memberships m where m.organization_id = v_existing.id and m.user_id = v_user;
    if v_existing.display_name = v_name and v_existing.timezone = v_tz and v_member.id is not null and v_member.role = 'organization_owner' and v_member.status = 'active' then
      raise notice 'ALREADY ONBOARDED: agency "%" exists with this owner; nothing was changed', v_slug;
      return;
    end if;
    raise exception 'The slug "%" is already taken by a different agency or owner; nothing was changed. Choose another slug.', v_slug;
  end if;

  -- a dedicated owner: this sign-in must not already belong to any agency
  select count(*) into v_other_orgs from ogevia.organization_memberships m join ogevia.app_users u on u.id = m.user_id where u.cognito_sub = v_sub;
  if v_other_orgs > 0 then raise exception 'This owner sign-in already belongs to % agency(ies). A new agency needs its own dedicated owner; no identity is reused.', v_other_orgs; end if;

  insert into ogevia.organizations (slug, display_name, timezone) values (v_slug, v_name, v_tz) returning id into v_org;
  perform ogevia.write_audit(v_org, 'agency.created', 'organizations', v_org, null,
          jsonb_build_object('slug', v_slug, 'display_name', v_name, 'timezone', v_tz, 'approval_reference', v_ref, 'source', '17_onboard_agency.sql', 'database', current_database()), null);
  insert into ogevia.app_users (cognito_sub, display_name) values (v_sub, v_owner_name) on conflict (cognito_sub) do nothing;
  select id into v_user from ogevia.app_users where cognito_sub = v_sub;
  insert into ogevia.organization_memberships (organization_id, user_id, role, status) values (v_org, v_user, 'organization_owner', 'active');
  perform ogevia.write_audit(v_org, 'agency.owner_assigned', 'organizations', v_org, null,
          jsonb_build_object('user_id', v_user, 'role', 'organization_owner', 'approval_reference', v_ref, 'source', '17_onboard_agency.sql'), null);

  -- zero-state proof across EVERY organization-scoped table (the transaction aborts on any surprise)
  for t in select c.table_name from information_schema.columns c join information_schema.tables x on x.table_schema = c.table_schema and x.table_name = c.table_name
            where c.table_schema = 'ogevia' and c.column_name = 'organization_id' and x.table_type = 'BASE TABLE' order by 1 loop
    execute format('select count(*) from ogevia.%I where organization_id = $1', t) into n using v_org;
    if n > 0 then
      v_summary := v_summary || format('%s=%s ', t, n);
      if not ((t = 'organization_memberships' and n = 1) or (t = 'onboarding_requirements' and n = c_default_requirements) or (t = 'audit_events' and n = 2)) then v_bad := v_bad || format('%s=%s ', t, n); end if;
    end if;
  end loop;
  if v_bad <> '' then raise exception 'The new agency is not empty (%). Aborted; nothing was created.', v_bad; end if;
  raise notice 'ONBOARDED agency "%": rows in organization-scoped tables: %; every other table has 0 rows (clients, caregivers, shifts, visits, authorizations, reservations = 0)', v_slug, trim(v_summary);
end
$$;
commit;
select count(*) as agencies_now from ogevia.organizations;
