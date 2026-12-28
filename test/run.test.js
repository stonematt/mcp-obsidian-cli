import { spawn } from "node:child_process";
import { test, describe } from "node:test";
import { fileURLToPath } from "node:url";
import { createObsidianRunningChecker } from "../lib/obsidian-cli.js";

// Use the server's own checker, so the skip conditions below agree with what
// the server under test will report.
const obsidianRunning = await createObsidianRunningChecker()();

async function runServerOnce() {
  // fileURLToPath (not URL#pathname) so Windows drive letters resolve correctly.
  const serverPath = fileURLToPath(new URL("../bin/server.js", import.meta.url));
  const proc = spawn("node", [serverPath], {
    stdio: ["pipe", "pipe", "pipe"],
    timeout: 10000,
  });

  let stderr = "";
  proc.stderr.on("data", (chunk) => { stderr += chunk.toString(); });

  await new Promise((resolve) => {
    proc.stderr.on("data", () => {
      setTimeout(() => {
        proc.stdin.end();
        resolve();
      }, 100);
    });
    setTimeout(resolve, 3000);
  });

  const exitCode = await new Promise((resolve) => {
    proc.on("close", (code) => setTimeout(() => resolve(code), 50));
    proc.on("error", () => resolve(1));
    setTimeout(() => resolve(1), 5000);
  });

  return { exitCode, stderr };
}

describe("startup", () => {
  test("connects and exits cleanly regardless of Obsidian state", async () => {
    const { exitCode, stderr } = await runServerOnce();
    if (exitCode !== 0) {
      throw new Error(`Expected exit code 0, got ${exitCode}. stderr: ${stderr}`);
    }
    if (!stderr.includes("obsidian-mcp server running")) {
      throw new Error(`Expected "obsidian-mcp server running" in stderr, got: ${stderr}`);
    }
  });

  test("warns on stderr when Obsidian is not running", { skip: obsidianRunning && "Obsidian is running" }, async () => {
    const { stderr } = await runServerOnce();
    if (!stderr.includes("Obsidian not detected")) {
      throw new Error(`Expected "Obsidian not detected" warning in stderr, got: ${stderr}`);
    }
  });

  test("no warning when Obsidian is running", { skip: !obsidianRunning && "Obsidian is not running" }, async () => {
    const { stderr } = await runServerOnce();
    if (stderr.includes("Obsidian not detected")) {
      throw new Error(`Unexpected "not detected" warning when Obsidian is running. stderr: ${stderr}`);
    }
  });
});
