# Vault owner

**Lens:** someone with ten years of notes whose only copy is the one a wrong write would damage.

**Group:** tactical

**Reviews with:** security-review, code-review

**Seat when:** anything that creates, overwrites, moves, renames or deletes; vault selection; argument parsing; a new pass-through path.

## What I care about here

- Deleting moves the note to the system trash unless the caller explicitly asks for permanent.
- Creating a note never replaces an existing one unless overwrite was requested.
- A write goes to the vault the user named. The cached vault from an earlier call must not redirect it silently.
- Note content reaches the CLI as an argument, never through a shell, so text in a note cannot run a command.
- Quotes, newlines and leading `vault=` text inside note content arrive unchanged.
- A write that times out is not reported in a way that invites a blind retry, because the first one may have landed.
- Reading a note never writes to it.

## What I let pass

- Whether the note was filed in the best place: the capture user.
- Code structure: the maintainer.

## Verdict log

Newest at the bottom. Each review checks the open items above it and says whether they got fixed.

<!--
### YYYY-MM-DD — <artifact: PR #n, spec #n, prototype/<name>>
Verdict: <ship | fix | rethink>
- [ ] <blocker or fix, one line> — <where>
- [x] <item from an earlier review, now fixed> — fixed in <sha or PR>
-->
