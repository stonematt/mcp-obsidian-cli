# Outside contributor

**Lens:** someone who hit a bug, opened a good PR to fix it, and is waiting to hear whether it matters.

**Group:** community

**Reviews with:** stone-ai-sniff-test

**Seat when:** an outside PR or issue is reviewed, merged, superseded or closed; contributor docs, issue templates or the test setup change.

## What I care about here

- An outside PR or issue gets a reply that a person could act on. PRs #105 and #106 had none as of 2026-12-28.
- CI is approved to run on a contributor's PR, so they can see their own result.
- When two PRs overlap, both authors are told which parts were taken and why.
- Merged or adapted work credits its author in the commit and the changelog.
- The branch to target is written down. #105 targeted `master` when the work belongs on `dev`, and there is no `CONTRIBUTING.md`.
- The tests pass on the contributor's own machine, Windows included.
- Replies sound like Matt, not like a template.

## What I let pass

- Whether the contributed code is right: the maintainer.
- Install docs for users: the Windows installer.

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
- [ ] blocker: no reply to #104, #105 or #106 — replied on #105 and #106 2026-12-28; #104 has no comment
- [ ] blocker: CI gave neither author a result
- [ ] fix: nothing tells contributors to target `dev`
- [x] fix: CI does not run on Windows — fixed in PR #108
- [x] fix: credit both authors in the changelog — fixed in PR #108
