#!/usr/bin/env node
// Stand-in for the Obsidian CLI. Appends its pid, args and any passcode it can
// see to FAKE_CLI_LOG. A search for "hang" prints a result, ignores SIGTERM and
// never exits.
import { appendFileSync } from "node:fs";

const args = process.argv.slice(2);
appendFileSync(
  process.env.FAKE_CLI_LOG,
  JSON.stringify({ pid: process.pid, args, passcode: process.env.MCP_SIGNIN_PASSCODE ?? null }) + "\n",
);

if (args.includes("query=hang")) {
  process.on("SIGTERM", () => {});
  console.log("Partial.md: 1: partial result");
  setInterval(() => {}, 1000);
} else if (args[1] === "read") {
  console.log("# Example note\n\nBody of the example note.");
} else {
  console.log(`Example.md: 1: ran ${args[1]}`);
}
