-- Rollback of 0147. Refuses while any agency has saved utilisation settings (they are configuration the agency chose).
do $$ begin
  if exists (select 1 from ogevia.utilisation_settings) or exists (select 1 from ogevia.utilisation_plans) then raise exception '0147 rollback refused: utilisation settings or planned targets exist' using errcode = 'OGC09'; end if;
end $$;
drop function ogevia_api.save_utilisation_plan(uuid, uuid, uuid, integer, text);
drop function ogevia_api.get_monthly_utilisation(uuid, date, date, uuid, uuid);
drop function ogevia_api.save_utilisation_settings(uuid, integer[], integer, integer);
drop function ogevia_api.get_utilisation_settings(uuid);
drop table ogevia.utilisation_plans;
drop table ogevia.utilisation_settings;
