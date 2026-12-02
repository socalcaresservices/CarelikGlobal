# Availability requests in Needs action (migration 0130)

Status: **implemented and tested locally; NOT deployed anywhere.** Production untouched. No new route, no switch, no IAM, no infrastructure change: it is a database migration plus code in the existing `/v1/attention` route, the notification centre and the web app.

## What it does
1. **Dashboard, "Needs action first":** a row **Availability requests · N pending** with a **Review requests** link, for people who may review availability. It always shows for a reviewer (a clear 0 when nothing is waiting) and never for anyone else (null, not a false zero). It has its own count: it is not Critical or Urgent, so the existing headline number and its definitions are unchanged. The Dashboard Refresh button refreshes it.
2. **The count is live from the requests table**: it rises when a caregiver submits, and falls when a request is approved, declined or withdrawn. Reading, reading all, or archiving the notification never changes it (tested at database, API and screen level).
3. **One in-app notification per authorized reviewer** when a caregiver submits (not the requester, never a non-reviewer, one per request by key, in-app only, no email or text). Title "Availability request to review"; body has the caregiver code, the kind and the start date, with no name, reason or hours. **Review request** opens `/care-team/availability-requests?request=<id>`: the list with that exact request highlighted and its review panel open. If it is already decided or withdrawn the page says so ("already approved", etc.) instead of disappearing. The notification centre has a new type filter, Availability requests.
4. An Administrator's direct availability edit (recorded pending-then-approved in one step) sends nothing and is never counted as pending.

## Who counts as a reviewer, and offices (owner decision needed)
* A reviewer is an active member whose role holds `availability.review`. **By default only the Administrator (organization owner) holds it**; the Manager holds `availability.read` only, so **the Manager's dashboard does not show the row and the Manager receives no notification today**. Roles & Permissions is read-only (permissions are set in the database), so giving Managers review rights is an access-policy change I have not made. If you want it, say so: it is one small migration and the row, count and notification then work for Managers with no other change.
* **Offices:** no office-level restriction exists for any role (offices identify and filter clients and caregivers; they do not limit what a person may see or review). The count is therefore the agency's pending requests, limited to the reviewer's own agency. I did not invent an office restriction. If reviewers should only see their office's caregivers, that is a new access rule to specify.

## Evidence (local)
* `infra/aws/db/test/availability-attention-0130.db.test.ts` (5): count rises/falls/unchanged by read and archive; reviewers only, own agency only; one notification per reviewer (second Administrator included), none for the requester, manager, scheduler or caregivers, no email; the centre lists it; rollback keeps history.
* `apps/sv-api/test/availability-attention.db.test.ts` (2): the same through the real handler.
* `apps/web/src/aws/availability-attention.test.tsx` (6): the dashboard row, the exact-request page, the count falling after approve and decline on screen, the notification card.
* Tooling: `TEST_PENDING_LEDGER.sh` 0130, `VERIFY_PENDING.sql` 0130, `OGEVIA_SWITCH=availabilityAttention` (code-only stage 8h) and tests.
* **Not verified until run in TEST:** the real dashboard and notification on the TEST site.

## TEST rollout (owner-run, same tooling)
See RUNBOOK 2g. Database 0130 (fresh snapshot), then the code-only stage (new Handler code and the web build; no route, no IAM). Rollback: redeploy the previous code, then `rollback 0130` (drops the trigger and functions; notifications already sent are kept as history).
