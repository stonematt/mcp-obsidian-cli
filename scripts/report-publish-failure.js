#!/usr/bin/env node
/**
 * Opens a GitHub issue for a failed run of publish.yml, or comments on the
 * open issue when the same version has already failed (see #101).
 *
 * Run by .github/workflows/publish-watchdog.yml. To see what it would write
 * for any past run, without writing:
 *
 *   node scripts/report-publish-failure.js <run-id> --dry-run
 *
 * Needs the `gh` CLI, signed in or with GH_TOKEN set. The repository comes
 * from GITHUB_REPOSITORY and defaults to stonematt/mcp-obsidian-cli.
 */

import { execFile } from "node:child_process";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

export const FAILURE_LABEL = "publish-failure";

const FAILED = new Set(["failure", "timed_out"]);

/**
 * Name of the first step that failed. A job that times out or is killed has
 * no failed step, so fall back to the step that was cut off, then the job.
 *
 * @param {Array<{name: string, conclusion: string|null, steps?: Array<{name: string, conclusion: string|null}>}>} jobs
 * @returns {string}
 */
export function findFailingStep(jobs) {
  const steps = jobs.flatMap((job) => job.steps ?? []);
  const step =
    steps.find((s) => FAILED.has(s.conclusion)) ??
    steps.find((s) => s.conclusion === "cancelled") ??
    jobs.find((job) => FAILED.has(job.conclusion));
  return step?.name ?? "unknown (the run recorded no failed step)";
}

/**
 * Version the run was publishing: from the tag when a tag started the run,
 * otherwise from package.json at the run's commit.
 */
async function resolveVersion(run, { repo, api }) {
  const tag = /^v(\d+\.\d+\.\d+.*)$/.exec(run.head_branch ?? "");
  if (tag) return tag[1];
  const file = await api(`repos/${repo}/contents/package.json?ref=${run.head_sha}`);
  return JSON.parse(Buffer.from(file.content, "base64").toString("utf8")).version;
}

/**
 * @param {object} opts
 * @param {string|number} opts.runId - Failed publish.yml run.
 * @param {string} opts.repo - `owner/name`.
 * @param {(path: string, fields?: Record<string, string|string[]>) => Promise<any>} opts.api
 *   GitHub API caller. Sends a GET, or a POST when `fields` is given.
 * @param {boolean} [opts.dryRun] - Resolve everything but write nothing.
 * @returns {Promise<{action: "create"|"comment", issue: number|null, title: string, body: string}>}
 */
export async function reportPublishFailure({ runId, repo, api, dryRun = false }) {
  const run = await api(`repos/${repo}/actions/runs/${runId}`);
  const { jobs } = await api(`repos/${repo}/actions/runs/${runId}/jobs?per_page=100`);
  const version = await resolveVersion(run, { repo, api });

  const title = `Publish failed: v${version}`;
  const facts = [
    `- **Version:** ${version}`,
    `- **Failing step:** ${findFailingStep(jobs)}`,
    `- **Run:** ${run.html_url} (attempt ${run.run_attempt})`,
  ].join("\n");

  const open = await api(
    `repos/${repo}/issues?state=open&labels=${FAILURE_LABEL}&per_page=100`,
  );
  const existing = open.find((issue) => issue.title === title && !issue.pull_request);

  if (existing) {
    const body = `Publishing v${version} failed again.\n\n${facts}`;
    if (!dryRun) await api(`repos/${repo}/issues/${existing.number}/comments`, { body });
    return { action: "comment", issue: existing.number, title, body };
  }

  const body = [
    `Publishing v${version} failed, so this release may be missing from npm, the MCP Registry or GitHub Releases.`,
    facts,
    `The tag \`v${version}\` is pushed before the publish steps, so the repository can look released when it is not. ` +
      "Once the tag exists, re-running a `master` run skips every publish step and still passes. " +
      "Check all three places before closing this issue.",
  ].join("\n\n");
  if (dryRun) return { action: "create", issue: null, title, body };

  const labels = await api(`repos/${repo}/labels?per_page=100`);
  if (!labels.some((label) => label.name === FAILURE_LABEL)) {
    await api(`repos/${repo}/labels`, {
      name: FAILURE_LABEL,
      color: "b60205",
      description: "A release did not finish publishing",
    });
  }
  const created = await api(`repos/${repo}/issues`, {
    title,
    body,
    labels: [FAILURE_LABEL, "status: triage"],
  });
  return { action: "create", issue: created.number, title, body };
}

/** GitHub API caller backed by the `gh` CLI. */
async function ghApi(path, fields) {
  const args = ["api", path];
  if (fields) args.push("--method", "POST");
  for (const [key, value] of Object.entries(fields ?? {})) {
    if (Array.isArray(value)) for (const item of value) args.push("-f", `${key}[]=${item}`);
    else args.push("-f", `${key}=${value}`);
  }
  const { stdout } = await promisify(execFile)("gh", args, { maxBuffer: 16 * 1024 * 1024 });
  return JSON.parse(stdout);
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const dryRun = args.includes("--dry-run");
  const runId = args.find((arg) => /^\d+$/.test(arg));
  if (!runId) {
    console.error("Usage: node scripts/report-publish-failure.js <run-id> [--dry-run]");
    process.exit(1);
  }
  const repo = process.env.GITHUB_REPOSITORY || "stonematt/mcp-obsidian-cli";
  const { action, issue, title, body } = await reportPublishFailure({ runId, repo, api: ghApi, dryRun });
  const target = action === "comment" ? `comment on #${issue}` : `issue${issue ? ` #${issue}` : ""}`;
  console.log(`${dryRun ? "Would write" : "Wrote"} ${target}\n\n${title}\n\n${body}`);
}
