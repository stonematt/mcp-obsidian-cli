---
name: desktop-sniff-test
description: >
  Run the MCP server sniff test against Claude Desktop. Swaps the Claude Desktop
  config to the local dev server, gives the user a test prompt, evaluates returned
  results, and restores the production config. Use when the user says "sniff test",
  "test in desktop", "desktop test", "test prompts in Claude Desktop", or wants to
  verify MCP tools/prompts work in Claude Desktop before publishing.
---

# Desktop Sniff Test

End-to-end smoke test of the MCP server in Claude Desktop. Claude Desktop can't be
automated — it requires manual copy-paste — so this skill orchestrates the config
swaps and result evaluation around that manual step.

## Prerequisites

- Obsidian must be running
- Claude Desktop must be installed
- The project must be the `mcp-obsidian-cli` repo

## Workflow

### Step 1: Swap config to local server

Read the Claude Desktop config file:
```
~/Library/Application Support/Claude/claude_desktop_config.json
```

Save the current `mcpServers.obsidian` block so it can be restored later.
Then replace it with the local dev server:

```json
"obsidian": {
  "command": "node",
  "args": ["<project-root>/bin/server.js"],
  "env": <existing env block, unchanged>
}
```

Keep every variable in the existing `env` block, not only `OBSIDIAN_VAULT`, and don't
hardcode values. Use the actual absolute path to the project root.

Tell the user:
```
Config updated to local server. Restart Claude Desktop to pick up the change.
```

### Step 2: Give the test prompt

Tell the user to paste this into Claude Desktop:

```
Read the file <project-root>/test/sniff-test-prompt.md and run every test in it.
```

Use the actual absolute path to the project root, not a placeholder.

Then say:
```
Paste that into Claude Desktop and come back with the results when it finishes.
```

Wait for the user to return with results. Do not proceed until they paste results back.

### Step 3: Evaluate results

When the user pastes the results, use a **Sonnet agent** to evaluate them. This saves
Opus tokens since evaluation is mechanical pattern-matching work.

Launch the agent with:
- The full pasted results
- The contents of `test/sniff-test-prompt.md` (so it knows the pass criteria)
- Instructions to evaluate as described below

The agent should:

1. **Parse the summary table** — extract test name, result, criteria counts
2. **Count passes and failures** — report X/N (N = total tests in sniff-test-prompt.md)
3. **For any failures**, check:
   - Was the tool call correct?
   - Did the pass criteria match what the test expects?
   - Is it a real bug or a test issue?
4. **Check content samples** — verify the quoted output looks correct (right headings,
   expected syntax patterns, reasonable data)
5. **Flag anything suspicious** even in passing tests (e.g., truncated output, unexpected
   content, wrong sort order)

The agent should return its evaluation in this format:
```
## Sniff Test Evaluation

**Result: X/N passed**

[For each test, one line: test name, your assessment, any concerns]

[If failures: specific diagnosis and suggested fix]

[Overall: ship/no-ship recommendation]
```

Relay the agent's evaluation to the user.

### Step 4: Restore production config

Restore the saved `mcpServers.obsidian` block from Step 1.

Tell the user:
```
Config restored to production. Restart Claude Desktop to pick up the change.
```

### Step 5: Summary

Report final status:
- Test results (X/N)
- Ship/no-ship recommendation
- Any issues that need fixing before publish
- If all passed: suggest next step (version bump, npm publish, etc.)
