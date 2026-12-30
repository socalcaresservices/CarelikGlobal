# TEST release approval and result, 2026-12-30

**Approval:** relayed by session_01FCn44NfFsnLfLX4KUJS9DK, which reports the Owner replied "Approve TEST 428913d3". The lead did not hear it from the Owner directly.

| Item | Value |
|---|---|
| Scope | TEST only. No Production |
| Commit | `428913d3eea1a91dcd5bc7e5806b9718f5160e63` |
| Steps | Code only (januaryCode). No migration, no new switch |
| CI | validate, postgres, harness passed |

## Result
- Relayed paste from the Owner: "RELEASE 2 STAGE 8 COMPLETE (TEST): januaryCode ON (0 routes) (432 routes), web serves 428913d3...", rollback reference in `/tmp/ogevia-rollback-refs/next-428913d3`.
- Relayed: the Owner then pasted "POST-DEPLOY CHECK OK" (short line, no commit shown).
- Lead's own read of `https://demo.ogevia.com` at 03:31 UTC: the served bundle carries `428913d3`, built for TEST; `index.html` last modified 03:29:25 UTC.
- Owner acceptance: pending. Asked: readiness checklist unsaved warning and save; availability the same; People side panel one Save; client office named on Today and pickup rows.
