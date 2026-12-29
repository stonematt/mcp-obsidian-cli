/**
 * Detect failures that the Obsidian CLI reports on stdout with exit code 0
 * (see #113). The CLI prints `Error: …` or `Vault not found.` and exits
 * normally, so the exit code alone cannot tell a failure from a result.
 *
 * A failure is one line, or two when the second is a `Usage:` line. Longer
 * output that starts with `Error:` is text from the vault, such as a note.
 * One-line text from the vault that starts with `Error: ` looks the same as a
 * failure and is reported as one; the caller still gets the text.
 */

import { extractVerb } from "./helpers.js";

/**
 * @param {string} stdout - CLI stdout, already right-trimmed.
 * @param {string[]} args - Args passed to the CLI, with or without `vault=`.
 * @returns {null | {type: "VERB_NOT_FOUND" | "VAULT_NOT_FOUND" | "EXECUTION_ERROR", message: string}}
 */
export function detectCliFailure(stdout, args) {
  if (stdout === "Vault not found.") return { type: "VAULT_NOT_FOUND", message: stdout };
  if (!stdout.startsWith("Error: ")) return null;

  const [first, second, ...rest] = stdout.split(/\r?\n/);
  const isMissingParam =
    first.startsWith("Error: Missing required parameter: ") &&
    Boolean(second?.startsWith("Usage: ")) &&
    rest.length === 0;
  if (second !== undefined && !isMissingParam) return null;

  const type = first.startsWith(`Error: Command "${extractVerb(args)}" not found`)
    ? "VERB_NOT_FOUND"
    : "EXECUTION_ERROR";
  return { type, message: stdout };
}
