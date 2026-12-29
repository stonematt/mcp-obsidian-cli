import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { detectCliFailure } from "../lib/cli-failure.js";
import { createObsidianCli } from "../lib/obsidian-cli.js";

const NO_CREATE =
  'Error: Command "create" not found. Did you mean: base:create, templater:create-from-template?';

describe("detectCliFailure", () => {
  const failures = [
    ["unknown verb", 'Error: Command "nope" not found. It may require a plugin to be enabled.', ["nope"], "VERB_NOT_FOUND"],
    ["unknown verb behind vault=", NO_CREATE, ["vault=scarp", "create", "path=a.md"], "VERB_NOT_FOUND"],
    ["unknown palette command id", 'Error: Command "a:b" not found. Use "commands" to list available command IDs.', ["command", "id=a:b"], "EXECUTION_ERROR"],
    ["missing file on a write", 'Error: File "x.md" not found.', ["delete", "path=x.md"], "EXECUTION_ERROR"],
    ["missing file on a read", 'Error: File "a/x.md" not found.', ["vault=v", "read", "path=a/x.md"], "EXECUTION_ERROR"],
    ["missing template", 'Error: Template "t" not found.', ["template:read", "name=t"], "EXECUTION_ERROR"],
    ["missing parameter on a read verb", "Error: Missing required parameter: query=<text>\nUsage: search query=<text> [total]", ["search"], "EXECUTION_ERROR"],
    ["no open file on a read", "Error: No active file. Use file=<name> or path=<path> to specify a file.", ["read"], "EXECUTION_ERROR"],
    ["a disabled core plugin", "Error: Daily notes plugin is not enabled.", ["daily:read"], "EXECUTION_ERROR"],
    ["one-line vault text that looks like a failure", "Error: disk full", ["read", "path=log.md"], "EXECUTION_ERROR"],
    ["other wording on a write", "Error: Something else went wrong", ["create", "path=x.md"], "EXECUTION_ERROR"],
    ["unknown vault", "Vault not found.", ["vault=nope", "files"], "VAULT_NOT_FOUND"],
    ["unknown vault on a read", "Vault not found.", ["vault=nope", "read", "path=a.md"], "VAULT_NOT_FOUND"],
    ["missing base file", "Error: Base file not found: b", ["base:query", "file=b"], "EXECUTION_ERROR"],
  ];
  for (const [name, stdout, args, type] of failures) {
    it(`flags ${name}`, () => {
      assert.deepEqual(detectCliFailure(stdout, args), { type, message: stdout });
    });
  }

  const results = [
    ["ordinary output", "a.md\nb.md", ["files"]],
    ["empty output", "", ["files"]],
    ["a longer note that starts with Error:", 'Error: File "x.md" not found.\nSeen again today.', ["read", "path=x.md"]],
    ["a note that goes on after a usage line", "Error: Missing required parameter: query\nUsage: search query=<text>\nSeen today.", ["read", "path=x.md"]],
    ["output with Error: further down", "created\nError: none", ["create", "path=x.md"]],
  ];
  for (const [name, stdout, args] of results) {
    it(`passes ${name}`, () => {
      assert.equal(detectCliFailure(stdout, args), null);
    });
  }
});

describe("createObsidianCli — failures and the vault retry", () => {
  /** Adapter whose CLI returns each output in turn, then repeats the last. */
  function adapter(outputs, opts = {}) {
    const calls = [];
    const execFile = async (_cli, args) => {
      const stdout = outputs[Math.min(calls.length, outputs.length - 1)];
      calls.push(args);
      return { stdout, stderr: "" };
    };
    return { calls, cli: createObsidianCli({ cliPath: "obsidian", execFile, vaultRetryDelayMs: 0, ...opts }) };
  }

  it("returns a printed failure as an error", async () => {
    const { cli } = adapter(['Error: File "x.md" not found.\n']);
    const res = await cli.exec(["delete", "path=x.md"]);
    assert.deepEqual(res, {
      stdout: "",
      stderr: "",
      error: { type: "EXECUTION_ERROR", message: 'Error: File "x.md" not found.' },
    });
  });

  it("retries the same call once after a vault switch", async () => {
    const { cli, calls } = adapter(["ok", NO_CREATE, "Created: a.md"], { vault: "tyee" });
    await cli.exec(["files"]);
    const res = await cli.exec(["vault=scarp", "create", "path=a.md"]);
    assert.equal(res.error, null);
    assert.equal(res.stdout, "Created: a.md");
    assert.equal(calls.length, 3);
    assert.deepEqual(calls[1], calls[2]);
  });

  it("does not retry when the vault has already answered", async () => {
    const { cli, calls } = adapter(["ok", NO_CREATE], { vault: "tyee" });
    await cli.exec(["files"]);
    const res = await cli.exec(["create", "path=a.md"]);
    assert.equal(res.error.type, "VERB_NOT_FOUND");
    assert.equal(calls.length, 2);
  });

  it("does not retry other failures after a switch", async () => {
    const { cli, calls } = adapter(['Error: File "x.md" not found.']);
    await cli.exec(["vault=scarp", "delete", "path=x.md"]);
    assert.equal(calls.length, 1);
  });

  it("stops after one retry, explains why, and retries again next time", async () => {
    const { cli, calls } = adapter([NO_CREATE]);
    const res = await cli.exec(["vault=scarp", "create", "path=a.md"]);
    assert.equal(res.error.type, "VERB_NOT_FOUND");
    assert.match(res.error.message, /may still be loading/);
    assert.equal(calls.length, 2);
    await cli.exec(["vault=scarp", "create", "path=a.md"]);
    assert.equal(calls.length, 4);
  });

  it("does not count a help call as an answer from the vault", async () => {
    const { cli, calls } = adapter(["help text", NO_CREATE, "Created: a.md"], { vault: "scarp" });
    await cli.exec(["help"]);
    const res = await cli.exec(["create", "path=a.md"]);
    assert.equal(res.error, null);
    assert.equal(calls.length, 3);
  });
});
