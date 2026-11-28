# Ogevia master status and Final Build Plan (2026-11-28)

**Scope and limit.** This is the single status from everything visible to this session (git, PRs, repo release records, this conversation). A **second Claude chat is not visible to me**; anything only said there is not included. Paste its key answers here and I will merge them. Statuses use only: ✅ Built · ✅ Tested · ✅ Deployed · 🔶 In Progress · ❌ Not Started. "Tested" = automated tests pass locally/CI, not tried on real phones. "Deployed" names where. Production facts are what the repository's release records say; no live AWS check was possible (container credentials rejected).

Evidence: `RELEASE_INVENTORY.md` (same folder), PR #124 `5d0eca70`, PR #125 `ef5b116e`, onboarding `6b009586`, NFC/QR decision `bb0fab8d` (branch `claude/nfc-qr-verification-model`, 0127).

## A. The nine requested sections
**1. Requested by you:** production sign-in separation; new-agency onboarding (TEST only, operator scripts, no admin UI); full release audit and inventory; NFC = check-in / QR = login+fallback with label redesign; address history (0126); signature email testing; remaining Release 2 validation; plus the build-plan list below.
**2. Completed in code:** all of the above except live SMS provider, retention enforcement, AWS BAA confirmation (not code), live second-agency run.
**3. Committed (pushed, not merged):** `6b009586` onboarding tooling and inventory docs (`claude/determined-franklin-on6umd`); `bb0fab8d` NFC/QR 0127, 0126-aware verify script, runbook rows (`claude/nfc-qr-verification-model`). PR #124/#125 are other commits on their own branches.
**4. Merged to `main` (`cb3c8723`):** production lineage to `c7691b63`, stabilization PR #123, config PR #126. **Not merged:** #124, #125, `6b009586`, `bb0fab8d`.
**5. Deployed to TEST:** the pre-November pilot builds only. **Nothing from 0113–0127 is applied to TEST.** Onboarding script not yet run live.
**6. Deployed to Production (per records):** Service Verification core, separate production Cognito pool (MFA on), staff/readiness (0086–0088), sign-in override (0090), request cleanup (0109), Offices (0110–0112), UX/sorting, dependency fixes. Owner confirmation of the 2026-11-22 release is still open.
**7. Outstanding:** section B.
**8. Conflicts between discussions:** none found within this thread. Known document conflicts: NFC/QR README (same link, no auto clock-in) is superseded by your 2026-11-28 decision (updated, banner added); PR #122 (older SMS/port) collides with production migration 0086 and fails CI; retention periods blank.
**9. Assumptions I made (not explicitly requested):** QR may clock in when the person presses the button (recorded as QR); NFC clock-out is one confirm button; static NFC tags accepted for pilot; readiness refusals recognised by message wording; label has three layouts (default, discreet, large). Please confirm or reject each.

## B. Final Build Plan (only your listed items)
| Item | Status | Where it stands |
|---|---|---|
| Multi-agency architecture | ✅ Deployed (production, one agency); ✅ Tested isolation sweep | creation of a second agency ❌ Not run live |
| Single agency, multiple locations (offices) | ✅ Deployed | 0110–0112 live |
| Authorization worklist | ✅ Tested | PR #125 (0125), switch OFF, not in TEST |
| Second-agency access | ✅ Built | onboarding script + tests; live TEST run 🔶 waiting on 4 inputs |
| Retention policy configuration | 🔶 In Progress | draft doc, periods blank, no enforcement code |
| HIPAA/security review | 🔶 In Progress | technical controls live; checklist is a draft; no sign-off |
| AWS BAA verification | ❌ Not Started | status UNKNOWN; needs you in AWS Artifact |
| Branded invitation emails | ✅ Tested | renderer on `main` (pool setting OFF); trigger in #124; SES sender decision open |
| Live SMS functionality | ❌ Not Started | only a mock sender exists |
| NFC time clock workflow | ✅ Tested | 0127: auto clock-in, uniform Access-denied, audit; not on a real phone |
| QR login workflow | ✅ Tested | 0127: login/fallback, never auto clock-in; label redesign built |
| Address history (0126) | ✅ Tested | PR #125 |
| Production readiness | 🔶 In Progress | merge, TEST run, drift capture (0108), owner acceptance |
| Go-live requirements | ❌ Not Started | owner GO, snapshot, windowed migration, switches enabled in steps |

## C. If you approved production right now, what would still be missing?
1. **Nothing from 0113–0127 has been through TEST or your acceptance**, which the release process requires first.
2. Merges not done: #124, #125, `6b009586`, `bb0fab8d`.
3. Production schema drift (0108) not captured or resolved.
4. AWS BAA unconfirmed: no real client data until it is.
5. No live SMS provider, no retention enforcement, SES sender undecided, real-phone NFC/QR never run.

## D. What exactly will be pushed to production in the next release?
Merge order #124 → #125 → `6b009586` → `bb0fab8d` (0127), then, after TEST and your GO: migrations 0113–0127, API and web with **every new switch OFF**. Contents: cover-shift notifications, branded-invitation trigger and per-office look, bulk import/duplicates tooling (OFF), SMS **mock** only, authorization worklist, exports/office filter, NFC/QR + address history + label redesign. Switches are then turned on one at a time, lowest risk first. **Not included:** live SMS, retention purge, production agency creation, PR #122.
