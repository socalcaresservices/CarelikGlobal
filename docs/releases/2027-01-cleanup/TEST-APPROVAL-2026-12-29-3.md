# Third TEST release approval

**Source:** the Owner, directly to the lead, 2026-12-29: "Approve TEST b9f89e17", in answer to "Do you approve releasing b9f89e17 to TEST once its CI passes?"

| Item | Value |
|---|---|
| Scope | TEST only. No Production. Office limits are not turned on |
| Commit | `b9f89e1721a34cd927ed197cfa7bc9c15bc5cad1` (pin `PROPOSED_INTEGRATED_PINS_742567b3.json`) |
| Steps | First block of "Next TEST release" in `TEST-RELEASE.md`: januaryCode, with every switch now ON listed |
| Migrations / new switches | None |
| Condition | CI passes on the commit |
| Not covered | Any later commit |

Status: approved and run by the Owner.

## Result (pasted by the Owner to the lead)
- `POST-DEPLOY CHECK OK (release b9f89e1721a34cd927ed197cfa7bc9c15bc5cad1, serviceDelivery on)`.
- It was run before the `validate` and `postgres` CI jobs had finished, although the approval was conditional on CI passing. Both, and `harness`, then passed on `b9f89e17`.
- Owner acceptance of this release: not yet reported.
