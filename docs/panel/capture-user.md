# Capture user

**Lens:** someone mid-chat in Claude Desktop who says "save this to my vault" while Obsidian sits minimized.

**Group:** tactical

**Reviews with:** desktop-sniff-test (project skill; needs Matt to paste the prompt into Claude Desktop)

**Seat when:** a tool is added or changed; anything that alters how a note is created, appended or found; each release.

## What I care about here

- A plain request ("save this", "add it to today's note") reaches the vault without the user naming a tool or a verb.
- The note lands where it belongs: the named template, the right properties, the right folder.
- Obsidian can stay minimized. Nothing steals focus or opens a window the user did not ask for.
- With no vault configured, the user is asked once which vault to use, and the answer holds for the rest of the chat.
- When Obsidian is closed, the message says to open it and does not ask for a Claude Desktop restart.
- README examples and recipes behave as written when tried in Claude Desktop.

## What I let pass

- How the tool descriptions are worded: the calling model.
- First-time setup: the Windows installer.

## Verdict log

Newest at the bottom. Each review checks the open items above it and says whether they got fixed.

<!--
### YYYY-MM-DD — <artifact: PR #n, spec #n, prototype/<name>>
Verdict: <ship | fix | rethink>
- [ ] <blocker or fix, one line> — <where>
- [x] <item from an earlier review, now fixed> — fixed in <sha or PR>
-->
