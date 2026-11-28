-- 0127 rollback (PENDING). Restores the 0126 preview and punch functions and the 0124 register function, then removes what 0127 added.
-- DATA: the QR links (home_label_qr_links) and the visit_punches.channel values are dropped with their contents; punches themselves stay. Printed QR codes stop working (the NFC links are untouched).
drop function ogevia_api.get_home_label_qr_link(uuid, uuid);
drop function ogevia_api.record_punch(text, uuid, text, uuid, uuid, numeric, numeric, integer, uuid, boolean);
drop function ogevia_api.preview_home_label(text);
alter function ogevia_api.preview_home_label_core(text) rename to preview_home_label;
alter function ogevia_api.record_punch_core(text, uuid, text, uuid, uuid, numeric, numeric, integer, uuid, boolean) rename to record_punch;
grant execute on function ogevia_api.preview_home_label(text) to ogevia_app;
grant execute on function ogevia_api.record_punch(text, uuid, text, uuid, uuid, numeric, numeric, integer, uuid, boolean) to ogevia_app;
create or replace function ogevia_api.register_home_labels(p_organization_id uuid, p_labels jsonb)
returns uuid language plpgsql security definer set search_path = ogevia, pg_temp as $$
declare
  v_actor uuid := ogevia.require_actor();
  v_batch uuid := gen_random_uuid();
  v_item jsonb;
  v_id uuid;
begin
  if not ogevia.has_permission(p_organization_id, 'clients.manage') then raise exception 'You do not have permission to register labels' using errcode = 'OGA03'; end if;
  if jsonb_typeof(p_labels) <> 'array' or jsonb_array_length(p_labels) not between 1 and 500 then raise exception 'Register between 1 and 500 labels at a time' using errcode = 'OGV22'; end if;
  for v_item in select * from jsonb_array_elements(p_labels) loop
    insert into ogevia.home_labels (organization_id, label_code, batch_id, token_hash, sealed_token, created_by)
    values (p_organization_id, v_item ->> 'code', v_batch, v_item ->> 'hash', v_item ->> 'sealed', v_actor)
    returning id into v_id;
    insert into ogevia.home_label_events (organization_id, label_id, action, actor_user_id) values (p_organization_id, v_id, 'registered', v_actor);
  end loop;
  perform ogevia.write_audit(p_organization_id, 'home_labels.registered', 'home_labels', v_batch, null, jsonb_build_object('count', jsonb_array_length(p_labels)), null);
  return v_batch;
end;
$$;

-- Tap, scan or type the sticker ID, choose the client service location. A label is found only inside the caller's own agency; anything else reads as "not found".
create or replace function ogevia_api.resolve_home_label_code(p_organization_id uuid, p_token_hash text)
returns table (label_id uuid, label_code text, status text)
language plpgsql stable security definer set search_path = ogevia, pg_temp as $$
begin
  perform ogevia.require_actor();
  if not ogevia.has_permission(p_organization_id, 'clients.manage') then raise exception 'You do not have permission to assign labels' using errcode = 'OGA03'; end if;
  return query select h.id, h.label_code, h.status from ogevia.home_labels h where h.organization_id = p_organization_id and h.token_hash = p_token_hash;
  if not found then raise exception 'Label not found for your agency' using errcode = 'OGN04'; end if;
end;
$$;
drop trigger home_labels_revoke_qr on ogevia.home_labels;
drop function ogevia.hl_revoke_qr();
drop function ogevia.label_channel(text);
alter table ogevia.visit_punches alter column channel drop default;
alter table ogevia.visit_punches drop column channel;
drop table ogevia.home_label_qr_links;
