-- Rollback of 0181 (PENDING). The guard, the functions and the reinstatement records are dropped: a resigned or terminated caregiver is reactivated as before (0166).
-- Uploaded forms stay: they are ordinary staff documents. A document type this migration created is removed only when no document uses it; otherwise it stays as an
-- ordinary type. A hire date set by a reapplication stays (the audit event caregiver.hire_date_set holds the earlier date).
drop trigger if exists caregiver_reinstatement_guard on ogevia.caregiver_records;
drop function if exists ogevia.caregiver_reinstatement_guard();
drop function if exists ogevia_api.record_caregiver_reinstatement(uuid, uuid, date, text[], text);
drop function if exists ogevia_api.get_caregiver_reinstatement(uuid, uuid);
drop function if exists ogevia.caregiver_reinstatement_state(uuid, uuid);
drop function if exists ogevia.ensure_reinstatement_document_types(uuid);
drop table if exists ogevia.caregiver_reinstatements;
delete from ogevia.document_types t
 where t.reinstatement_form is not null
   and not exists (select 1 from ogevia.staff_documents d where d.document_type_id = t.id)
   and exists (select 1 from ogevia.audit_events a where a.entity_id = t.id and a.action = 'document_type.created' and a.after_state ->> 'source' = 'reinstatement_0181');
drop index if exists ogevia.document_types_reinstatement_form_idx;
alter table ogevia.document_types drop column if exists reinstatement_form;
