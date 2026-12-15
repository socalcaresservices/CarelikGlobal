# AGENTS.md (read this first)

Instructions for any coding agent (Codex, Claude Code, ChatGPT, others) and human developers in this repository.

## Governance (authoritative; identical in CLAUDE.md and AGENTS.md)
All agents and developers follow **`docs/governance/README.md`** (authority order, one requirements register, enforcement,
continuity, change control). Read it, `docs/governance/CURRENT_STATE.md` and `docs/ux/REQUIREMENTS-TRACKER.md` at the start
of every session; update `CURRENT_STATE.md` before ending. Technical, security and AWS rules are in
`docs/engineering/OGEVIA_AWS_MASTER_DIRECTIVE.md`. Do not deploy, apply migrations, change IAM, push, or merge without the
owner's explicit approval.

Use synthetic data only. No PHI in code, tests, prompts, or logs. Repo layout and commands: see `CLAUDE.md`.
