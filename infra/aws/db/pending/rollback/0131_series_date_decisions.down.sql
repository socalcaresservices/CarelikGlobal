-- 0131 rollback (PENDING). Drops the decision functions and the decision table WITH its rows (the audit rows already written stay). Shifts created by a decision stay as ordinary shifts of their series.
drop function if exists ogevia_api.decide_series_dates(uuid, uuid, jsonb, uuid);
drop function if exists ogevia_api.list_series_date_decisions(uuid, uuid);
drop table if exists ogevia.shift_series_date_decisions;
