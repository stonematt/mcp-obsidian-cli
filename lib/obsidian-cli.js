/**
 * ObsidianCli — adapter around the `obsidian-cli` subprocess.
 *
 * One method: `exec(args)`. Owns vault injection, timeout, ENOENT mapping,
 * failures the CLI prints with exit code 0, one retry when a newly targeted
 * vault does not know a verb yet, and CLI-path resolution. Result shape:
 * `{ stdout, stderr, error | null }` where `error` is `{ type, message }` with
 * `type ∈ {CLI_NOT_FOUND, TIMEOUT, VERB_NOT_FOUND, VAULT_NOT_FOUND,
 * EXECUTION_ERROR}`. Tests inject a fake `execFile` via the constructor.
 */

import { execFile as nodeExecFile } from "node:child_process";
import { existsSync as nodeExistsSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { homedir } from "node:os";
import { join, win32 } from "node:path";
import { detectCliFailure } from "./cli-failure.js";
import { buildCliArgs, cliNotFoundMessage, extractLeadingVault, extractVerb } from "./helpers.js";

const defaultExecFile = promisify(nodeExecFile);

/**
 * Well-known CLI install locations, in probe order. macOS paths come first
 * on every platform (tests index `KNOWN_CLI_PATHS[0]`); Windows locations
 * are appended when running on win32. Obsidian ships the Windows CLI as
 * `Obsidian.com` next to `Obsidian.exe`.
 *
 * @param {string} [platform] - `process.platform` or a test override.
 * @param {Record<string, string|undefined>} [env] - `process.env` or a test override.
 * @returns {string[]}
 */
export function getKnownCliPaths(platform = process.platform, env = process.env) {
  const paths = [
    "/Applications/Obsidian.app/Contents/MacOS/obsidian-cli",
    join(homedir(), "Applications/Obsidian.app/Contents/MacOS/obsidian-cli"),
  ];
  if (platform === "win32") {
    const programFiles = env.ProgramFiles || "C:\\Program Files";
    paths.push(win32.join(programFiles, "Obsidian", "Obsidian.com"));
    if (env.LOCALAPPDATA) {
      paths.push(win32.join(env.LOCALAPPDATA, "Programs", "Obsidian", "Obsidian.com"));
    }
  }
  return paths;
}

export const KNOWN_CLI_PATHS = getKnownCliPaths();

export const OBSIDIAN_PROCESS_PATTERN =
  "/Applications/Obsidian.app/Contents/MacOS/Obsidian$";

/** Windows image name probed via `tasklist`. */
export const OBSIDIAN_WINDOWS_IMAGE = "Obsidian.exe";

/** Env var that disables the running-process pre-check entirely. */
export const SKIP_PROCESS_CHECK_ENV = "OBSIDIAN_SKIP_PROCESS_CHECK";

const DEFAULT_RUNNING_CACHE_TTL_MS = 5000;

/** Wait before the one retry against a vault that may still be loading. */
const DEFAULT_VAULT_RETRY_DELAY_MS = 1500;

/**
 * Interpret an env flag as boolean: `1`, `true`, `yes`, `on` (case-insensitive).
 * @param {string|undefined} value
 * @returns {boolean}
 */
export function isTruthyEnv(value) {
  if (value == null) return false;
  return ["1", "true", "yes", "on"].includes(String(value).trim().toLowerCase());
}

/**
 * Find `Obsidian.com` in the Windows PATH. Registering the CLI in Obsidian
 * adds its install folder there, which also covers custom install locations.
 *
 * @param {Record<string, string|undefined>} env
 * @param {(p: string) => boolean} existsSync
 * @returns {string|null}
 */
function findWindowsCliOnPath(env, existsSync) {
  // process.env is case-insensitive on Windows; a plain copy of it is not.
  const pathVar = env.PATH ?? env.Path ?? "";
  for (const entry of pathVar.split(";")) {
    const dir = entry.trim().replace(/^"|"$/g, "");
    if (!dir) continue;
    const candidate = win32.join(dir, "Obsidian.com");
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

/**
 * Resolve the configured CLI path. If the configured value is the default
 * sentinel `"obsidian-cli"`, search PATH, then well-known install locations,
 * then (macOS) a running Obsidian process. Falls back to the configured
 * value if nothing is found.
 *
 * @param {string} configured - The configured CLI path.
 * @param {{execFile?: Function, existsSync?: Function, platform?: string, env?: object}} deps - Injectable deps for tests.
 * @returns {Promise<string>}
 */
export async function resolveCliPath(configured, deps = {}) {
  const execFile = deps.execFile || defaultExecFile;
  const existsSync = deps.existsSync || nodeExistsSync;
  const platform = deps.platform ?? process.platform;
  const env = deps.env ?? process.env;
  const knownPaths = getKnownCliPaths(platform, env);

  if (configured !== "obsidian-cli") return configured;

  if (platform === "win32") {
    return (
      findWindowsCliOnPath(env, existsSync) ??
      knownPaths.find((p) => existsSync(p)) ??
      configured
    );
  }

  try {
    const { stdout } = await execFile("which", ["obsidian-cli"], { timeout: 2000 });
    const resolved = stdout.trim();
    if (resolved) return resolved;
  } catch { /* not on PATH */ }

  for (const p of knownPaths) {
    if (existsSync(p)) return p;
  }

  try {
    const { stdout } = await execFile(
      "pgrep",
      ["-lf", "/Applications/Obsidian.app/Contents/MacOS/Obsidian$"],
      { timeout: 2000 }
    );
    const match = stdout.match(/(\S*\/Contents\/MacOS\/)Obsidian/i);
    if (match) {
      const cliPath = `${match[1]}obsidian-cli`;
      if (existsSync(cliPath)) return cliPath;
    }
  } catch { /* no running process */ }

  return configured;
}

/**
 * Build a closure-scoped checker that reports whether Obsidian is running.
 * Results are cached for `ttlMs` to avoid hammering the process table on
 * every tool call.
 *
 * Platform strategy:
 *   - win32: `tasklist /FI "IMAGENAME eq Obsidian.exe" /FO CSV /NH`. tasklist
 *     exits 0 whether or not anything matched and its "no tasks" message is
 *     localized (e.g. Turkish "BİLGİ: ..."), so neither the exit code nor the
 *     message text is trusted — only a case-insensitive `obsidian.exe` in
 *     stdout counts as a hit.
 *   - everything else: `pgrep -f <macOS bundle path>`; non-zero exit means
 *     not running.
 *
 * Setting `OBSIDIAN_SKIP_PROCESS_CHECK=1` (also `true`/`yes`/`on`) bypasses
 * the probe and the checker always reports `true`.
 *
 * @param {{execFile?: Function, ttlMs?: number, platform?: string, env?: object}} deps
 * @returns {() => Promise<boolean>}
 */
export function createObsidianRunningChecker(deps = {}) {
  const execFile = deps.execFile || defaultExecFile;
  const ttlMs = deps.ttlMs ?? DEFAULT_RUNNING_CACHE_TTL_MS;
  const platform = deps.platform ?? process.platform;
  const env = deps.env ?? process.env;
  let cache = { value: null, at: 0 };

  async function probe() {
    if (platform === "win32") {
      try {
        const { stdout } = await execFile(
          "tasklist",
          ["/FI", `IMAGENAME eq ${OBSIDIAN_WINDOWS_IMAGE}`, "/FO", "CSV", "/NH"],
          { timeout: 5000, windowsHide: true },
        );
        return /obsidian\.exe/i.test(String(stdout ?? ""));
      } catch {
        return false;
      }
    }
    try {
      await execFile("pgrep", ["-f", OBSIDIAN_PROCESS_PATTERN], { timeout: 2000 });
      return true;
    } catch {
      return false;
    }
  }

  return async function isObsidianRunning() {
    if (isTruthyEnv(env[SKIP_PROCESS_CHECK_ENV])) return true;

    const now = Date.now();
    if (cache.value !== null && now - cache.at < ttlMs) {
      return cache.value;
    }
    const running = await probe();
    cache = { value: running, at: now };
    return running;
  };
}

/**
 * Create an ObsidianCli adapter. The returned object holds the CLI path,
 * timeout, and a mutable runtime vault (`setVault`/`getVault`); the vault
 * is automatically injected as the first arg unless the caller already
 * supplied `vault=...` as the leading token.
 *
 * A vault that Obsidian is still loading can reject a valid verb as "not
 * found" (see #57). The first call to a different vault is therefore retried
 * once on that error. The rejected call never ran, so the retry cannot repeat
 * a write.
 *
 * @param {object} opts
 * @param {string} opts.cliPath
 * @param {string} [opts.vault]
 * @param {number} [opts.timeoutMs]
 * @param {Function} [opts.execFile] - Promisified execFile-like; injectable for tests.
 * @param {number} [opts.vaultRetryDelayMs]
 * @param {string} [opts.killSignal] - Signal sent on timeout. A CLI process that
 *   ignores the default SIGTERM keeps the call open until it exits; SIGKILL does not.
 * @returns {{ exec: (input: string | string[]) => Promise<{stdout: string, stderr: string, error: null | {type: string, message: string}}>, setVault: (v: string) => void, getVault: () => string }}
 */
export function createObsidianCli({
  cliPath,
  vault = "",
  timeoutMs = 15000,
  execFile = defaultExecFile,
  vaultRetryDelayMs = DEFAULT_VAULT_RETRY_DELAY_MS,
  killSignal = "SIGTERM",
} = {}) {
  let currentVault = vault;
  // The vault that last answered a call. `null` until the first answer.
  let settledVault = null;

  async function run(args) {
    try {
      const { stdout, stderr } = await execFile(cliPath, args, {
        timeout: timeoutMs,
        killSignal,
        maxBuffer: 4 * 1024 * 1024,
        env: { ...process.env },
      });
      const out = stdout.trimEnd();
      const failure = detectCliFailure(out, args);
      if (failure) return { stdout: "", stderr: "", error: failure };
      return { stdout: out, stderr: stderr.trimEnd(), error: null };
    } catch (err) {
      if (err.code === "ENOENT") {
        return {
          stdout: "",
          stderr: "",
          error: {
            type: "CLI_NOT_FOUND",
            message: cliNotFoundMessage(cliPath),
          },
        };
      }
      if (err.killed) {
        return {
          stdout: "",
          stderr: "",
          error: {
            type: "TIMEOUT",
            message: `Command timed out after ${timeoutMs}ms. Set OBSIDIAN_TIMEOUT_MS to increase timeout.`,
          },
        };
      }
      const msg = err.stderr?.trimEnd() || err.message;
      return {
        stdout: "",
        stderr: "",
        error: { type: "EXECUTION_ERROR", message: msg },
      };
    }
  }

  return {
    getVault() {
      return currentVault;
    },
    setVault(v) {
      currentVault = v;
    },
    async exec(input) {
      const args = buildCliArgs(input, currentVault);
      const target = extractLeadingVault(args) ?? "";
      const verb = extractVerb(args);
      const isNewTarget = target !== settledVault;

      let result = await run(args);
      if (isNewTarget && result.error?.type === "VERB_NOT_FOUND") {
        await delay(vaultRetryDelayMs);
        result = await run(args);
        if (result.error?.type === "VERB_NOT_FOUND") {
          result.error.message +=
            `\nIf "${verb}" is a valid verb, the vault may still be loading. Wait a few seconds and retry.`;
        }
      }

      // `help` answers from the CLI itself, so it says nothing about the vault.
      const answered = !result.error || result.error.type === "EXECUTION_ERROR";
      if (answered && verb !== "help") settledVault = target;
      return result;
    },
  };
}
