# Parent Portal controlled pilot: go-live assessment (2026-12-20)

**Status: ASSESSMENT ONLY. Nothing was deployed, merged or changed in production. No production system was inspected in this session (no AWS or database access); every "production" statement below is from repository documents and is marked UNKNOWN where it cannot be confirmed.**

Evidence base: branch `claude/inspiring-pascal-m27iyc` (PR #156, draft), PR #155 head `a16b058d` (draft, TEST release), `origin/main` `3ed29b8`, `docs/ux/REQUIREMENTS-TRACKER.md`, `docs/releases/2026-12-05-family-portal-production/PRODUCTION_PLAN.md`, `docs/releases/2026-12-05-production-sequence/PRODUCTION_SEQUENCE.md`, the CDK stack and the DB tests. Acceptance results are Product Owner-reported, not independently verified.

## 1. What is deployed to TEST (VERIFIED from the owner's CloudShell output, 2026-12-20)
- Web build `e5dba76`, migrations 0141 to 0144 verified, ledger 143 rows / last 0144, `familySigning` routes and `GET/POST /v1/me/language` live (unauthenticated probes returned 401).
- Application code `e5dba76` is identical to PR #155 head `a16b058d` (diff of application, infra and migration paths is empty).
- NOT in TEST: everything on PR #156 (caregiver Spanish, Parent Portal Spanish error text, D1 label, mobile bottom-bar fix).
- UNKNOWN: whether `demo.ogevia.com` (where acceptance was run) serves the same build as the TEST CloudFront site. The parity check was given to the owner and no output has been reported.

## 2. Findings

### P0: must fix before the pilot
| # | Finding | Status | In TEST | Accepted | Action | Risk |
|---|---|---|---|---|---|---|
| P0-1 | **Production has no tooling for 0139 to 0144.** `PRD_PENDING_LEDGER.sh` handles 0113 to 0138 only; it applies strictly in numeric order, one migration per run. A pilot needs 0135 to 0144 (10 migrations; 0137 and 0138 cannot be skipped because of the ordering rule). | **UPDATE 2026-12-20: BUILT on the isolated branch** (`PRD_PENDING_LEDGER.sh` now covers 0113 to 0144 with the same file names and prerequisites as the TEST tool; static test `infra/aws/test/prd-pending-ledger-0139-0144.test.ts`, 7 tests pass; `bash -n` OK). NEVER RUN against production, not dry-run read-only yet (needs the operator and a production access window). | TEST uses its own helper | No | Extend the production ledger tool and its tests for 0139 to 0144 on a branch; dry-run read-only. Needs owner OK to build. | High: without it the database step cannot be run safely. |
| P0-2 | **No release commit exists.** Production requires a merged commit with CI green and `release_pins.py` PINS OK. Neither #155 nor #156 is merged; `main` (`3ed29b8`) has none of this work. | #155 CI green; #156 `postgres` red only on the release-pin guard (expected, comment posted) | n/a | n/a | Owner decides the release content, then approves merge of #155 (then #156 if the pilot includes its fixes), re-pins, CI green. | High: a merge carries everything in the PR to main. |
| P0-3 | **Production database level is UNKNOWN.** The last documented state is 2026-12-05 (0134 expected, 0135 not applied). Nothing after that is recorded. | UNKNOWN | n/a | n/a | Read-only ledger read (`PRD_LEDGER_READ.sh`, `probe`) run by the operator, output pasted. | High until read. |
| P0-4 | **No single immediate off-switch verified.** What exists: revoke a person's access (immediate, by the office); turn the reminder email off (`emailEnabled` in the signing settings); switches `familyAccess` and `familySigning` (need a CDK change and deploy, so approval and minutes). | Partly built | Yes (individual revoke) | Revoke re-grant skipped by owner (CI only) | Document the three levers as the pilot's disable procedure; owner decides whether a faster switch is needed (that would be new work). | Medium. |

### P1: should fix before launch
| # | Finding | Status | In TEST | Accepted | Action | Risk |
|---|---|---|---|---|---|---|
| P1-1 | Mobile bottom bar clipped in Spanish ("Solicitar cuidado", "Historial de visitas"). | Fix built in `9d4c690` (CSS wrap, equal slots); typecheck, lint, 57 tests pass. Never seen on a phone. | No | No | TEST redeploy (owner approval), then one iPhone and one Android look in English and Spanish. | Low. |
| P1-2 | Spanish is a developer draft. Signing instructions, consent wording and notification text have had no qualified bilingual review. Language persistence and the selector are built and deployed (0144) but Phase 4 acceptance has not been reported. | Built; draft | EN/ES selector and persistence: yes. Caregiver Spanish: no | No | Owner arranges a bilingual reviewer for the signing, consent and email text; Phase 4 owner check (selector, persistence across devices, reminder language). | Medium: consent wording. |
| P1-3 | Client names: the portal shows the stored first name and falls back to the client code when none is stored (seen as `TEST-C01`). | Rule is implemented; the TEST case is a data gap (inferred) | Yes | Names shown for Demo A (owner) | Pilot clients must each have a first name before invitation (pre-pilot data check). Office "Visits to review" and the agency signing follow-up still show codes: needs API + SQL (R68), not built. | Medium for the office views; low for the portal. |
| P1-4 | **24 h and 48 h reminders unobserved.** Initial notification: PASS. Reminders run on the existing 5-minute `NotifySweep` (exists only where `features.notifications` is on: UNKNOWN for production). The reminder ledger has a unique key per visit, signer and stage, so duplicates are blocked by design (DB test file 0143, 22 tests, CI green). | Built; sweep path read in code | Deployed; not observed | No | Either run one time-compressed TEST run (settings accept 1 h and 2 h minimum) or accept in the pilot that staff follow up by hand; confirm notifications and SES sender are on in production first. | Medium: families may not be reminded. |
| P1-5 | Security items accepted only by CI, not manually: revoke and re-grant (T07 skipped), unauthorised-sticker denial, parent NFC without a clock-in, "Signature Pending" path. | DB tests exist for 0135, 0139 to 0143 (99 test cases across 6 files); CI green on #155 | Yes | Parent NFC access PASS (owner); others NOT RUN | One short owner run of: revoked parent blocked; unauthorised sticker denied; Family B (hours only) cannot sign. | Medium. |
| P1-6 | TEST host parity (above) unconfirmed. | Open | n/a | n/a | Owner pastes the two `VITE_APP_VERSION` values. | Low. |

### P2: can follow the pilot
- D1 label ("Paper form" for a portal signature): fixed in `cdf3d43`, not deployed, cosmetic.
- Caregiver Spanish gaps (attestation text, Profile, SMS panel, Help button), staff screens showing codes, 25 open draft PRs to triage.

## 3. Security and isolation (what is verified)
- Tenant and family access rules sit in SQL functions with DB tests (VERIFIED present, CI green on #155; not re-run by me because no local Postgres was started).
- TEST stacks are `Ogevia-prod-*` on account 300094796789 with DB `ogevia_sv_test`; production stacks are `Ogevia-prd-*` with DB `ogevia_prd`. The TEST helper refuses unless the account and database match (INFERRED isolated; I did not inspect production).
- Signatures already accepted in TEST are unchanged by this work (no migration or signing code is in #156).

## 4. Proposed limited SoCal Care pilot (proposal only, nothing approved)
1. **Release contents / SHA:** UNKNOWN until the owner chooses. Recommended: the merged commit of #155 plus #156 only if P1-1/P1-2 pass in TEST first, so production gets exactly what was accepted in TEST.
2. **Migrations:** 0135 to 0144 in numeric order, one per run, each with probe, apply (typed `PRODUCTION-APPLY-<n>`) and verify. Rollback files 0135 to 0144 exist. Dependency: P0-1 tooling, and the production ledger read (P0-3).
3. **Switches / permissions:** `familyAccess`, `familySigning`, `language`; `homeLabels` only if the NFC stickers are part of the pilot; `careDecisions` stays OFF. Permissions: family access is per person and per client, never staff permissions; signing authority is separate from login.
4. **Pilot families:** 2 to 3 real SoCal families chosen by the owner (UNKNOWN, owner to name). Each pilot client needs a stored first name, a verified representative email and a recorded relationship.
5. **Invitation and onboarding:** office sends the invitation from the client's Family access card (the flow tested in TEST, T01 to T05), one test sign-in with each family, written one-page guide in English and Spanish after review.
6. **Operational support:** a named office owner for family questions, a named engineer on call for the first two weeks (UNKNOWN, owner to assign).
7. **Monitoring:** audit history on the Family access card (exists), the reminder ledger and the office follow-up report, API error logs. A dashboard or alarm for the pilot does not exist; not proposing one unless the owner wants it.
8. **Backup and rollback:** manual RDS snapshot of the production instance, under 24 hours old, before the first migration; rollback in reverse order (web, code, then DB newest first). Database rollback drops stored link tokens and review flags (documented risk).
9. **Disable immediately:** revoke each family's access (instant), turn reminder email off (instant), then switches via approved CDK change (minutes). See P0-4.
10. **GO / NO-GO criteria (objective):** CI green on the merged commit and PINS OK; production ledger read matches expectation; snapshot available; P0-1 to P0-4 closed; P1-1, P1-2 and P1-5 pass in TEST on the exact release commit; each pilot client has a first name; owner GO reference recorded.

## 5. Approvals needed (none taken)
Merge of #155 (and #156); building the 0139 to 0144 production tooling; a TEST redeploy of #156; any production read or write; family invitations to real people.

**Release readiness: NO-GO today.** Closest honest status: CONDITIONAL GO after P0-1 to P0-4 close and P1 items are tested in TEST.
