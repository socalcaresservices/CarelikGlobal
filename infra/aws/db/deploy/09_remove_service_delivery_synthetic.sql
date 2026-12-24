-- Removes the effect of 08_seed_service_delivery_synthetic.sql from TEST: cancels every FUTURE, still-scheduled shift of the clients named "SD Synthetic *" through the application function
-- (so reservations are released and the audit trail is written). It deletes nothing: the labeled synthetic clients, any visits already recorded and the audit history stay, clearly labeled synthetic.
--   psql "$DEMO_DB_URL" -v org_slug=<agency slug> -f 09_remove_service_delivery_synthetic.sql
-- REFUSES any database that is not named ogevia_sv_test.
\set ON_ERROR_STOP on
\if :{?org_slug} \else \echo 'usage: psql <db> -v org_slug=<slug> -f 09_remove_service_delivery_synthetic.sql' \quit \endif
select set_config('sd.org_slug', :'org_slug', false) \gset
do $$
declare v_org uuid; v_actor_sub text; r record; v_n int := 0;
begin
  if current_database() <> 'ogevia_sv_test' then raise exception 'REFUSED: this script runs only in ogevia_sv_test (this database is %)', current_database(); end if;
  select id into v_org from ogevia.organizations where slug = current_setting('sd.org_slug');
  if v_org is null then raise exception 'No agency with slug %', current_setting('sd.org_slug'); end if;
  select u.cognito_sub into v_actor_sub from ogevia.organization_memberships m join ogevia.app_users u on u.id = m.user_id
   where m.organization_id = v_org and m.role = 'organization_owner' and m.status = 'active' order by m.created_at limit 1;
  for r in select s.id from ogevia.shifts s join ogevia.client_private_names n on n.client_id = s.client_id
            where s.organization_id = v_org and n.legal_first_name = 'SD Synthetic' and s.status = 'scheduled' and s.starts_at > now()
              and not exists (select 1 from ogevia.service_visits v where v.scheduled_shift_id = s.id and v.status not in ('voided', 'corrected')) loop
    set local role ogevia_app;
    perform ogevia_api.begin_request(v_actor_sub, gen_random_uuid());
    perform ogevia_api.cancel_shift(v_org, r.id, 'Synthetic acceptance data removed', null);
    reset role;
    v_n := v_n + 1;
  end loop;
  raise notice 'cancelled % future synthetic shift(s)', v_n;
end
$$;
