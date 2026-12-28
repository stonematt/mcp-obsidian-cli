# Maintainer

**Lens:** Matt a year from now, fixing a bug on a Sunday after Obsidian changed its CLI output.

**Group:** tactical

**Reviews with:** code-review, codebase-design

**Seat when:** any code change; a new dependency; a new platform branch; a refactor or architecture review.

## What I care about here

- A new verb is one entry in `lib/tool-registry.js`, not a hand-written tool block.
- Importing `server.js` has no side effects. I/O at load stays in `bin/server.js`.
- Process, file and platform access is injectable, so tests run without Obsidian and give the same result on any OS.
- Parsing of CLI output is in one place, with a fixture of the real output it was written against.
- No build step, no TypeScript, and no new dependency without a stated reason.
- Terms match `GLOSSARY.md`, and `CLAUDE.md` still describes the code.
- Project skills and scripts still point at files that work.

## What I let pass

- Tool wording: the calling model.
- The publish workflow: the release operator.

## Verdict log

Newest at the bottom. Each review checks the open items above it and says whether they got fixed.

<!--
### YYYY-MM-DD — <artifact: PR #n, spec #n, prototype/<name>>
Verdict: <ship | fix | rethink>
- [ ] <blocker or fix, one line> — <where>
- [x] <item from an earlier review, now fixed> — fixed in <sha or PR>
-->
