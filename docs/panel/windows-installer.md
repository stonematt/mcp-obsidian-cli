# Windows installer

**Lens:** a first-time user on Windows 11 who follows `docs/INSTALL.md` exactly, with Obsidian in its default location.

**Group:** tactical

**Reviews with:** no installed skill fits; walk each step of the docs against the code

**Seat when:** `docs/INSTALL.md`, the README install section, CLI path discovery or the running check changes; any claim about a supported platform; each release.

## What I care about here

- Every step has a Windows form with a real path, not a macOS path and a note to adapt it.
- The documented CLI file name and folder match what Obsidian installs on Windows. PRs #105 and #106 both say the current `obsidian-cli.exe` path is wrong.
- The running check and the path discovery each have a Windows branch with tests (#104).
- Editing the Claude Desktop config merges with existing servers and never overwrites them.
- Error messages do not send a Windows user to a macOS path.
- A claim that Windows works names who ran it, on what version. CI runs on Linux only as of 2026-12-28, and this seat cannot run Windows itself.

## What I let pass

- macOS behaviour, unless a Windows change breaks it: the maintainer.
- Whether the install pitch is appealing: the marketer.

## Verdict log

Newest at the bottom. Each review checks the open items above it and says whether they got fixed.

<!--
### YYYY-MM-DD — <artifact: PR #n, spec #n, prototype/<name>>
Verdict: <ship | fix | rethink>
- [ ] <blocker or fix, one line> — <where>
- [x] <item from an earlier review, now fixed> — fixed in <sha or PR>
-->

### 2026-12-28 — PR #105 and PR #106
Verdict: fix
- [x] fix: `INSTALL.md` needs the right CLI file, a full Windows config block, CLI registration and the minimum installer version — fixed in PR #108
- [x] fix: CLI discovery misses custom install folders; search PATH for `Obsidian.com` — fixed in PR #108
- [x] fix: Windows users are told "Obsidian.app is not running" — fixed in PR #108
- [ ] note: nobody on the project has run the `npx` config on Windows
