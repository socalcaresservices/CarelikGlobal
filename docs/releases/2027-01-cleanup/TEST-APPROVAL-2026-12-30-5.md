# TEST release approval, 2026-12-30 (fifth)

**Source:** the Owner, directly to the lead: "Approve TEST 4c5c8eaa", in answer to "Do you approve releasing 4c5c8eaa to TEST?"

| Item | Value |
|---|---|
| Scope | TEST only. No Production |
| Commit | `4c5c8eaafd0d5ecb4d2620692f0f42098da8aa92` |
| Release pin | `PROPOSED_INTEGRATED_PINS_8f14ab20.json` |
| Steps | Code only (januaryCode), with every switch now ON listed |
| Migrations / new switches | None |
| Condition | CI passes on the commit (passed: validate, postgres, harness) |
| Not covered | Any later commit |

Status: approved and deployed by the Owner.

## Result
- Pasted by the Owner to the lead with the run output: `POST-DEPLOY CHECK OK (release 4c5c8eaafd0d5ecb4d2620692f0f42098da8aa92, serviceDelivery on)`; 0 routes added; database ledger 0177, unchanged.
- Lead's own read at 18:37 UTC: `https://demo.ogevia.com` and `https://d2xumch5w0izfg.cloudfront.net` both serve `4c5c8eaa`; `index.html` last modified 18:30:22 UTC.
- The run reported 466 of 500 CloudFormation resources in the API stack.
- **Owner acceptance:** "validated all, pass" (to the lead, 2026-12-30), on `TEST-VALIDATION-LIST.md`. Line numbers were not reported one by one; B6 could be skipped if it could not be forced, so it stays BUILT.

## Screen rows (Owner, 2026-12-30)
"Count it for screens", in answer to "Count this TEST pass as sign-off for the screen rows too, without side-by-side screenshots?". Applied to screen rows with no other open work. Kept open for real gaps: A8 (email wording style not confirmed), B6 (could be skipped), P10 (version history lists the current version only), E2 and G9 (web screens for limited staff), E5 (retirement approval), and the PARTIAL rows.
