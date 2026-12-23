# Deployment-readiness report: application commit 237550c7 (default-Off `serviceDelivery` switch)

Status: IMPLEMENTED and TESTED locally. NOT pushed, NOT deployed, NOT activated. No migration, AWS call or production change was made.

| Check | Result |
|---|---|
| Web `vitest` (227 files) | 1,949 pass, 0 fail (includes 8 new switch OFF/ON UI tests, visit-review OFF case, backend punch-path OFF/ON) |
| Web `eslint`, `tsc` (pnpm lint, pnpm typecheck, all packages) | pass |
| `pnpm build` (6 tasks) | pass |
| sv-api `vitest` | 152 pass (13 files) |
| infra non-DB `vitest` | 1,142 pass (104 files) including: serviceDelivery switch via real CDK synthesis (OFF everywhere; homeLabels ON adds none; ON adds exactly the ten), home-labels route count 29, deploy script `OGEVIA_TARGET=off`, gate stage8u, post-deploy check, pin guard |
| infra DB `vitest` against PostgreSQL 18 (0103-0154) | 1,737 tests, all pass after pointing `pg_dump` at version 18 (one backup test failed only because this container's `pg_dump` is v16 against a v18 server) |
| Pin | `PROPOSED_INTEGRATED_PINS_237550c7.json`: `integrated_pins.py check` = PINS OK; routes 395 (homeLabels 29, serviceDelivery 10); serviceDelivery enabled in no environment config |

Answers to your requirements: (1) homeLabels stays ON and keeps its 29 routes; (3) with homeLabels ON and serviceDelivery OFF none of the ten routes exist and no new screen, control or request appears (tests above); (4) audit in `SERVICE_DELIVERY_SWITCH.md`: what activates on deploy anyway is the 0145-0154 database behaviour already on TEST, new Handler fields (client names etc.), the QR/NFC edits behind homeLabels and the web redesign; (5) tooling: `TEST_R2_N8_SWITCH.sh serviceDelivery` with `OGEVIA_TARGET=off`, gate stage8u, `TEST_POST_DEPLOY_CHECK.sh`, existing guards unchanged; (7) pin generated.

Not verified: any behaviour on AWS; the real TEST site; real-phone checks of the caregiver Start/End path with the switch OFF.
