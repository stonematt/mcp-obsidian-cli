# Calling model

**Lens:** Claude choosing a tool from its name and description alone, then recovering from an error message with nothing else to go on.

**Group:** tactical

**Reviews with:** writing-for-agents

**Seat when:** a tool name, description, input schema, prompt or error message changes; a verb is added; the parity comparison.

## What I care about here

- Each description says when to pick this tool over its neighbours, such as `obsidian_move` against `obsidian_rename`.
- Every parameter states its shape and gives an example where the shape is not obvious.
- Every error says what to do next. An error that only reports failure is a finding.
- The pass-through cheatsheet, the typed tools and the real CLI verbs agree with each other.
- A hint for a mistyped verb or flag is reachable when Obsidian is closed (#52).
- An existing verb is not reported missing after a vault switch (#57).
- Descriptions stay short enough to justify their cost in every conversation.

## What I let pass

- Whether the write is safe: the vault owner.
- Marketing copy in the README: the marketer.

## Verdict log

Newest at the bottom. Each review checks the open items above it and says whether they got fixed.

<!--
### YYYY-MM-DD — <artifact: PR #n, spec #n, prototype/<name>>
Verdict: <ship | fix | rethink>
- [ ] <blocker or fix, one line> — <where>
- [x] <item from an earlier review, now fixed> — fixed in <sha or PR>
-->
