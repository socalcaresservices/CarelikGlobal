# G10 — Owner GO checklist (Parent Portal controlled pilot)

**State: PREPARED. NOT SIGNED. No GO reference exists.** This page is the one place the owner decides GO. It lists the evidence for each gate, the risks the owner is accepting, and exactly what a GO does and does not authorise. Gate states below are as of 2026-12-20 and must be re-read before signing.

## 1. Gate evidence (all must be CLOSED before GO)
| Gate | Required evidence | State today | Where the evidence goes |
|---|---|---|---|
| G1 | Release = PR #155 only; three known issues accepted | **CLOSED** (owner, 2026-12-20) | tracker |
| G2 | Owner merges PR #155; CI green on the merge commit; `release_pins.py` prints PINS OK | OPEN (needs owner merge) | merge commit id = `REL` |
| G3 | TEST Handler hash recorded; `REL` application diff vs `e5dba76` empty | OPEN (`G3_CLOUDSHELL_CHECKS.md`; Part A runnable now) | tracker |
| G4 | Six TEST checks on TEST build | **CLOSED** (6/6 PASS, owner-reported) | tracker |
| G5 | Qualified bilingual reviewer signs the Spanish wording | OPEN (`G5_SPANISH_REVIEW_PACKET.md`) | signed packet; tracker |
| G6 | Reminder approach | **CLOSED** (manual follow-up accepted) | tracker |
| G7 | Production email sender configured and able to reach real parents | OPEN (read approved; waiting for CloudShell output) | tracker |
| G8 | 2–3 pilot families ready (name stored, verified email, relationship, authority on file) | OPEN (`G8_PILOT_FAMILY_PREPARATION_SHEET.md`; private copy) | counts only in tracker |
| G9 | Production `probe 0139` returns PROBE OK | OPEN (read approved; waiting for CloudShell output) | tracker |
| G10 | This checklist signed with a GO reference | OPEN | below |

If G5 is not signed, a GO is still possible only with an explicit owner decision to invite **English-only** families (Spanish stays off for the pilot). Say so in section 4; I will not assume it.

## 2. What the owner is accepting (read each; tick to accept)
- ☐ **Reminder emails (24 h / 48 h) were never observed.** The office follows up on unsigned visits each working day (G6).
- ☐ **Three known display issues** ship: Spanish bottom-bar clipping, English server text in the Spanish request-care banner, "Paper form" label for portal signatures (G1).
- ☐ **Spanish wording is a developer draft** unless G5 is signed.
- ☐ **First production use of migrations 0139–0144.** They are additive and were applied and verified in TEST; production is a different database. A snapshot is taken first (step 3.2). Rolling the database back **drops the data those tables hold** (family representatives, signing requests, reminder ledger, language choices); that is done only on the owner's decision.
- ☐ **No alarms or dashboard exist for the pilot.** Monitoring is a named office person checking daily (runbook section 5).
- ☐ **Real families see real client information** (first name, schedule, visits, hours). The portal does not prove a person's authority to act for a client; the agency does (G8 item 5).
- ☐ **Signing by a family member is not billing approval.** Billing approval remains an internal human step.
- ☐ **Not claimed:** "HIPAA compliant", "EVV compliant", certified, or "audit-ready". Do not tell families otherwise.
- ☐ **Recurring cost:** UNKNOWN until G7 is read. If email requires new AWS configuration, that is a separate approval.

## 3. Named people (fill in)
| Role | Name |
|---|---|
| Owner giving GO | |
| Person who runs CloudShell on release night | |
| Office owner who checks unsigned visits daily | |
| Who families call with problems | |
| Release window (date, start, expected 2 h, nobody scheduling changes meanwhile) | |

Recommended: a weekday morning (Pacific), not before a weekend, so the first family step and monitoring happen in staffed hours.

## 4. GO decision (owner completes)
- GO reference (6–64 characters of A-Za-z0-9._-, e.g. `OWNER-GO-PRD-PARENT-PORTAL-2026-12-DD`): ______________________
- Spanish for the pilot: ☐ ON (G5 signed)  ☐ OFF, English-only families
- Families invited first: ☐ one family, second only after runbook section 4 steps 1–4 pass  (recommended)
- Date/time of GO: ______________  Owner: ______________

## 5. What a GO authorises, and what it does not
**Authorises:** starting runbook section 3 on the named night: snapshot, migrations 0139 → 0144 (one per run), Handler code only, the three switches (25 routes), web publish, read-only confirmation. **Each step still needs its own typed confirmation** from the owner at the terminal (`PRODUCTION-APPLY-<n>`, `DEPLOY-PRODUCTION-CODE`, `ENABLE-PRODUCTION-PARENT-PORTAL`, `PUBLISH-PRODUCTION-WEB`), and I stop at any `STOP:` or unexpected output.
**Does not authorise:** inviting real families (runbook section 4 needs a separate owner say-so per family); merging PR #156 or anything beyond #155; changing live family accounts outside the pilot; new email/SES configuration; anything not listed in section 3 of the runbook.

## 6. After GO
1. Owner sends the GO reference; I record it in the tracker (reference only).
2. Release night per `PILOT_RELEASE_RUNBOOK.md` section 3; I read each output.
3. Acceptance per section 4 of the runbook; results recorded as owner-reported with a family reference code, never names.
4. Fastest stop at any time: `rollback-family` (runbook section 6).
