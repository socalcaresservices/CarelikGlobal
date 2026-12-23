# The `serviceDelivery` release switch and what activates on deploy (PREPARED; nothing deployed)

Owner decision 2026-12-22 (Option 1): the ten new API routes of migrations 0145-0154 and their web functionality get their own switch, default OFF. `homeLabels` stays ON and keeps everything it had.

## What the switch controls
| Layer | Gated by `serviceDelivery` (default OFF) | Evidence |
|---|---|---|
| API routes (CDK route table, `features.serviceDelivery`, OFF in every environment config) | `GET /v1/utilisation`, `GET /v1/service-delivery`, `GET /v1/service-concurrent-care`, `GET /v1/my-pickup-decisions`, `GET /v1/visits/{visitId}/time-changes`, `POST /v1/visit-punch/unscheduled`, `POST /v1/services/{serviceId}/concurrent-care`, `POST /v1/visits/{visitId}/time-change`, `POST /v1/utilisation/settings`, `POST /v1/utilisation/plans` (10; all JWT). `homeLabels` is back to its 29 routes. | `infra/aws/test/service-delivery-switch.test.ts` (real CDK synthesis: OFF everywhere; homeLabels ON adds none; ON adds exactly the ten; nothing else differs); `home-labels-switch.test.ts` (29) |
| Web menu | Planned usage, Service delivery | `service-delivery-switch.test.tsx` |
| Web direct links | `/planned-usage`, `/service-delivery` show "This screen is not turned on for your agency yet." and request none of the page's data | same |
| Web Services page | the two-caregivers-at-once control (and its read) | same + `services-concurrent-care.test.tsx` |
| Web client calendar / Care Match | the authorised-delivered-available hours line | same + `planned-usage.test.tsx` |
| Web Dashboard > Utilisation | planned-usage follow-ups | `planned-usage.test.tsx` |
| Web visit review | same-day time-change note card | `visit-review.test.tsx` (ON and OFF) |
| Web caregiver My shifts | "what happened to my pickup requests" | `cg-batch3.test.tsx` (ON and OFF) |
| Web caregiver Start / End Service | the verified manual punch path (including the unscheduled start). It needs BOTH `homeLabels` and `serviceDelivery`. With `serviceDelivery` OFF, Start/End keep `/v1/visits` and `/v1/visits/{id}/end` exactly as before this release. | `sv-backend-aws.test.ts` |

How the web decides: it probes `GET /v1/utilisation` (office) or `GET /v1/my-pickup-decisions` (caregiver punch path). Only 404 (no such route) or 403 means OFF. Any other failure is NOT read as OFF (the screen shows its own error). Both switches must be available for the punch path and for every screen.

## Audit: what else changes when this release is deployed (not protected by the new switch)
Classification is from the code diff against the application that TEST runs today (`83b855d7`, same application files as the pinned `f47d3349`; INFERRED, confirm with `TEST_POST_DEPLOY_CHECK.sh`'s sibling read of the served build version).

### A. Already live on TEST now, from the migrations applied on 2026-12-22 (the database is ahead of the application; the new switch cannot turn these off; undo = `TEST_PENDING_LEDGER.sh rollback <n>`)
| Migration | Behaviour already active on TEST |
|---|---|
| 0145 | `list_missing_scheduled_visits` replaced: the missing-visits list uses the one classification (output shape unchanged) |
| 0146 | same-day time change: an early or late arrival on the same local day opens the one matching shift |
| 0148 / 0149 | `record_punch` gains a `channel` (the old 9-argument signature is kept, so the currently deployed API still works), `client_qr_checkin` accepts location and a retry key (old 4-argument calls still work), assigned-clients list gains next-shift fields |
| 0152 | an EXACT duplicate scheduled shift (same caregiver, client, service, times) is now refused on new or changed shifts |
| 0153 | Service checks cannot be turned On while a caregiver/service pair in use has no reviewed approval |
| 0154 | a shift that overlaps another for the same client and service is refused unless the service allows two caregivers at once (default Off; every service is Off on TEST: verified). Applies to new or moved shifts only. |
Not active until the routes exist (switch ON): 0147 utilisation tables/functions, 0150 unscheduled punch function, 0151 pickup-decisions read.

### B. Activates when the new Handler and web are deployed, with `serviceDelivery` OFF (no new switch protects these)
| Area | What changes | Risk to existing function |
|---|---|---|
| Handler: client names | Visit register, exceptions, unsigned visits, missing visits, family-signing, reports gain `clientName`/`duplicateName` only for callers with `clients.names.read`; the code stays | low: additive, permission-checked; privacy rules unchanged |
| Handler: monthly summary | optional `serviceId` filter; absent = as before | none |
| Handler: `/v1/checkin` (QR) and `/v1/label-punch` | QR End now requires a retry key (it already did for Start); location and `channel` are passed through; an NFC punch is recorded as channel `nfc` | an out-of-date browser tab (open before the deploy) that sends a QR End without a key gets a 400 until it reloads |
| Web: Dashboard shell (Operations, Utilisation, Trends, Financial tabs), KPI cards, Workforce tab, Reports hub, county and office filters, global search, Care Match, client calendar list view, action-queue tiers, accounts page, branding, appearance and chart settings | new screens and layouts on existing read routes (`/v1/reports/utilisation` and others that already exist) | no new route and no write; role-gated by existing permissions; reviewed in the 2026-12-22 screenshots; it changes what staff see on day one |
| Web: caregiver app | four-tab bar, today / next-action landing on My Schedule, Spanish across the portal, recent visits, names instead of codes | this changes what caregivers see; test with a caregiver account |
| Web: Parent Portal | mobile bottom bar, signing panel, Spanish error text | unchanged routes |
| Web: NFC / QR / sticker pages (`/l`, `/checkin`, Home stickers) | per-sticker QR (`?src=qr`), phone-location basis, shared location helper | behind `homeLabels` (ON in TEST), so active at deploy; the owner's NFC test on 2026-12-20 predates these edits |

### C. Cannot become active at deploy
The ten routes (no route exists, so no request can reach them), the unscheduled punch, the verified manual Start/End path, concurrent-care edits, utilisation settings and plans, time-change notes.

### Recommendation on B
B is web and read-path change that was reviewed as the release content (PR #156 and the completion work). The only B item with a state-changing effect is the QR/NFC edits, which sit behind the already-ON `homeLabels`. If you want them dormant too, they would need their own switch (another code change, new commit and pin). I have NOT done that; it is your decision.
