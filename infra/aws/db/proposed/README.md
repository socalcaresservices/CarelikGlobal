# Proposed migrations (NOT part of any pinned release set)

Files here are written and tested but are **not** in `pending/`, so they are not covered by the release pin
(`PROPOSED_INTEGRATED_PINS_*.json`, which fixes the exact pending set 0103..0155). Moving one into `pending/` changes
the pinned release and needs the owner's authorization and a re-pin. Nothing here has been applied to any database.

| File | Why | Test |
|---|---|---|
| 0156_appearance_not_for_caregivers | Caregivers cannot change appearance or chart settings (owner correction 2026-12-23); server-side refusal | `db/test/appearance-caregiver-0156.db.test.ts` |
