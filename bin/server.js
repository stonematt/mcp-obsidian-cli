#!/usr/bin/env node
/**
 * obsidian-mcp entrypoint.
 *
 * This is the only file that performs side effects at module load:
 * config + version + prompts are read here, the CLI path is probed, the
 * adapter is built, and the stdio transport is connected (or, with
 * MCP_HTTP=1, the read-only HTTP server is started). Importing
 * `../server.js` directly produces no I/O — see `test/server.test.js`.
 *
 * Environment variables:
 *   OBSIDIAN_CLI_PATH    - Path to the obsidian CLI binary (default: "obsidian-cli")
 *   OBSIDIAN_VAULT       - Vault name to use (default: "")
 *   OBSIDIAN_TIMEOUT_MS  - Command timeout in ms (default: 15000)
 *   OBSIDIAN_SKIP_PROCESS_CHECK - Set to 1 to skip the running-process pre-check
 *
 * Read-only HTTP mode (off by default; replaces stdio). Listens on 127.0.0.1
 * only, so a tunnel must provide the public https address:
 *   MCP_HTTP             - Set to 1 to turn it on
 *   MCP_HTTP_PORT        - Local port (default: 8787)
 *   MCP_PUBLIC_URL       - Public https origin, e.g. https://vault.example.com
 *   MCP_SIGNIN_PASSCODE  - Passcode for the sign-in page, at least 16 characters
 *   OBSIDIAN_VAULT       - Required in this mode; no request can change it
 *
 * Requirements:
 *   - Obsidian must be running with the CLI plugin active.
 *   - The CLI binary is auto-discovered from common macOS and Windows
 *     locations. Set OBSIDIAN_CLI_PATH to override.
 */

import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

import {
  loadConfig,
  loadKnownVaults,
  obsidianRegistryPath,
  loadVersion,
} from "../lib/helpers.js";
import {
  createObsidianCli,
  createObsidianRunningChecker,
  isTruthyEnv,
  resolveCliPath,
} from "../lib/obsidian-cli.js";
import { createVerbManifest } from "../lib/manifest.js";
import { createServer } from "../server.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, "..");
const PROMPTS_DIR = join(REPO_ROOT, "prompts");
const PKG_JSON = join(REPO_ROOT, "package.json");

const configBase = process.env.XDG_CONFIG_HOME || join(homedir(), ".config");
const CONFIG_FILE = join(configBase, "mcp-obsidian-cli", "config.yaml");
const OBSIDIAN_REGISTRY = obsidianRegistryPath({
  platform: process.platform,
  env: process.env,
  home: homedir(),
});

const PROMPT_FILES = [
  "obsidian-cli",
  "obsidian-markdown",
  "obsidian-bases",
  "obsidian-canvas",
];

async function main() {
  const config = loadConfig(CONFIG_FILE);
  const version = loadVersion(PKG_JSON);
  const knownVaults = loadKnownVaults(OBSIDIAN_REGISTRY);

  if (isTruthyEnv(process.env.MCP_HTTP)) {
    await runHttp({ config, version, knownVaults });
    return;
  }

  const prompts = Object.fromEntries(
    PROMPT_FILES.map((slug) => [
      slug,
      readFileSync(join(PROMPTS_DIR, `${slug}.md`), "utf8"),
    ]),
  );

  const cliPath = await resolveCliPath(config.cliPath);

  // Runtime vault selection. Held in process memory only — not persisted.
  // Initialized from config when that value names a known vault; otherwise
  // null, which triggers the prompt-on-first-use flow inside createServer.
  let runtimeVault = null;
  if (config.vault) {
    if (knownVaults.size === 0 || knownVaults.has(config.vault)) {
      runtimeVault = config.vault;
    } else {
      console.error(
        `Warning: configured OBSIDIAN_VAULT='${config.vault}' is not in Obsidian's known vaults ` +
          `(${[...knownVaults].join(", ") || "<none detected>"}). ` +
          `Server will ask which vault to use on first tool call.`,
      );
    }
  }

  const isObsidianRunning = createObsidianRunningChecker();
  const cli = createObsidianCli({
    cliPath,
    vault: runtimeVault || "",
    timeoutMs: config.timeoutMs,
  });
  cli.isObsidianRunning = isObsidianRunning;

  // VerbManifest lazily fetches and caches `obsidian help`. The pass-through
  // `obsidian` tool gates calls through it for drift detection (e.g.
  // `dest=` -> `to=`) and refreshes it after restart/reload-class verbs.
  const manifest = createVerbManifest({ cli });

  const server = createServer({
    cli,
    prompts,
    manifest,
    version,
    knownVaults,
    runtimeVault,
  });

  // Preserve current behavior: warn but do not exit when Obsidian is not
  // detected. The server stays up; tool calls return OBSIDIAN_NOT_RUNNING
  // until the user opens Obsidian. (`test/run.test.js` asserts exit 0.)
  const running = await isObsidianRunning();
  if (!running) {
    console.error(
      "Warning: Obsidian not detected. Server will accept connections; tool calls will fail until Obsidian is running (it can stay backgrounded/minimized — no need to switch to it). Set OBSIDIAN_SKIP_PROCESS_CHECK=1 to bypass this check.",
    );
  }

  console.error("obsidian-mcp server running on stdio");
  await server.connect(new StdioServerTransport());
}

/** Start the read-only HTTP server. Its code is loaded only in this mode. */
async function runHttp({ config, version, knownVaults }) {
  const { loadHttpSettings, startHttpServer } = await import("../lib/http-server.js");

  let settings;
  try {
    settings = loadHttpSettings(process.env, knownVaults);
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
  // The CLI child process inherits this environment and has no use for it.
  delete process.env.MCP_SIGNIN_PASSCODE;

  const cli = createObsidianCli({
    cliPath: await resolveCliPath(config.cliPath),
    vault: settings.vault,
    timeoutMs: config.timeoutMs,
    killSignal: "SIGKILL",
  });
  cli.isObsidianRunning = createObsidianRunningChecker();

  await startHttpServer({ settings, cli, version, knownVaults });
  console.error(`obsidian-mcp server running on http://127.0.0.1:${settings.port} (read-only)`);

  if (!(await cli.isObsidianRunning())) {
    console.error("Warning: Obsidian not detected. Tool calls will fail until Obsidian is running.");
  }
}

main().catch((err) => {
  console.error("Fatal:", err);
  process.exit(1);
});
