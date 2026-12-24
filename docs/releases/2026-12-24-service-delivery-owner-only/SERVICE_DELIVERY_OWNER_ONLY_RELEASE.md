# serviceDelivery: Owner-only controlled release (production activation record)

> Revision 2026-12-24 (consolidated build, branch `claude/service-delivery-consolidated`): the route set is now 13 (three Concurrent Care routes added, production 386 -> 399) and `SERVICE_DELIVERY_ACCESS` accepts `owner` (default), `management` (office routes follow their own permissions; caregiver routes stay closed) or `all`. The consolidated production release also needs migration 0161, so it is a full release (see the consolidated acceptance checklist), not only this step.

Status: PREPARED, NOT RUN in production. Owner approval of TEST acceptance is required first.
TEST: activated 2026-12-24 (release `20ddd5a2`, `POST-DEPLOY CHECK OK`); Owner acceptance tests pending.
Owner decision 2026-12-24: Owner-only mode is an initial controlled release, **not** completion of the Service Delivery requirement.

## What the production step changes (and nothing else)
`production-r2-release.sh servicedelivery` (typed `ENABLE-PRODUCTION-SERVICE-DELIVERY-OWNER-ONLY`):
- adds exactly the 13 routes below (production 386 -> 399), each requiring a sign-in;
- adds one Handler setting `SERVICE_DELIVERY_ACCESS=owner`.
It refuses anything else: another resource type, a changed Handler property, a changed IAM statement, a changed schedule, an existing route, a wrong live route count, a ledger not attested at 0160. The change set is checked again before it executes (10 route adds plus one Handler environment modification, no replacement, no removal). No database change, no migration, no email setting, no IAM change, no feature-switch change, no web build change.
Rollback `rollback-servicedelivery` (typed `ROLLBACK-PRODUCTION-SERVICE-DELIVERY`) restores the template captured just before the step: the 13 routes and the setting go away at once. Plans, concurrent-care settings and time-change notes already saved stay in the database (not deleted).

## Function register (state after the Owner-only release)
| Function | Route(s) | Class | State in Owner-only mode |
|---|---|---|---|
| Planned usage (utilisation view) | GET /v1/utilisation | admin | ENABLED for the agency Owner only |
| Planned usage settings | POST /v1/utilisation/settings | admin | ENABLED for the agency Owner only |
| Planned usage plans | POST /v1/utilisation/plans | admin | ENABLED for the agency Owner only |
| Service delivery screen | GET /v1/service-delivery | admin | ENABLED for the agency Owner only |
| Concurrent-care rule (read) | GET /v1/service-concurrent-care | admin | ENABLED for the agency Owner only |
| Concurrent-care rule (set) | POST /v1/services/{serviceId}/concurrent-care | admin | ENABLED for the agency Owner only |
| Same-day time-change note (list) | GET /v1/visits/{visitId}/time-changes | admin | ENABLED for the agency Owner only |
| Same-day time-change note (add) | POST /v1/visits/{visitId}/time-change | admin | ENABLED for the agency Owner only |
| Concurrent Care overview / hours / commands | GET /v1/concurrent-care, GET /v1/concurrent-care/hours, POST /v1/concurrent-care/commands | admin | ENABLED for the agency Owner only (management mode: each action follows its own database permission) |
| My pickup decisions (caregiver) | GET /v1/my-pickup-decisions | caregiver | RESTRICTED: answers 403 to everyone |
| Unscheduled manual punch (caregiver) | POST /v1/visit-punch/unscheduled | caregiver | RESTRICTED: answers 403 to everyone |
| Authorized Managers and office staff using the 8 admin functions | the 8 admin routes | admin | RESTRICTED: 403 (Owner role only) |
| Caregiver Start/End service, My shifts | existing routes | n/a | UNCHANGED (existing behaviour) |

## NOT COMPLETE: remaining activation requirements (do not classify as done)
1. **Authorized Managers and office staff** use of the 8 administrative functions. Needs `SERVICE_DELIVERY_ACCESS=all` (the routes then follow their own database permission checks). Requires Owner acceptance on TEST of the Manager and office-staff views first. NOT BUILT as a production step: a small reviewed step (Handler environment value only) must be added, tested and approved.
2. **Caregiver pickup decisions** (`GET /v1/my-pickup-decisions`). Same switch (`all`); needs TEST acceptance on a caregiver phone (the pickup-decision list, accept or decline flows already accepted elsewhere must not regress).
3. **Unscheduled caregiver punches** (`POST /v1/visit-punch/unscheduled`). Same switch (`all`); this changes caregiver punch behaviour and needs its own TEST acceptance, including the provisional-visit label, required reason, authorization effect and the review queue.
Note: `all` is one setting for both admin and caregiver classes. If the Owner wants Managers first and caregivers later, that needs a code change (a third mode) and is a separate decision.
These stay open in `docs/releases/2026-12-23-release-completion-register/release-completion-register.tsv` (row `SD-REMAINING-ACTIVATION`).

## Execution sequence (production, owner-run in CloudShell, only after TEST acceptance and PR merge)
Setup block: the same as the code/family steps, at the commit that contains this tooling (the setup block is issued with the merge). Then:
```
cd /tmp/cg && export OGEVIA_EXPECT_ROUTES=386 OGEVIA_LEDGER_ATTESTED=0160 && bash $REPO/infra/aws/scripts/production-r2-release.sh servicedelivery
```
Expected: `PRODUCTION SERVICE DELIVERY ON (Owner-only): 399 routes`. Verify read-only with `PRD_PARENT_PORTAL_READ.sh` (399 routes).
Rollback: `bash $REPO/infra/aws/scripts/production-r2-release.sh rollback-servicedelivery`.

## Noted, not a task today
`Ogevia-prod-ServiceVerificationApi` synthesizes 420 of 500 CloudFormation resources (register row `FUT-CFN-RESOURCE-LIMIT`).
