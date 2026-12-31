-- Rollback of 0186 (PENDING). Removes the swap function; shifts already swapped keep their caregivers and history.
drop function if exists ogevia_api.swap_shift_caregivers(uuid, jsonb, text);
