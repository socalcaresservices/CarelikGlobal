# Production release record: caregiver documents and sign-in (web only)

**Status: DEPLOYED to Production (website files only) on 01/01/2027 UTC. ACCEPTED by the Owner on the live site.**
Written from CloudShell output the Owner pasted. Claude has no Production access and ran nothing there.

| Item | Evidence |
|---|---|
| Commit | `9883ff95c406f2797a6574d90d3796a043970b29` (`main`, merge of PR 201; also carries PR 199, and PR 203's `netlify.toml` which this publish does not apply) |
| Scope | Web files only. No database, API, route or switch change. |
| TEST | `TEST WEB PUBLISHED` at `f02d71e9` (reference `webfix-20270101T213937Z`). Same application files as the Production commit. Owner: "all checks passed". |
| Approval reference | `OWNER-GO-PRD-DOCS-2027-01`; the Owner ran the steps and typed the confirmation. |
| Setup | `PINS OK`, `JANUARY-SETUP-DONE` (pin `PROPOSED_INTEGRATED_PINS_c1c482c1.json`) |
| Snapshot | `ogevia-prd-january-202701012155`, available, encrypted, manual |
| Web publish | `PRODUCTION WEB PUBLISHED: https://d3l4psdkokkvnb.cloudfront.net serves commit 9883ff95...`; bundle check passed (production sign-in pool, nothing of TEST) |
| Acceptance | Asked whether uploading and approving works on app.ogevia.com, the Owner answered "Yes, it works" (01/01/2027 UTC). |
| Rollback | `rollback-web` with `WORK=/tmp/prdwork/docs-signin`, same CloudShell session (the script also copies the previous files to the private release bucket before publishing) |

Steps followed: `PUBLISH.md`.
