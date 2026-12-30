// Runs bin/server.js in HTTP mode as a real process against a fake CLI. Set
// HTTP_E2E_ENTRY to test another copy, such as an installed package.
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer as createNetServer } from "node:net";
import { networkInterfaces, tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { PASSCODE, httpClient } from "./fixtures/http-client.mjs";

const ENTRY =
  process.env.HTTP_E2E_ENTRY || fileURLToPath(new URL("../bin/server.js", import.meta.url));
const FAKE_CLI = fileURLToPath(new URL("./fixtures/fake-obsidian-cli.mjs", import.meta.url));
// The fake CLI is a script with a shebang line, which Windows cannot execute.
const skip = process.platform === "win32" && "needs an executable script";

let home, env, port;

function freePort() {
  return new Promise((resolve) => {
    const s = createNetServer().listen(0, "127.0.0.1", () => {
      const { port: p } = s.address();
      s.close(() => resolve(p));
    });
  });
}

function start(overrides = {}) {
  const proc = spawn(process.execPath, [ENTRY], {
    env: { ...env, ...overrides },
    stdio: ["ignore", "pipe", "pipe"],
  });
  proc.output = "";
  proc.stdout.on("data", (d) => { proc.output += d; });
  proc.stderr.on("data", (d) => { proc.output += d; });
  proc.exited = new Promise((resolve) => proc.on("close", resolve));
  return proc;
}

const cliCalls = () =>
  readFileSync(env.FAKE_CLI_LOG, "utf8").trim().split("\n").map((l) => JSON.parse(l));

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

before(async () => {
  home = mkdtempSync(join(tmpdir(), "obsidian-http-"));
  const registry = join(home, "Library/Application Support/obsidian");
  mkdirSync(registry, { recursive: true });
  writeFileSync(join(registry, "obsidian.json"), JSON.stringify({ vaults: { a: { path: "/x/example" } } }));
  port = await freePort();
  env = {
    PATH: process.env.PATH,
    HOME: home,
    XDG_CONFIG_HOME: join(home, ".config"),
    FAKE_CLI_LOG: join(home, "cli.log"),
    OBSIDIAN_CLI_PATH: FAKE_CLI,
    OBSIDIAN_SKIP_PROCESS_CHECK: "1",
    OBSIDIAN_TIMEOUT_MS: "1500",
    OBSIDIAN_VAULT: "example",
    MCP_HTTP: "1",
    MCP_HTTP_PORT: String(port),
    MCP_PUBLIC_URL: "https://vault.example.com",
    MCP_SIGNIN_PASSCODE: PASSCODE,
  };
});
after(() => rmSync(home, { recursive: true, force: true }));

describe("HTTP mode refuses to start", { skip }, () => {
  for (const [name, overrides, message] of [
    ["without a public URL", { MCP_PUBLIC_URL: "" }, /MCP_PUBLIC_URL/],
    ["without a passcode", { MCP_SIGNIN_PASSCODE: "" }, /MCP_SIGNIN_PASSCODE/],
    ["without a vault", { OBSIDIAN_VAULT: "" }, /OBSIDIAN_VAULT/],
    ["with an unknown vault", { OBSIDIAN_VAULT: "nope" }, /known vaults/],
    ["when there are no known vaults", { HOME: "/nonexistent" }, /cannot be checked/],
  ]) {
    it(name, async () => {
      const proc = start(overrides);
      assert.equal(await proc.exited, 1);
      assert.match(proc.output, /HTTP mode cannot start/);
      assert.match(proc.output, message);
      assert.ok(!proc.output.includes(PASSCODE));
    });
  }
});

describe("HTTP mode as a process", { skip }, () => {
  let proc, client;
  before(async () => {
    proc = start();
    for (let i = 0; i < 200 && !proc.output.includes("running on http"); i++) await delay(25);
    assert.match(proc.output, /running on http:\/\/127\.0\.0\.1/);
  });
  after(async () => {
    await client?.close();
    proc.kill();
    await proc.exited;
  });

  it("listens on the loopback address only", async () => {
    const other = Object.values(networkInterfaces()).flat()
      .find((a) => a.family === "IPv4" && !a.internal);
    if (other) {
      const signal = AbortSignal.timeout(1000);
      await assert.rejects(fetch(`http://${other.address}:${port}/mcp`, { signal }));
    }
    assert.equal((await fetch(`http://127.0.0.1:${port}/mcp`, { method: "POST" })).status, 401);
  });

  it("searches and reads through the full sign-in", async () => {
    const api = httpClient(`http://127.0.0.1:${port}`);
    client = await api.connect((await api.signIn()).access_token);

    const search = await client.callTool({ name: "obsidian_search", arguments: { query: "two words" } });
    assert.equal(search.content[0].text, "Example.md: 1: ran search:context");
    const read = await client.callTool({ name: "obsidian_read", arguments: { file: "Example" } });
    assert.match(read.content[0].text, /Body of the example note/);

    const calls = cliCalls();
    assert.deepEqual(calls.map((c) => c.args), [
      ["vault=example", "search:context", "query=two words"],
      ["vault=example", "read", "file=Example"],
    ]);
    assert.ok(calls.every((c) => c.passcode === null), "the CLI must not see the passcode");
  });

  it("kills a CLI process that hangs, reports it, and serves the next call", async () => {
    const res = await client.callTool({ name: "obsidian_search", arguments: { query: "hang" } });
    assert.equal(res.isError, true);
    assert.match(res.content[0].text, /timed out after 1500ms/);

    const { pid, args } = cliCalls().at(-1);
    assert.ok(args.includes("query=hang"));
    assert.equal(isAlive(pid), false, "the CLI process is gone");

    const next = await client.callTool({ name: "obsidian_read", arguments: { file: "Example" } });
    assert.match(next.content[0].text, /Body of the example note/);
    assert.equal(proc.exitCode, null);
  });

  it("exits non-zero when the port is taken", async () => {
    const second = start();
    assert.equal(await second.exited, 1);
    assert.match(second.output, /EADDRINUSE/);
  });
});
