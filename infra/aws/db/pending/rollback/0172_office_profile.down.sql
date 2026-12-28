-- Rollback of 0172 (PENDING). Drops the travel preferences, the office settings and the per-office service offerings (audit events stay).
drop function if exists ogevia_api.list_cpr_tb_receipts(uuid, uuid);
drop function if exists ogevia_api.set_caregiver_travel_preference(uuid, uuid, integer, text);
drop function if exists ogevia_api.get_caregiver_travel_preference(uuid, uuid);
drop function if exists ogevia_api.set_service_offices(uuid, uuid, uuid[]);
drop function if exists ogevia_api.set_office_settings(uuid, integer, uuid, boolean);
drop function if exists ogevia_api.get_office_profile(uuid);
drop table if exists ogevia.service_office_offerings;
drop table if exists ogevia.caregiver_travel_preferences;
drop table if exists ogevia.agency_office_settings;
