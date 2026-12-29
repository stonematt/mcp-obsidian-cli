import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  FAILURE_LABEL,
  findFailingStep,
  reportPublishFailure,
} from "../scripts/report-publish-failure.js";

const REPO = "o/r";
const JOBS = [
  {
    name: "publish",
    conclusion: "failure",
    steps: [
      { name: "Run npm test", conclusion: "success" },
      { name: "Publish to npm", conclusion: "failure" },
      { name: "Publish to MCP Registry", conclusion: "skipped" },
    ],
  },
];

/** Fake GitHub API. Records every write; throws on a path it does not know. */
function fakeApi({ headBranch = "master", pkgVersion = "2.1.0", issues = [], labels = [] } = {}) {
  const writes = [];
  const reads = [];
  const api = async (path, fields) => {
    if (fields) {
      writes.push({ path, fields });
      return { number: 200 };
    }
    reads.push(path);
    const route = path.replace(`repos/${REPO}/`, "").split("?")[0];
    switch (route) {
      case "actions/runs/7":
        return { head_branch: headBranch, head_sha: "abc", html_url: "https://run/7", run_attempt: 1 };
      case "actions/runs/7/jobs":
        return { jobs: JOBS };
      case "contents/package.json":
        return { content: Buffer.from(JSON.stringify({ version: pkgVersion })).toString("base64") };
      case "issues":
        return issues;
      case "labels":
        return labels;
      default:
        throw new Error(`unexpected GET ${path}`);
    }
  };
  return { api, writes, reads };
}

const report = (fake, opts = {}) =>
  reportPublishFailure({ runId: 7, repo: REPO, api: fake.api, ...opts });

describe("findFailingStep", () => {
  it("returns the first failed step", () => {
    assert.equal(findFailingStep(JOBS), "Publish to npm");
  });

  it("returns the step that was cut off when the job timed out", () => {
    const steps = [
      { name: "Run npm ci", conclusion: "success" },
      { name: "Run npm test", conclusion: "cancelled" },
    ];
    assert.equal(findFailingStep([{ name: "publish", conclusion: "timed_out", steps }]), "Run npm test");
  });

  it("falls back to the job, then to unknown", () => {
    assert.equal(findFailingStep([{ name: "publish", conclusion: "failure" }]), "publish");
    assert.match(findFailingStep([]), /^unknown/);
  });
});

describe("reportPublishFailure", () => {
  it("reads the version from package.json at the run's commit for a branch run", async () => {
    const fake = fakeApi({ pkgVersion: "2.1.0" });
    const res = await report(fake);
    assert.equal(res.title, "Publish failed: v2.1.0");
    assert.ok(fake.reads.includes("repos/o/r/contents/package.json?ref=abc"));
  });

  it("reads the version from the tag for a tag run", async () => {
    const fake = fakeApi({ headBranch: "v3.0.0-rc.1", pkgVersion: "9.9.9" });
    const res = await report(fake);
    assert.equal(res.title, "Publish failed: v3.0.0-rc.1");
    assert.ok(!fake.reads.some((path) => path.includes("package.json")));
  });

  it("creates the label and the issue on a first failure", async () => {
    const fake = fakeApi();
    const res = await report(fake);
    assert.equal(res.action, "create");
    assert.equal(res.issue, 200);
    assert.deepEqual(fake.writes.map((w) => w.path), ["repos/o/r/labels", "repos/o/r/issues"]);
    const { title, body, labels } = fake.writes[1].fields;
    assert.equal(title, "Publish failed: v2.1.0");
    assert.deepEqual(labels, [FAILURE_LABEL, "status: triage"]);
    for (const fact of ["2.1.0", "Publish to npm", "https://run/7"]) assert.ok(body.includes(fact), fact);
  });

  it("does not recreate an existing label", async () => {
    const fake = fakeApi({ labels: [{ name: FAILURE_LABEL }] });
    await report(fake);
    assert.deepEqual(fake.writes.map((w) => w.path), ["repos/o/r/issues"]);
  });

  it("comments on the open issue when the same version fails again", async () => {
    const fake = fakeApi({ issues: [{ number: 42, title: "Publish failed: v2.1.0" }] });
    const res = await report(fake);
    assert.equal(res.action, "comment");
    assert.equal(res.issue, 42);
    assert.deepEqual(fake.writes.map((w) => w.path), ["repos/o/r/issues/42/comments"]);
    assert.ok(fake.writes[0].fields.body.includes("https://run/7"));
    assert.ok(fake.reads.includes(`repos/o/r/issues?state=open&labels=${FAILURE_LABEL}&per_page=100`));
  });

  it("opens a new issue when a different version failed before", async () => {
    const fake = fakeApi({ issues: [{ number: 42, title: "Publish failed: v2.1.1" }] });
    assert.equal((await report(fake)).action, "create");
  });

  it("writes nothing in a dry run", async () => {
    for (const issues of [[], [{ number: 42, title: "Publish failed: v2.1.0" }]]) {
      const fake = fakeApi({ issues });
      await report(fake, { dryRun: true });
      assert.deepEqual(fake.writes, []);
    }
  });
});

describe("publish-watchdog.yml", () => {
  const read = (name) =>
    readFileSync(new URL(`../.github/workflows/${name}`, import.meta.url), "utf8");

  it("watches the publish workflow by its current name", () => {
    const name = /^name: (.+?)\r?$/m.exec(read("publish.yml"))[1];
    assert.ok(read("publish-watchdog.yml").includes(`workflows: ["${name}"]`));
  });
});
