-- Rollback of 0183 (PENDING). The requests are dropped with their table; their audit events stay. No assignment, shift or visit was ever changed by a request.
drop function if exists ogevia_api.decide_assignment_change_request(uuid, uuid, text, text, uuid, date, text);
drop function if exists ogevia_api.list_assignment_change_requests(uuid);
drop function if exists ogevia_api.reply_assignment_change_request(uuid, uuid, text);
drop function if exists ogevia_api.submit_assignment_change_request(uuid, text, uuid, date, text, text, uuid);
drop function if exists ogevia.caregiver_is_assigned(uuid, uuid, uuid);
drop function if exists ogevia.requesting_caregiver(uuid);
drop table if exists ogevia.assignment_change_requests;
