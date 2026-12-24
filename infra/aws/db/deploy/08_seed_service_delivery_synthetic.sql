-- TEST (ogevia_sv_test) synthetic data for the Service Delivery / Planned Usage / Concurrent Care acceptance. SYNTHETIC ONLY: every client is named "SD Synthetic <letter>", payer "Synthetic Regional Center (SD acceptance)".
--
--   psql "$DEMO_DB_URL" -v org_slug=<agency slug> -v caregiver_code=<code of a caregiver who can sign in> [-v caregiver2_code=<code of a second caregiver>] -f 08_seed_service_delivery_synthetic.sql
--
-- REFUSES any database that is not named ogevia_sv_test (never production: ogevia_prd). Safe to run again: nothing that exists is duplicated and today's shifts are only created when absent.
-- Creates (through the real application functions, as the agency owner, so reservation, overlap and readiness rules apply):
--   SD Synthetic A  shift today, 2 hours, for the caregiver: arrive earlier or later than scheduled to test the SAME-DAY TIME CHANGE (then record the reason on Service delivery).
--   SD Synthetic B  an 80-hour monthly authorization and a planned-usage target of 80 hours with a short past shift: the Planned usage figures (authorized, planned, projected, remaining).
--   SD Synthetic C  an OPEN (unassigned) shift tomorrow: caregiver pickup decisions.
--   SD Synthetic D  (only with caregiver2_code) the same service and time as A for a second caregiver: tries the Concurrent Care rule. It is refused until an approval exists; that refusal is the test.
-- Sends no email or notification to a person (no invitation, no shift notice is requested by this script). Writes no audit rows by hand. Deletes nothing. Remove with 09_remove_service_delivery_synthetic.sql.
-- Do not run after 20:00 Pacific (today's shift must end the same day).
\set ON_ERROR_STOP on
\if :{?org_slug} \else \echo 'usage: psql <db> -v org_slug=<slug> -v caregiver_code=<code> [-v caregiver2_code=<code>] -f 08_seed_service_delivery_synthetic.sql' \quit \endif
\if :{?caregiver_code} \else \echo 'usage: psql <db> -v org_slug=<slug> -v caregiver_code=<code> [-v caregiver2_code=<code>] -f 08_seed_service_delivery_synthetic.sql' \quit \endif
\if :{?caregiver2_code} \else \set caregiver2_code '' \endif

select set_config('sd.org_slug', :'org_slug', false), set_config('sd.cg_code', :'caregiver_code', false), set_config('sd.cg2_code', :'caregiver2_code', false) \gset

do $$
declare
  v_org uuid; v_tz text; v_actor_sub text; v_service uuid; v_local timestamp; v_day date;
  v_cg uuid; v_cg_user uuid; v_cg2 uuid; v_cg2_user uuid;
  v_letters text[] := array['A', 'B', 'C', 'D']; v_l text; v_client uuid; v_start time; v_made int := 0; v_has_day boolean; v_has_any boolean;
begin
  if current_database() <> 'ogevia_sv_test' then raise exception 'REFUSED: this seed runs only in ogevia_sv_test (this database is %)', current_database(); end if;
  select id, coalesce(timezone, 'America/Los_Angeles') into v_org, v_tz from ogevia.organizations where slug = current_setting('sd.org_slug');
  if v_org is null then raise exception 'No agency with slug %', current_setting('sd.org_slug'); end if;
  select id, linked_user_id into v_cg, v_cg_user from ogevia.caregiver_records where organization_id = v_org and caregiver_code = current_setting('sd.cg_code') and deleted_at is null;
  if v_cg is null or v_cg_user is null then raise exception 'Caregiver % was not found or has no sign-in', current_setting('sd.cg_code'); end if;
  if current_setting('sd.cg2_code') <> '' then
    select id, linked_user_id into v_cg2, v_cg2_user from ogevia.caregiver_records where organization_id = v_org and caregiver_code = current_setting('sd.cg2_code') and deleted_at is null;
    if v_cg2 is null or v_cg2_user is null then raise exception 'Second caregiver % was not found or has no sign-in', current_setting('sd.cg2_code'); end if;
  end if;
  select u.cognito_sub into v_actor_sub from ogevia.organization_memberships m join ogevia.app_users u on u.id = m.user_id
   where m.organization_id = v_org and m.role = 'organization_owner' and m.status = 'active' order by m.created_at limit 1;
  if v_actor_sub is null then raise exception 'This agency has no active owner to act as'; end if;
  select id into v_service from ogevia.services where organization_id = v_org and is_active and deleted_at is null order by name limit 1;
  if v_service is null then raise exception 'This agency has no active service'; end if;
  v_local := now() at time zone v_tz; v_day := v_local::date;
  if v_local::time > time '20:00' then raise exception 'It is after 20:00 in the agency time zone; run this earlier so today''s shift ends today'; end if;

  foreach v_l in array v_letters loop
    if v_l = 'D' and v_cg2 is null then continue; end if;
    select c.id into v_client from ogevia.clients c join ogevia.client_private_names n on n.client_id = c.id
     where c.organization_id = v_org and n.legal_first_name = 'SD Synthetic' and n.legal_last_name = v_l;
    if v_client is null and v_l <> 'D' then
      insert into ogevia.clients (organization_id) values (v_org) returning id into v_client;
      set local role ogevia_app;
      perform ogevia_api.begin_request(v_actor_sub, gen_random_uuid());
      perform ogevia_api.set_client_legal_name(v_org, v_client, 'SD Synthetic', v_l, null);
      reset role;
      insert into ogevia.client_authorizations (organization_id, client_id, service_id, payer, monthly_authorized_minutes, period_start, period_end, hourly_rate_cents)
      values (v_org, v_client, v_service, 'Synthetic Regional Center (SD acceptance)', case when v_l = 'B' then 80 * 60 else 40 * 60 end, (date_trunc('month', now()) - interval '1 month')::date, (date_trunc('month', now()) + interval '3 months')::date, 3200);
      insert into ogevia.caregiver_assignments (organization_id, caregiver_user_id, caregiver_record_id, client_id, service_id, effective_start)
      values (v_org, v_cg_user, v_cg, v_client, v_service, (now() - interval '30 days')::date);
      if v_cg2 is not null then
        insert into ogevia.caregiver_assignments (organization_id, caregiver_user_id, caregiver_record_id, client_id, service_id, effective_start)
        values (v_org, v_cg2_user, v_cg2, v_client, v_service, (now() - interval '30 days')::date);
      end if;
      raise notice 'created synthetic client SD Synthetic %', v_l;
    end if;
    if v_l = 'D' then select c.id into v_client from ogevia.clients c join ogevia.client_private_names n on n.client_id = c.id where c.organization_id = v_org and n.legal_first_name = 'SD Synthetic' and n.legal_last_name = 'A'; end if;
    -- existence checks run as the migration role BEFORE switching to ogevia_app (which has no table access of its own)
    select exists (select 1 from ogevia.shifts s where s.client_id = v_client and s.status <> 'cancelled' and (s.starts_at at time zone v_tz)::date = v_day), exists (select 1 from ogevia.shifts s where s.client_id = v_client and s.status <> 'cancelled') into v_has_day, v_has_any;
    begin
      set local role ogevia_app;
      perform ogevia_api.begin_request(v_actor_sub, gen_random_uuid());
      if v_l = 'A' and v_local::time <= time '18:00' and not v_has_day then
        v_start := (date_trunc('minute', v_local) + interval '90 minutes')::time;
        perform 1 from ogevia_api.create_shift(v_org, v_client, v_service, v_day, v_start, v_start + interval '2 hours', v_cg, null); v_made := v_made + 1;
      elsif v_l = 'B' and not v_has_any then
        perform 1 from ogevia_api.create_shift(v_org, v_client, v_service, v_day + 1, time '09:00', time '13:00', v_cg, null); v_made := v_made + 1;
      elsif v_l = 'C' and not v_has_any then
        perform 1 from ogevia_api.create_shift(v_org, v_client, v_service, v_day + 1, time '10:00', time '12:00', null, null); v_made := v_made + 1;
      elsif v_l = 'D' and v_cg2 is not null then
        v_start := (date_trunc('minute', v_local) + interval '90 minutes')::time;
        perform 1 from ogevia_api.create_shift(v_org, v_client, v_service, v_day, v_start, v_start + interval '2 hours', v_cg2, null); v_made := v_made + 1;
      end if;
      reset role;
    exception when others then
      reset role;
      raise notice 'NOT created for SD Synthetic %: % (the application rule that refused it%)', v_l, sqlerrm, case when v_l = 'D' then ' - expected until a Concurrent Care approval exists' else '' end;
    end;
  end loop;
  raise notice 'done: % shift(s) created', v_made;
end
$$;
