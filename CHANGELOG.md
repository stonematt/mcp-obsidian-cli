# Changelog

## [Unreleased]

### Fixed
- **Tool calls work on Windows.** The check for a running Obsidian was macOS-only, so every call on Windows failed with `OBSIDIAN_NOT_RUNNING`. It now asks Windows directly (#104). Thanks to @onderxyilmaz (#105) and @mattymil (#106), who each reported and fixed it.
- **Windows vault names are checked.** The server now reads Obsidian's vault list on Windows, so a mistyped vault is rejected. If no vault is configured, the first call now asks which vault to use, as on macOS.
- **The install guide names the right Windows CLI file**, `Obsidian.com`, and covers registering the CLI and packaged Claude Desktop installs (#106).
- **Failed calls are reported as failures.** Obsidian prints errors such as `File "x" not found` as normal output, and the server passed them on as successful results. They now return an error (#113). A note that is only one line starting with `Error:` is also marked as an error, with its text intact.
- **The first call to a vault is retried once**, at the start of a session or after switching vaults, if Obsidian says the verb does not exist. That can happen while the vault is still loading (#57).

### Added
- **The CLI is found automatically on Windows**, on PATH or in the default install folders (#105).
- **`OBSIDIAN_SKIP_PROCESS_CHECK`** skips the check for a running Obsidian (#105).

## [2.1.0] - 2026-09-05

### Fixed
- **`obsidian_help` no longer invents verbs.** The help parser treated any flush-left `Word:` line as the start of a command list, so prose under `Options:` and `Notes:` was collected as CLI verbs — `Most`, `Quote`, `Use`, and `vault=<name>` all showed up in the verb index alongside real commands. Verbs are now read only from the `Commands` and `Developer` sections. Verified against live `obsidian-cli help`: all 102 real verbs still parse, including plugin-annotated ones like `templater:create-from-template` (#53).

### Added
- **Root [`AGENTS.md`](AGENTS.md).** Points coding agents at the README's install prompt and tells them not to hand-write `claude_desktop_config.json`. The manual config block exists as a fallback, not a first move, and this names which path is which (#92).

### Changed
- **Version bumps are one command.** `npm version <bump> --no-git-tag-version` now updates `package.json`, `package-lock.json`, and `server.json` together. Previously the three drifted apart — the last three bumps touched only `package.json`, leaving `server.json` at 2.0.2 and the lockfile at 1.4.0 (#95).
- **Manifest drift now fails the build instead of self-healing at publish.** A version-sync test asserts all three manifests agree. Nothing was published wrong before — `publish.yml` rewrote `server.json` from the git tag — but the committed files misled anyone reading the repo (#91).
- **CI runs on `dev`.** `test.yml` triggered only on `master`, so no feature PR had ever run the suite; all 198 tests sat idle until the release PR. Feature PRs are now tested before they merge (#94).
- **README leads with the install prompt.** The Claude Code install prompt is the first complete artifact on the page; the manual config JSON is collapsed below it (#89).

## [2.0.4] - 2026-07-09

### Fixed
- **`obsidian_property_set` can now set multi-valued properties.** Added a `type` parameter (`text` | `list` | `number` | `checkbox` | `date` | `datetime`). Without it the tool could only write scalar strings, so setting `tags`, `aliases`, or `Links` silently collapsed a comma-separated value into one joined string instead of a YAML list. Pass `type: "list"` with a JSON-array value (e.g. `value: '["a", "b"]'`) to write a proper list. Tool description and the `cli` reference prompt now document the gotcha.

## [2.0.3] - 2026-05-24

### Changed
- New install brief ([docs/INSTALL.md](docs/INSTALL.md)) built for Claude Code: paste one prompt and it runs the whole setup for you — checks Node, enables the Obsidian CLI, edits your Claude Desktop config, and verifies the connection. The README's Requirements section is corrected too: Obsidian's CLI ships built into the app and just needs the **Settings → General → Advanced → "Command line interface"** toggle — there's no plugin to install. Documentation only — no code changes.

## [2.0.2] - 2026-05-24

### Changed
- README now leads with a demo GIF of the Claude Desktop → Obsidian capture-and-augment workflow, and adds an Obsidian CLI badge to the header (#34). Documentation/presentation only — no code changes.

## [2.0.1] - 2026-05-23

### Changed
- `OBSIDIAN_NOT_RUNNING` message clarified — Obsidian only needs to be running, not in the foreground. It can stay minimized or backgrounded while the server reaches it (#69).
- npm and README copy rewritten to lead with the capture workflow ("save chat notes from Claude Desktop to your vault") instead of generic "MCP server for Obsidian" framing.

## [2.0.0] - 2026-05-20

This release rounds out the typed-tool surface so AI assistants can reach the same Obsidian operations the `obsidian-cli` skill exposes, adds read-only vault metadata, and lets clients opt into structured (parsed) tool output.

### Added
- **Vault metadata as MCP resources.** `obsidian://vault`, `obsidian://vault/files`, and `obsidian://vault/tags` expose the active vault's name, file list, and tag list as read-only resources — clients can browse vault structure without spending a tool call (#30).
- **`obsidian_command`** — run any Obsidian command by its ID (the same actions in the Command Palette), so prompts can trigger settings toggles, plugin actions, and editor commands directly (#19).
- **`obsidian_rename` and `obsidian_delete`** — rename and delete notes as first-class typed tools instead of hand-writing the generic verb (#16).
- **`obsidian_move`** — move or relocate a note to another folder (#15).
- **`obsidian_outline`** — pull a note's heading outline without reading the whole file (#17).
- **`obsidian_template_read` and `obsidian_history`** — read a template's contents, and view a note's saved version history (snapshots/sync revisions) (#18).
- **Opt-in structured JSON output.** `obsidian_tags` and `obsidian_tasks` can return machine-readable structured content alongside the text result, so clients that support structured tool results get parsed data instead of re-parsing strings. Text-only behavior is unchanged for clients that don't (#29).

### Changed
- **`obsidian_help` doc topics are always reachable.** `cli`, `markdown`, `bases`, and `canvas` now always return their reference doc, even when a CLI verb shares the name. Previously `obsidian_help({ topic: "bases" })` returned the `bases` verb's help and the Bases reference doc was unreachable; the shadowed verb still appears in the no-arg verb index (#56). This reverses the "verb wins on collision" behavior noted in 1.4.0.

## [1.4.0] - 2026-05-19

### Added
- `obsidian_create_from_template` typed tool wrapping `templater:create-from-template`. Expands Templater placeholders (`<% tp.date.now() %>`, `<% tp.file.title %>`, etc.) in the resulting note. Takes `template` (vault-relative path) and `file` (output path).
- `obsidian_help` is now manifest-backed. No-arg call returns a category-grouped index of every CLI verb (live from your running Obsidian). Pass a verb name (e.g. `read`, `create`, `move`) to get the live help block for that verb. Doc topics (`cli`, `markdown`, `bases`, `canvas`) still return the prompt content. Verb wins on collision.
- Generic `obsidian` tool now ships an intent→verb cheatsheet in its description (PUT / GET / MOVE-RENAME / DELETE / DISCOVER), so the model picks the right verb on the first try instead of guessing.
- Pre-call manifest validation on the generic `obsidian` tool. Calls with unknown verbs or known-bad arg names (e.g. `dest=` instead of `to=`) get an immediate hint with the suggested fix, before the CLI subprocess runs.
- Reload detection middleware on the generic `obsidian` tool. Calls that hit `restart` / `reload` / `plugin:reload` auto-refresh the cached manifest, so newly-loaded plugins' verbs are immediately available without a server restart.

### Changed
- `obsidian_create` no longer accepts `template=`. Previously, passing `template=` silently forwarded to the plain `create` verb, which copies raw bytes — Templater placeholders never expanded. If your prompts or scripts relied on the old (buggy) behavior, switch to `obsidian_create_from_template`. Tool descriptions now self-document the split.

## [1.3.3] - 2026-05-16

### Changed
- Sharper package description leading with the architectural differentiator (no REST, no API keys, 80+ commands) — visible on npm and the MCP Registry.

### Added
- README badges (npm version, downloads, MCP Registry, Node, license).
- `homepage` and `bugs` URLs in `package.json`.
- Discoverability keywords for npm and aggregator scrapers.

## [1.3.2] - 2026-05-16

### Fixed
- MCP Registry catalog entry now publishes correctly. The v1.3.1 catalog update was rejected because the description exceeded the registry's 100-char limit; the npm package shipped fine but the registry listing didn't refresh.

## [1.3.1] - 2026-05-16

### Added
- Listed in the MCP Registry at `registry.modelcontextprotocol.io` — discoverable alongside other official and community MCP servers.

## [1.3.0] - 2026-05-16

### Added
- **Multi-vault support.** If `OBSIDIAN_VAULT` is unset or names an unknown vault, the server asks you to pick one on first tool call, listing the vaults Obsidian knows about. A caller-supplied `vault=NAME` (first token in the generic `obsidian` tool) routes to that vault and is remembered for the rest of the session — no need to repeat it on every call. Tell Claude "save this in tyee" and it routes there.

### Fixed
- **Server no longer exits when Obsidian is closed.** Open Obsidian and retry — no Claude Desktop restart needed (#21).
- **Writes land in the right vault when you have multiple vaults loaded.** Previously, `OBSIDIAN_VAULT` was silently ignored and commands routed to the focused vault while reporting success; this is now correct (#23).
- **Duplicate Obsidian dock icon** on every tool call is gone — caused by a CLI-path collision on macOS, now resolved by defaulting to `obsidian-cli` instead of `obsidian`.

### Migration
- If you set `cliPath: obsidian` in `~/.config/mcp-obsidian-cli/config.yaml`, or `OBSIDIAN_CLI_PATH=obsidian` as an env var, update it to `obsidian-cli`. Defaults handle the rest.

## [1.2.0] - 2026-04-11

### Fixed
- Switch all convenience tools to array-based args, eliminating quote corruption in paths with spaces, wikilinks, and special characters (#3)

### Added
- GitHub Actions CI (test on PR/push, npm publish on version tag)
- Unit tests for parseArgs, loadConfig, and MCP response helpers (12 tests)
- Sniff test T11: create note with rich content in subdirectory

### Changed
- Extract helper functions to lib/helpers.js for testability
- Add node_modules/ to .gitignore

## [1.1.0] - 2026-04-04

### Added
- 4 MCP prompts: obsidian-cli, obsidian-markdown, obsidian-bases, obsidian-canvas
- obsidian_help tool exposing prompt content via tools
- Health check test harness (node:test)
- Desktop sniff test skill (10 manual test scenarios)

### Fixed
- Strip quotes from parsed CLI args (#3)
- Remove redundant `obsidian version` call from startup health check (#4)

## [1.0.1] - 2026-04-03

### Fixed
- Auto-discover obsidian CLI path for restricted PATH environments (PR #1)

## [1.0.0] - 2026-04-03

### Added
- Initial release: MCP server wrapping Obsidian CLI
- 15 tools: generic passthrough + typed convenience tools
- XDG-compliant YAML config with env var overrides
- CLI path auto-discovery (PATH, known macOS locations, running process)
- Health check: verify Obsidian is running before accepting connections
