# Caregiver-wide and client-wide overrides: review and retirement plan

Status: **proposed, nothing revoked**. The TEST list has not been read; Claude has no TEST access. `OVERRIDE_REVIEW.sql` was tested on a local database with made-up rows.

## 1. Get the list (read-only)
In AWS CloudShell (account 300094796789, us-west-2):

```bash
git clone -q --branch claude/nice-lovelace-3yc8gj https://github.com/socalcaresservices/CarelikGlobal.git ogevia-review
cd ogevia-review
bash docs/releases/2026-11-20-test-plan/toolchain/TEST_DB_SESSION.sh psql -X -f "$PWD/docs/releases/2027-01-cleanup/override-review/OVERRIDE_REVIEW.sql"
```

It runs in one read-only transaction and rolls back. "not installed here" means TEST does not have that feature yet. The purpose column is staff free text; keep it in CloudShell. To review with Claude, share only the type, code, dates, flags and shift counts.

## 2. What each section is, and the risk of ending it

| Section | Can it be ended today? | Risk to care, compliance and billing if ended |
|---|---|---|
| A. First sign-in waiver | No revoke exists. It stops mattering at the first sign-in. | The caregiver cannot verify a visit until signing in, so their visits may not be billable either way. |
| B. CPR/TB document exception | Yes (`revoke_readiness_override`). | New shifts refused until the document is verified. **If CPR/TB enforcement is on, Start Visit on an already-scheduled shift may also be refused.** Coverage and billing risk. |
| C. Caregiver-wide or client-wide decision | Yes (`revoke_operational_override`). | Hours: new shifts over the limit refused. Client requirement: new or changed shifts for that client refused while unmet, a coverage risk. Never-overridable kinds already release nothing once 0174 is applied; shifts saved past authorization stay a billing risk (see `step1/E7-unbillable-shifts.sql`). |
| D. Delegation to a role | Yes (`set_override_delegation` off). | Staff in that role stop overriding; the Owner must do it. 0170 ignores scheduling delegations. |
| E. Running CPR/TB extension | No revoke. It ends on its date. | Once 0170 is applied it releases nothing: the caregiver is blocked until verified (list with `step1/D9-cpr-tb-blocked.sql`). |

## 3. Retirement order (each step needs Owner approval)
1. Run the list. Save it in AWS, not in the repository.
2. For each row with future shifts: verify the document, meet the client requirement, or get the caregiver signed in **first**.
3. For shifts that still depend on it, the Owner records a one-shift exception where the block is eligible (needs 0173), or reassigns the shift.
4. End what remains, one row at a time, with a reason, using the functions above. Never `delete` or `update` the tables.
5. Run the list again and confirm sections B to D are empty.

Ending a record only stamps who, when and why. It changes no visit, schedule, punch, signature, approval or audit entry.

## 4. Can a new caregiver-wide or client-wide override still be created?

| Kind | With the branch's migrations applied | On TEST today |
|---|---|---|
| CPR/TB document exception | Refused (0170) | Possible |
| Hours, client requirement | One named shift only (0174) | Possible if 0163 is installed |
| Authorization, overlap, double-booking, documentation, client hold | Refused (0174) | Possible if 0163 is installed |
| Availability | One client, one exact time, single use (0047) | Same, if installed |
| CPR/TB date extension | Allowed, releases nothing (0170) | Releases the block |
| **First sign-in waiver** | **Still caregiver-wide, Owner only** | Possible |

Closing the "On TEST today" column means applying the pending migrations, which needs the Owner's approval.

**Decision for the Owner:** the first sign-in waiver removes a work-approval step, not a shift block, but it is caregiver-wide. Recommendation: keep it (CPR, TB, background and service blocks still apply). If it counts as an override under the new rule, it will be turned off.
