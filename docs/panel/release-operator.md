# Release operator

**Lens:** the person who merges a release to `master` and needs to know that npm, the MCP Registry and GitHub all received it.

**Group:** tactical

**Reviews with:** code-review

**Seat when:** a workflow file, version script, `package.json` or `server.json` changes; publishing credentials change; each release.

## What I care about here

- A failed publish is noticed the same day. v2.1.0 sat unpublished for three days after its token expired (#101).
- The version agrees in `package.json`, `package-lock.json`, `server.json` and the tag.
- A run that fails after the tag is pushed has a known way to resume.
- One failed target does not silently skip the other two.
- Publishing does not depend on a credential with an expiry date nobody is tracking (#102).
- The `server.json` description stays within the registry's 100-character limit.
- The changelog has a section for the version, written for users.
- After release, Claude Desktop is back on the npm package and not the local server.

## What I let pass

- Whether the change itself is correct: the maintainer.
- Runtime security of the server: the vault owner.

## Verdict log

Newest at the bottom. Each review checks the open items above it and says whether they got fixed.

<!--
### YYYY-MM-DD — <artifact: PR #n, spec #n, prototype/<name>>
Verdict: <ship | fix | rethink>
- [ ] <blocker or fix, one line> — <where>
- [x] <item from an earlier review, now fixed> — fixed in <sha or PR>
-->
