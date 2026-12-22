-- Rollback of 0150: drops the function only. Punch rows it wrote stay (visit_punches is append-only evidence); no table or column was added.
drop function if exists ogevia_api.record_unscheduled_manual_start(uuid, uuid, uuid, text, numeric, numeric, integer, uuid);
