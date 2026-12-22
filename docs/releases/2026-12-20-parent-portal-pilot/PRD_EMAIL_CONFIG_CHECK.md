# G7 — Production email configuration check (read-only)

**Question:** can production send the Parent Portal signing-reminder and notification email to real parents? Today UNKNOWN (production check 2 showed the notification sweep running, but not whether a sender exists).
**Status:** PREPARED, NOT RUN. Needs the owner's explicit approval of one read-only production window (same shape as the earlier two). I will not ask the owner to run it until approved.

## What the script does
`docs/releases/2026-11-20-test-plan/toolchain/PRD_EMAIL_CONFIG_READ.sh`: AWS `describe-`/`get-`/`list-` calls only, in account 300094796789, `Ogevia-prd-*` stack. It sends **no email**, invokes **no Lambda**, touches **no database, secret, security group or log**. A test (`prd-email-config-read.test.ts`) fails if a write verb, send, invoke or database call is ever added.
It prints the agency sender address and counts/statuses only. **No recipient address is printed.**

## Run (after approval), in AWS CloudShell
```bash
git clone --depth 1 --branch claude/inspiring-pascal-m27iyc https://github.com/socalcaresservices/CarelikGlobal.git ogevia-g7 && bash ogevia-g7/docs/releases/2026-11-20-test-plan/toolchain/PRD_EMAIL_CONFIG_READ.sh
```
Paste the whole output back. (If the clone fails for disk space, use a fresh CloudShell folder; do not delete anything in production.)

## How I will read the result
| Output | Meaning | Pilot consequence |
|---|---|---|
| `NO email function configured` | production API cannot send email | Invitations/reminders impossible. Pilot continues with **manual** contact only, or the owner decides to set up SES (cost, DNS and IAM change: separate approval). |
| `recipient allow-list: N` with N > 0 | only those addresses can receive mail | Real parents would **not** receive mail. Not acceptable for the pilot unless the allow-list is deliberately extended (production config change: owner approval). |
| `productionAccess: false` | SES sandbox: only verified recipients | Same effect as an allow-list: parents must be verified identities first, or SES production access requested. |
| `sendingEnabled: false` or enforcement not HEALTHY | sending paused | Stop; investigate before any invitation. |
| Sender identity not `verifiedForSending: true` / DKIM not SUCCESS | mail would be rejected or land in spam | Fix identity before pilot. |
| No configuration set / no `Ogevia-prd-Ses*` alarms | bounces and complaints unrecorded | Pilot possible with manual watch; recommend enabling bounce handling (needs migration 0134 state check). |
| Sweep rule `ENABLED`, sender verified, no allow-list, production access true | email path ready | **G7 closes** (still no test mail sent; first real invitation is the live proof). |

## Limits
- This proves configuration, not delivery. Delivery is proven only by the first pilot invitation arriving (runbook section 4).
- Spanish email wording is pending G5.
- If anything must change in production (SES, allow-list, DNS, IAM), I prepare it and stop for the owner's approval; nothing is changed by this check.
