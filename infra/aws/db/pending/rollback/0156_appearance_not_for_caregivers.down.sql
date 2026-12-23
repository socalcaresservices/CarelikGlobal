-- Rollback of 0156: restores the 0056 ogevia_api.set_my_appearance (any member, caregivers included). LOGIC ONLY: no data was changed by 0156.
create or replace function ogevia_api.set_my_appearance(
  p_organization_id uuid, p_background text, p_accent text, p_density text, p_text_size text, p_chart_type text, p_layout text
)
returns jsonb
language plpgsql
security definer
set search_path = ogevia, pg_temp
as $$
declare v_actor uuid := ogevia.require_actor();
begin
  if not ogevia.is_active_member(p_organization_id) then raise exception 'Organization not found' using errcode = 'OGN04'; end if;
  if (p_background is not null and p_background not in ('light', 'white', 'gray', 'dark'))
     or (p_accent is not null and p_accent not in ('teal', 'blue', 'indigo', 'plum', 'rust'))
     or (p_density is not null and p_density not in ('comfortable', 'compact'))
     or (p_text_size is not null and p_text_size not in ('standard', 'large'))
     or (p_chart_type is not null and p_chart_type not in ('bar', 'line', 'donut'))
     or (p_layout is not null and p_layout not in ('standard', 'minimal')) then
    raise exception 'That appearance choice is not available' using errcode = 'OGV22';
  end if;
  insert into ogevia.user_appearance (organization_id, user_id, background, accent, density, text_size, chart_type, layout)
  values (p_organization_id, v_actor, p_background, p_accent, p_density, p_text_size, p_chart_type, p_layout)
  on conflict (organization_id, user_id) do update
    set background = excluded.background, accent = excluded.accent, density = excluded.density, text_size = excluded.text_size,
        chart_type = excluded.chart_type, layout = excluded.layout, updated_at = now();
  return ogevia_api.get_appearance(p_organization_id);
end;
$$;
