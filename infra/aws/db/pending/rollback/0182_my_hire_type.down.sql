-- Rollback of 0182 (PENDING). The screen then sends every caregiver to My clients, as before.
drop function if exists ogevia_api.my_hire_type(uuid);
