# TEST release approval, 2026-12-30 (third)

**Source:** the Owner, directly to the lead: "Approve TEST d3088237", in answer to "Do you approve releasing d3088237 to TEST?"

| Item | Value |
|---|---|
| Scope | TEST only. No Production |
| Commit | `d3088237850893cdaef44f3618dbc83ee6adaa76` |
| Release pin | `PROPOSED_INTEGRATED_PINS_a4bd3869.json` |
| Steps | Code only (januaryCode), with every switch now ON listed |
| Migrations / new switches | None |
| Condition | CI passes on the commit (passed: validate, postgres, harness) |
| Not covered | Any later commit |

Status: approved and deployed by the Owner.

## Result
- Pasted by the Owner to the lead: `POST-DEPLOY CHECK OK (release d3088237850893cdaef44f3618dbc83ee6adaa76, serviceDelivery on)`.
- Lead's own read at 13:50 UTC: `https://demo.ogevia.com` and `https://d2xumch5w0izfg.cloudfront.net` both serve `d3088237`; `index.html` last modified 13:44:23 UTC.
- **Owner acceptance:** "TEST checks all pass" (to the lead, 2026-12-30), answering the five checks offered: office name under the client; office profile warns on leave and shows "Changes saved"; Dashboard, Action Needed and Workforce with fewer icons and nothing missing; delegated document permissions read only; worker requirement rows name a caregiver. No row is accepted as a whole.
