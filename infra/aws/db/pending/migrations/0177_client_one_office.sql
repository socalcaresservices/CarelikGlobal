-- 0177 (PENDING: infra/aws/db/pending) | CLASS: FUNCTION + TRIGGER. No table, column or existing row is added, changed or removed. Needs 0111, 0132, 0171.
-- G10: a client has one office. New and changed records only: a client can never GAIN a second office, or lose the only one; clients that already have
--   several (or none) keep their rows until the Owner chooses (docs/releases/2027-01-cleanup/step1/G10-client-offices.sql lists them).
--   An agency with exactly one active office gives it to every new client; with several, a new client is refused without one. Caregivers are not affected (one primary office, may have more).
-- G12: hours and office totals belong to the client's PRIMARY office, so a client with two legacy offices is counted once.
-- Rollback: pending/rollback/0177_client_one_office.down.sql (run it before rolling back 0171, 0161, 0132, 0125 or 0111).

create function ogevia.client_one_office_guard() returns trigger language plpgsql security definer set search_path = ogevia, pg_temp as $$
begin
  if new.client_id is null then return new; end if;
  perform pg_advisory_xact_lock(hashtextextended('client_office:' || new.client_id::text, 0));   -- two saves at once: the second waits, then sees the first
  -- an office the client already has may be written again (primary swaps on legacy records); only a NEW second office is refused
  if exists (select 1 from ogevia.office_assignments a where a.client_id = new.client_id and a.id <> new.id and a.office_id <> new.office_id)
     and not exists (select 1 from ogevia.office_assignments a where a.client_id = new.client_id and a.office_id = new.office_id) then
    raise exception 'A client has one office. Change the office instead of adding another.' using errcode = 'OGV22';
  end if;
  return new;
end;
$$;
create trigger client_one_office_guard before insert or update of client_id, office_id on ogevia.office_assignments
  for each row execute function ogevia.client_one_office_guard();

create function ogevia.client_keeps_office_guard() returns trigger language plpgsql security definer set search_path = ogevia, pg_temp as $$
begin
  if old.client_id is null then return null; end if;
  if not exists (select 1 from ogevia.office_assignments a where a.client_id = old.client_id)
     and exists (select 1 from ogevia.clients c where c.id = old.client_id and c.deleted_at is null)
     and exists (select 1 from ogevia.offices o where o.organization_id = old.organization_id and o.is_active) then
    raise exception 'A client needs an office. Choose the new office instead of removing this one.' using errcode = 'OGV22';
  end if;
  return null;
end;
$$;
create constraint trigger client_keeps_office_guard after delete on ogevia.office_assignments
  deferrable initially deferred for each row execute function ogevia.client_keeps_office_guard();

create function ogevia.client_only_office_default() returns trigger language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare v_actor uuid := ogevia.current_user_id(); v_office uuid; v_ids uuid[];
begin
  if v_actor is null then return null; end if;
  select array_agg(o.id) into v_ids from ogevia.offices o where o.organization_id = new.organization_id and o.is_active;
  if cardinality(v_ids) = 1 then v_office := v_ids[1];
  elsif ogevia.selected_office() = any (v_ids) and ogevia.office_granted(new.organization_id, ogevia.selected_office(), true) then v_office := ogevia.selected_office();   -- the header Office box (file import)
  else return null;
  end if;
  insert into ogevia.office_assignments (organization_id, client_id, office_id, is_primary, assigned_by) values (new.organization_id, new.id, v_office, true, v_actor);
  update ogevia.clients set responsible_office_id = v_office where id = new.id;
  return null;
end;
$$;
create trigger client_only_office_default after insert on ogevia.clients for each row execute function ogevia.client_only_office_default();

-- G10: with several active offices a new client is not saved without one. Checked at commit, so the office may be given by a later statement of the same save.
create function ogevia.client_needs_office_guard() returns trigger language plpgsql security definer set search_path = ogevia, pg_temp as $$
begin
  if ogevia.current_user_id() is null then return null; end if;
  if (select count(*) from ogevia.offices o where o.organization_id = new.organization_id and o.is_active) > 1
     and exists (select 1 from ogevia.clients c where c.id = new.id and c.deleted_at is null)
     and not exists (select 1 from ogevia.office_assignments a where a.client_id = new.id) then
    raise exception 'Choose an office for this client. For a file import, choose it in the Office box at the top.' using errcode = 'OGV22';
  end if;
  return null;
end;
$$;
create constraint trigger client_needs_office_guard after insert on ogevia.clients
  deferrable initially deferred for each row execute function ogevia.client_needs_office_guard();

-- G12. The three functions are edited in place so that every later change to them is kept; each edit must match or the migration stops.
do $g12$
declare e record; v_def text; v_new text;
begin
  for e in
    select p.oid, x.old_text, x.new_text from (values
      ('get_utilisation_overview', 'oa.client_id = s.client_id and oa.office_id = p_office_id)',
                                   'oa.client_id = s.client_id and oa.office_id = p_office_id and oa.is_primary)'),
      ('get_utilisation_overview', 'and not (p_office_id is not null and p_no_office)',
                                   'and not (p_office_id is not null and p_no_office)
      /*0177*/ and (not exists (select 1 from ogevia.offices so where so.id = ogevia.selected_office() and so.organization_id = p_organization_id) or exists (select 1 from ogevia.office_assignments sa where sa.client_id = s.client_id and sa.office_id = ogevia.selected_office() and sa.is_primary))'),
      ('list_authorization_worklist', 'and (p_office_id is null or o.id = p_office_id)',
                                   'and (p_office_id is null or o.id = p_office_id)
     /*0177*/ and (not exists (select 1 from ogevia.offices so where so.id = ogevia.selected_office() and so.organization_id = p_organization_id) or o.id = ogevia.selected_office())'),
      ('list_offices', 'a.office_id = o.id and c.deleted_at is null)', 'a.office_id = o.id and a.is_primary and c.deleted_at is null)')
    ) x(fn, old_text, new_text)
    join pg_proc p on p.proname in (x.fn, 'unscoped_' || x.fn) and position(x.old_text in p.prosrc) > 0
    join pg_namespace n on n.oid = p.pronamespace and n.nspname in ('ogevia', 'ogevia_api')
  loop
    v_def := pg_get_functiondef(e.oid);
    v_new := replace(v_def, e.old_text, e.new_text);
    execute v_new;
  end loop;
  if (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('ogevia', 'ogevia_api')
        and (position('oa.office_id = p_office_id and oa.is_primary' in p.prosrc) > 0 or position('/*0177*/' in p.prosrc) > 0 or position('a.is_primary and c.deleted_at is null' in p.prosrc) > 0)) <> 3 then
    raise exception '0177: an office total function did not match';
  end if;
end;
$g12$;

revoke all on function ogevia.client_one_office_guard() from public;
revoke all on function ogevia.client_keeps_office_guard() from public;
revoke all on function ogevia.client_only_office_default() from public;
revoke all on function ogevia.client_needs_office_guard() from public;
