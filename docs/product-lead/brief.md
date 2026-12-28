# mcp-obsidian-cli product brief

The product lead reads this on every run. Keep it short: point at the docs that already say a thing rather than restating it.

## Goals

- **Parity:** Claude Desktop can do whatever the `obsidian-cli` skill lets Claude Code do.
- **Adoption:** more Claude Desktop users find and install the server, through directories first and the README second.
- **Works where we say it works:** every platform the docs list as supported works.

Product context: [`README.md`](../../README.md) for the users, [`docs/ideas/discoverability-positioning.md`](../ideas/discoverability-positioning.md) for positioning

## Initiatives

One line each. The product lead infers the rung; write one here only when Matt overrides it.

- **Windows support** — the server detects Obsidian and finds the CLI on Windows · containers: #104, PR #105, PR #106
- **Reliable publishing** — npm publish stops depending on an expiring token, and a failed release raises an issue · containers: #102, #101
- **Discoverability** — directory listing and README recipes · containers: #72, #73, milestone "Discoverability"
- **Install without a terminal** — a `.mcpb` bundle, which also allows a Smithery listing · containers: #40, milestone "Discoverability"
- **Pass-through correctness** — right verbs after a vault switch, and typo hints when Obsidian is closed · containers: #57, #52
- **Parity comparison** — compare the `obsidian-cli` skill's verbs with the server's tools and ticket the gaps; starts after Windows support ships · containers: none yet

## Where the tickets live

Tracker: GitHub Issues on `stonematt/mcp-obsidian-cli`. Labels: `status: *` lifecycle, with `afk-ready` as a separate flag; see [`docs/agents/triage-labels.md`](../agents/triage-labels.md). Specs: `docs/briefs/`. Maps: none yet.

Integration branch: `dev` · release branch: `master`

## Drift

| Last architecture review | Date | Threshold |
|---|---|---|
| `0b37dd7` (setup baseline, not a review) | 2026-12-28 | 30 files or 1,500 lines |

Threshold history: none

## Vault page

Vault: `tyee` · path: `2a/ai-tooling/mcp-obsidian-cli-status.md`
