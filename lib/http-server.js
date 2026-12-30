/**
 * Read-only HTTP mode. `bin/server.js` imports this file only when MCP_HTTP is
 * on, so stdio users never load it.
 *
 * Stateless Streamable HTTP: each POST to /mcp gets its own MCP server with an
 * allowlist of read tools and one fixed vault. Sign-in is in `http-auth.js`.
 */

import express from "express";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import {
  getOAuthProtectedResourceMetadataUrl,
  mcpAuthRouter,
} from "@modelcontextprotocol/sdk/server/auth/router.js";
import { requireBearerAuth } from "@modelcontextprotocol/sdk/server/auth/middleware/bearerAuth.js";
import { createServer } from "../server.js";
import { extractVerb, parseArgs } from "./helpers.js";
import { createAuth } from "./http-auth.js";

const HOST = "127.0.0.1";
const DEFAULT_PORT = 8787;
const MIN_PASSCODE_LENGTH = 16;

/** The tools served over HTTP. A new registry entry is not served until it is named here. */
export const HTTP_TOOLS = [
  "obsidian_read",
  "obsidian_search",
  "obsidian_files",
  "obsidian_backlinks",
  "obsidian_outline",
  "obsidian_tags",
  "obsidian_properties",
  "obsidian_recents",
];

/** The verbs those tools run. Anything else is refused before the CLI starts. */
const HTTP_VERBS = new Set([
  "read",
  "search:context",
  "files",
  "backlinks",
  "outline",
  "tags",
  "properties",
  "property:read",
  "recents",
]);

/**
 * Read and check the HTTP settings. Throws one error that names every problem;
 * it never repeats the passcode.
 *
 * @param {Record<string, string|undefined>} env
 * @param {Set<string>} knownVaults
 * @returns {{port: number, publicUrl: URL, passcode: string, vault: string}}
 */
export function loadHttpSettings(env, knownVaults) {
  const problems = [];

  const port = env.MCP_HTTP_PORT ? Number(env.MCP_HTTP_PORT) : DEFAULT_PORT;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    problems.push("MCP_HTTP_PORT must be a port number from 1 to 65535.");
  }

  const publicUrl = URL.canParse(env.MCP_PUBLIC_URL ?? "") ? new URL(env.MCP_PUBLIC_URL) : null;
  if (publicUrl?.protocol !== "https:" || publicUrl.href !== `${publicUrl.origin}/`) {
    problems.push(
      "MCP_PUBLIC_URL must be the public https origin with no path, for example https://vault.example.com.",
    );
  }

  const passcode = env.MCP_SIGNIN_PASSCODE ?? "";
  if (passcode.trim().length < MIN_PASSCODE_LENGTH) {
    problems.push(`MCP_SIGNIN_PASSCODE must have at least ${MIN_PASSCODE_LENGTH} characters.`);
  }

  const vault = env.OBSIDIAN_VAULT ?? "";
  if (!vault) {
    problems.push("OBSIDIAN_VAULT is required.");
  } else if (knownVaults.size === 0) {
    problems.push("OBSIDIAN_VAULT cannot be checked: Obsidian's list of known vaults is missing or empty.");
  } else if (!knownVaults.has(vault)) {
    problems.push("OBSIDIAN_VAULT is not one of Obsidian's known vaults.");
  }

  if (problems.length > 0) {
    throw new Error(`HTTP mode cannot start:\n${problems.map((p) => `  - ${p}`).join("\n")}`);
  }
  return { port, publicUrl, passcode, vault };
}

/** Wrap the ObsidianCli so that neither the vault nor the set of verbs can change. */
function lockCli(cli, vault) {
  return {
    isObsidianRunning: () => cli.isObsidianRunning(),
    getVault: () => vault,
    setVault: () => {},
    async exec(input) {
      const args = Array.isArray(input) ? input : parseArgs(input);
      if (args[0]?.startsWith("vault=") || !HTTP_VERBS.has(extractVerb(args))) {
        return {
          stdout: "",
          stderr: "",
          error: { type: "EXECUTION_ERROR", message: "Not available over HTTP." },
        };
      }
      return cli.exec([`vault=${vault}`, ...args]);
    },
  };
}

/** Caller-supplied text for the log: short, and only characters a protocol name uses. */
function logSafe(value) {
  return typeof value === "string" && /^[\w./:$-]{1,64}$/.test(value) ? value : "-";
}

/**
 * One line per request. Never logs a query string, header, token or argument;
 * the two exceptions, for a 4xx from /mcp, are the JSON-RPC method and the
 * protocol version.
 */
function requestLog(log) {
  return (req, res, next) => {
    const path = req.originalUrl.split("?")[0].slice(0, 200);
    res.on("close", () => {
      const status = res.writableFinished ? res.statusCode : `${res.statusCode} (aborted)`;
      let line = `${new Date().toISOString()} ${req.method} ${path} ${status}`;
      if (/^\/mcp\/?$/i.test(path) && res.statusCode >= 400 && res.statusCode < 500) {
        const rpc = Array.isArray(req.body) ? "batch" : logSafe(req.body?.method);
        line += ` rpc=${rpc} protocol=${logSafe(req.get("mcp-protocol-version"))}`;
      }
      log(line);
    });
    next();
  };
}

/**
 * @param {object} opts
 * @param {{publicUrl: URL, passcode: string, vault: string}} opts.settings
 * @param {object} opts.cli - ObsidianCli plus `isObsidianRunning`.
 * @param {string} opts.version
 * @param {Set<string>} opts.knownVaults
 * @param {(line: string) => void} [opts.log]
 * @param {() => number} [opts.now]
 * @returns {import("express").Express}
 */
export function createHttpApp({ settings, cli, version, knownVaults, log = console.error, now }) {
  const { publicUrl, passcode, vault } = settings;
  const mcpUrl = new URL("/mcp", publicUrl);
  const { provider, approve } = createAuth({ passcode, now });
  const lockedCli = lockCli(cli, vault);

  const app = express();
  app.disable("x-powered-by");
  // The tunnel connects from this machine and adds the caller's address.
  app.set("trust proxy", "loopback");
  app.use(requestLog(log));

  // These routes are open to strangers. Parse their bodies here, because the
  // SDK's own parsers accept far more than a sign-in needs.
  app.use(
    ["/register", "/authorize", "/token"],
    express.json({ limit: "8kb", inflate: false }),
    express.urlencoded({ limit: "8kb", extended: false, inflate: false }),
  );

  // The token and registration calls come from Claude's servers, so other
  // Claude users share their addresses. The SDK's default limits there are low
  // enough for a stranger to use up.
  app.use(
    mcpAuthRouter({
      provider,
      issuerUrl: publicUrl,
      resourceServerUrl: mcpUrl,
      clientRegistrationOptions: { rateLimit: { max: 100 } },
      tokenOptions: { rateLimit: { max: 300 } },
    }),
  );
  app.post("/approve", ...approve);

  app.all(
    "/mcp",
    requireBearerAuth({
      verifier: provider,
      resourceMetadataUrl: getOAuthProtectedResourceMetadataUrl(mcpUrl),
    }),
  );
  app.post("/mcp", express.json(), async (req, res) => {
    const server = createServer({
      cli: lockedCli,
      prompts: {},
      version,
      knownVaults,
      runtimeVault: vault,
      readOnlyTools: HTTP_TOOLS,
    });
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on("close", () => {
      transport.close();
      server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  });
  app.all("/mcp", (_req, res) => res.status(405).set("Allow", "POST").end());

  app.use((_req, res) => res.status(404).end());

  // Express's own handler prints the error, and a JSON parse error quotes the
  // request body. Report the kind of error only.
  app.use((err, _req, res, _next) => {
    const status = err.status >= 400 && err.status < 500 ? err.status : 500;
    if (status === 500) log(`${new Date().toISOString()} error ${logSafe(err.code ?? err.name)}`);
    if (res.headersSent) res.destroy();
    else res.status(status).json({ error: status === 500 ? "server_error" : "invalid_request" });
  });

  return app;
}

/** Listen on the loopback address. Rejects when the port is taken. */
export function startHttpServer({ settings, ...deps }) {
  const app = createHttpApp({ settings, ...deps });
  return new Promise((resolve, reject) => {
    const server = app.listen(settings.port, HOST);
    server.once("listening", () => resolve(server));
    server.once("error", reject);
  });
}
