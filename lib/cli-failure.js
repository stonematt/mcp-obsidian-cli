/**
 * Detect failures that the Obsidian CLI reports on stdout with exit code 0
 * (see #113). The CLI prints `Error: …` or `Vault not found.` and exits
 * normally, so the exit code alone cannot tell a failure from a result.
 */

/**
 * Verbs whose stdout carries text stored in the vault. That text can itself
 * start with `Error:`, so these verbs only match the CLI's exact wording.
 */
const CONTENT_VERBS = new Set([
  "read",
  "daily:read",
  "random:read",
  "template:read",
  "history:read",
  "sync:read",
  "property:read",
  "properties",
  "outline",
  "search",
  "search:context",
  "tasks",
  "task",
  "diff",
  "base:query",
  "bookmarks",
  "dev:console",
  "dev:errors",
]);

/**
 * True when `stdout` is `Error: <Kind> "<name>" not found…` on one line and
 * `<name>` is something the caller asked for.
 */
function isNotFoundLine(stdout, names) {
  if (!/^Error: [A-Z][a-z ]* "[^\n]*" not found\b[^\n]*$/.test(stdout)) return false;
  return names.some((name) => name && stdout.includes(`"${name}" not found`));
}

/**
 * @param {string} stdout - CLI stdout, already right-trimmed.
 * @param {string[]} args - Args passed to the CLI, with or without `vault=`.
 * @returns {null | {type: "COMMAND_NOT_FOUND" | "VAULT_NOT_FOUND" | "EXECUTION_ERROR", message: string}}
 */
export function detectCliFailure(stdout, args) {
  const [verb = "", ...params] = args[0]?.startsWith("vault=") ? args.slice(1) : args;

  if (stdout.startsWith("Error: Command ") && isNotFoundLine(stdout, [verb])) {
    return { type: "COMMAND_NOT_FOUND", message: stdout };
  }

  if (CONTENT_VERBS.has(verb)) {
    const values = params.map((p) => p.slice(p.indexOf("=") + 1));
    const [first, second, ...rest] = stdout.split(/\r?\n/);
    const isMissingParam =
      rest.length === 0 &&
      first.startsWith("Error: Missing required parameter: ") &&
      Boolean(second?.startsWith(`Usage: ${verb}`));
    return isMissingParam || isNotFoundLine(stdout, values)
      ? { type: "EXECUTION_ERROR", message: stdout }
      : null;
  }

  if (stdout === "Vault not found.") return { type: "VAULT_NOT_FOUND", message: stdout };
  if (stdout.startsWith("Error: ")) return { type: "EXECUTION_ERROR", message: stdout };
  return null;
}
