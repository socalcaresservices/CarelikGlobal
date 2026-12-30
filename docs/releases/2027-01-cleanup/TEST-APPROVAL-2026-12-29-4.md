# Fourth TEST release approval

**Source:** the Owner, directly to the lead: "Approve TEST 33b46741", after being told all CI checks passed on it.

| Item | Value |
|---|---|
| Scope | TEST only. No Production. Office limits are not turned on |
| Commit | `33b467412814221930bbc63e5d69ddb221ccd223` |
| Release pin | `PROPOSED_INTEGRATED_PINS_550c0b80.json` |
| Steps | januaryCode with every switch now ON listed |
| Migrations / new switches | None |
| CI | validate, postgres, harness passed on the commit |
| Not covered | Any later commit (including fb5a28cd) |

Status: approved, **never deployed**. TEST served `b9f89e17` until `428913d3` replaced it (`TEST-APPROVAL-2026-12-30.md`).

## Conflicting evidence (2026-12-30)
| What | Says |
|---|---|
| Given to the lead by the Owner: `POST-DEPLOY CHECK OK (release 33b467412814221930bbc63e5d69ddb221ccd223, serviceDelivery on)` (one line, no other output) | Deployed |
| Lead's own read of `https://demo.ogevia.com` at 03:09 UTC: bundle `assets/index-DjAx7EOo.js` carries `b9f89e1721a34cd927ed197cfa7bc9c15bc5cad1`; `index.html` last modified 2026-12-29 20:19:54 UTC | The web was not updated |
| Relayed by session_01FCn44NfFsnLfLX4KUJS9DK: the Owner's read-only CloudShell check at about 03:10 UTC shows the TEST WebOrigin bundle carries `b9f89e17` only | The web was not updated |

The post-deploy check fails when the served bundle is not the named commit, so that line does not match the live site. Why it was produced is unknown. Whether the API code changed is unknown. An earlier version of this record said TEST served `33b46741`; that was wrong.

Relayed later by session_01FCn44NfFsnLfLX4KUJS9DK: the Owner does not recall running it.
