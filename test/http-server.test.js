import { after, afterEach, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { TYPED_TOOL_ENTRIES } from "../lib/tool-registry.js";
import { HTTP_TOOLS, createHttpApp, loadHttpSettings } from "../lib/http-server.js";
import { addressKey, createGuessThrottle } from "../lib/http-auth.js";
import { CALLBACK, PASSCODE, httpClient } from "./fixtures/http-client.mjs";

const VAULT = "example";
const ENV = {
  MCP_PUBLIC_URL: "https://vault.example.com",
  MCP_SIGNIN_PASSCODE: PASSCODE,
  OBSIDIAN_VAULT: VAULT,
};
const KNOWN = new Set([VAULT, "other"]);

let server, api, base, calls, lines, clock, running, currentVault;

async function startApp() {
  calls = [];
  lines = [];
  clock = 0;
  running = true;
  currentVault = "other";
  const cli = {
    exec: async (args) => {
      calls.push(args);
      return { stdout: `ran ${args[1]}`, stderr: "", error: null };
    },
    getVault: () => currentVault,
    setVault: (v) => { currentVault = v; },
    isObsidianRunning: async () => running,
  };
  const app = createHttpApp({
    settings: loadHttpSettings(ENV, KNOWN),
    cli,
    version: "0.0.0",
    knownVaults: KNOWN,
    log: (line) => lines.push(line),
    now: () => Date.now() + clock,
  });
  server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  base = `http://127.0.0.1:${server.address().port}`;
  api = httpClient(base);
}

function stopApp() {
  server.closeAllConnections();
  return new Promise((resolve) => server.close(resolve));
}

/** The log line is written when the response closes, just after the client has it. */
async function logged(pattern) {
  for (let i = 0; i < 100; i++) {
    const line = lines.find((l) => pattern.test(l));
    if (line) return line;
    await delay(10);
  }
  assert.fail(`no log line matches ${pattern}: ${lines.join("\n")}`);
}

describe("HTTP settings", () => {
  const problem = (env, known = KNOWN) => {
    try {
      loadHttpSettings({ ...ENV, ...env }, known);
    } catch (err) {
      assert.ok(!err.message.includes(PASSCODE));
      return err.message;
    }
    return null;
  };

  it("accepts valid settings and defaults the port", () => {
    const settings = loadHttpSettings(ENV, KNOWN);
    assert.equal(settings.port, 8787);
    assert.equal(settings.vault, VAULT);
    assert.equal(settings.publicUrl.href, "https://vault.example.com/");
  });

  it("refuses a bad public URL", () => {
    for (const url of [
      undefined, "", "vault.example.com", "http://vault.example.com",
      "https://vault.example.com/mcp", "https://vault.example.com/?a=1",
      "https://user@vault.example.com",
    ]) {
      assert.match(problem({ MCP_PUBLIC_URL: url }) ?? "", /MCP_PUBLIC_URL/, String(url));
    }
  });

  it("refuses a missing or short passcode", () => {
    for (const code of [undefined, "", "fifteen-letters", " ".repeat(20)]) {
      assert.match(problem({ MCP_SIGNIN_PASSCODE: code }) ?? "", /MCP_SIGNIN_PASSCODE/);
    }
  });

  it("refuses a missing, unknown or uncheckable vault", () => {
    assert.match(problem({ OBSIDIAN_VAULT: undefined }), /OBSIDIAN_VAULT is required/);
    assert.match(problem({ OBSIDIAN_VAULT: "nope" }), /not one of/);
    assert.match(problem({}, new Set()), /cannot be checked/);
  });

  it("refuses a bad port and reports every problem at once", () => {
    for (const port of ["0", "abc", "70000", "80.5"]) {
      assert.match(problem({ MCP_HTTP_PORT: port }) ?? "", /MCP_HTTP_PORT/);
    }
    assert.equal(problem({ MCP_PUBLIC_URL: "", OBSIDIAN_VAULT: "" }).split("\n").length, 3);
  });
});

describe("HTTP access control", () => {
  beforeEach(startApp);
  afterEach(stopApp);

  it("refuses every method on /mcp without a token", async () => {
    for (const method of ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "HEAD"]) {
      const res = await fetch(`${base}/mcp`, { method });
      assert.equal(res.status, 401, method);
      assert.match(
        res.headers.get("www-authenticate"),
        /https:\/\/vault\.example\.com\/\.well-known\/oauth-protected-resource\/mcp/,
      );
    }
    assert.equal(calls.length, 0);
  });

  it("refuses a bad token and an expired token", async () => {
    const ping = { jsonrpc: "2.0", id: 1, method: "tools/list" };
    assert.equal((await api.rpc("wrong", ping)).status, 401);

    const { access_token } = await api.signIn();
    assert.equal((await api.rpc(access_token, ping)).status, 200);
    clock = 61 * 60 * 1000;
    assert.equal((await api.rpc(access_token, ping)).status, 401);
  });

  it("answers 405 to other methods with a valid token", async () => {
    const { access_token } = await api.signIn();
    const res = await fetch(`${base}/mcp`, { headers: { authorization: `Bearer ${access_token}` } });
    assert.equal(res.status, 405);
  });

  it("refuses a callback URL that is not Claude's", async () => {
    for (const uri of ["https://evil.example.com/cb", `${CALLBACK}/x`, "http://localhost/cb"]) {
      assert.equal((await api.register(uri)).status, 400, uri);
    }
    const { clientId, verifier } = await api.start();
    const res = await api.authorize(clientId, verifier, { redirect_uri: "https://evil.example.com/cb" });
    assert.equal(res.status, 400);
  });

  it("refuses a wrong passcode, then accepts the right one", async () => {
    const { id } = await api.start();
    const wrong = await api.approve(id, "wrong");
    assert.equal(wrong.status, 403);
    assert.equal(wrong.headers.get("location"), null);

    const right = await api.approve(id);
    assert.equal(right.status, 302);
    const location = new URL(right.headers.get("location"));
    assert.equal(location.origin + location.pathname, CALLBACK);
    assert.equal(location.searchParams.get("state"), "state-1");
    assert.equal((await api.approve(id)).status, 400, "a sign-in page works once");
  });

  it("refuses a wrong PKCE verifier and a reused or foreign code", async () => {
    const { clientId, verifier, code } = await api.approved();
    const other = await api.start();
    assert.equal((await api.exchange(clientId, code, "x".repeat(43))).status, 400);
    assert.equal((await api.exchange(other.clientId, code, verifier)).status, 400);
    assert.equal((await api.exchange(clientId, code, verifier)).status, 200);
    assert.equal((await api.exchange(clientId, code, verifier)).status, 400);
  });

  it("rotates refresh tokens", async () => {
    const { clientId, refresh_token } = await api.signIn();
    const fields = { grant_type: "refresh_token", client_id: clientId, refresh_token };
    clock = 2 * 60 * 60 * 1000;
    const res = await api.token(fields);
    assert.equal(res.status, 200);
    const { access_token } = await res.json();
    assert.equal((await api.rpc(access_token, { jsonrpc: "2.0", id: 1, method: "tools/list" })).status, 200);
    assert.equal((await api.token(fields)).status, 400);
  });

  it("slows wrong passcodes per address and recovers by waiting", async () => {
    const stranger = { "x-forwarded-for": "203.0.113.9" };
    const { id } = await api.start();
    for (let i = 0; i < 5; i++) assert.equal((await api.approve(id, "no", stranger)).status, 403);
    const blocked = await api.approve(id, PASSCODE, stranger);
    assert.equal(blocked.status, 429);
    assert.ok(Number(blocked.headers.get("retry-after")) <= 30);

    // The owner, at another address, is not affected.
    const mine = await api.start();
    assert.equal((await api.approve(mine.id, PASSCODE, { "x-forwarded-for": "198.51.100.7" })).status, 302);

    clock = 31_000;
    assert.equal((await api.approve(id, PASSCODE, stranger)).status, 302);
  });

  it("a caller cannot pick its own address", async () => {
    const { id } = await api.start();
    for (let i = 0; i < 5; i++) {
      await api.approve(id, "no", { "x-forwarded-for": `192.0.2.${i}, 203.0.113.9` });
    }
    const res = await api.approve(id, PASSCODE, { "x-forwarded-for": "192.0.2.99, 203.0.113.9" });
    assert.equal(res.status, 429);
  });

  it("uses neutral wording and no caching on the sign-in page", async () => {
    const { clientId, verifier, page } = await api.start();
    assert.doesNotMatch(page, /obsidian|vault|claude/i);
    const res = await api.authorize(clientId, verifier);
    assert.equal(res.headers.get("cache-control"), "no-store");
    assert.match(res.headers.get("content-security-policy"), /frame-ancestors 'none'/);
  });
});

describe("a stranger filling the stores", () => {
  before(startApp);
  after(stopApp);

  it("cannot push out a signed-in client or block a new sign-in", async () => {
    const mine = await api.signIn();
    const from = (i) => ({ "x-forwarded-for": `203.0.113.${i % 250}` });

    let first;
    for (let i = 0; i < 510; i++) {
      const res = await api.register(CALLBACK, from(i));
      assert.equal(res.status, 201);
      first ??= (await res.json()).client_id;
    }
    const verifier = "v".repeat(43);
    assert.equal((await api.authorize(first, verifier)).status, 400, "the oldest was dropped");

    const { clientId } = await api.start();
    for (let i = 0; i < 1010; i++) {
      assert.equal((await api.authorize(clientId, verifier, {}, from(i))).status, 200);
    }

    const refreshed = await api.token({
      grant_type: "refresh_token",
      client_id: mine.clientId,
      refresh_token: mine.refresh_token,
    });
    assert.equal(refreshed.status, 200);
    assert.ok((await api.signIn()).access_token);
  });
});

describe("sign-in body size limit", () => {
  beforeEach(startApp);
  afterEach(stopApp);

  const postForm = (path, fields) =>
    fetch(base + path, { method: "POST", redirect: "manual", body: new URLSearchParams(fields) });

  it("refuses a large form on /authorize and /token and keeps serving", async () => {
    const { clientId } = await api.start();
    const scope = " ".repeat(20_000);
    assert.equal((await postForm("/authorize", { client_id: clientId, scope })).status, 413);
    assert.equal((await postForm("/token", { client_id: clientId, scope })).status, 413);
    assert.ok((await api.signIn()).access_token);
  });

  it("refuses a large registration and keeps serving", async () => {
    const res = await fetch(`${base}/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ redirect_uris: Array(10_000).fill("x") }),
    });
    assert.equal(res.status, 413);
    assert.ok((await res.text()).length < 200);
    assert.ok((await api.signIn()).access_token);
  });

  it("still allows a normal registration and sign-in", async () => {
    const res = await api.register();
    assert.equal(res.status, 201);
    assert.deepEqual((await res.json()).redirect_uris, [CALLBACK]);

    const { access_token } = await api.signIn();
    const list = await api.rpc(access_token, { jsonrpc: "2.0", id: 1, method: "tools/list" });
    assert.equal(list.status, 200);
  });
});

describe("HTTP tools", () => {
  let token, client;
  before(async () => {
    await startApp();
    token = (await api.signIn()).access_token;
    client = await api.connect(token);
  });
  after(async () => {
    await client.close();
    await stopApp();
  });
  beforeEach(() => { calls.length = 0; });

  const rpcError = async (method, params = {}) => {
    const res = await api.rpc(token, { jsonrpc: "2.0", id: 1, method, params });
    const data = (await res.text()).match(/^data: (.*)$/m)[1];
    return JSON.parse(data);
  };

  it("serves exactly the read-only allowlist", async () => {
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map((t) => t.name).sort(), [
      "obsidian_backlinks",
      "obsidian_files",
      "obsidian_outline",
      "obsidian_properties",
      "obsidian_read",
      "obsidian_recents",
      "obsidian_search",
      "obsidian_tags",
    ]);
    assert.ok(tools.every((t) => t.annotations.readOnlyHint === true));
    assert.deepEqual(Object.keys(client.getServerCapabilities()), ["tools"]);
  });

  it("refuses the pass-through and every other typed tool", async () => {
    const others = TYPED_TOOL_ENTRIES.map((e) => e.name).filter((n) => !HTTP_TOOLS.includes(n));
    assert.equal(others.length, TYPED_TOOL_ENTRIES.length - HTTP_TOOLS.length);
    for (const name of ["obsidian", ...others]) {
      const reply = await rpcError("tools/call", {
        name,
        arguments: { command: "read file=x", file: "x", path: "x", name: "x", value: "x", content: "x", to: "x", id: "x" },
      });
      assert.ok(reply.error || reply.result.isError, name);
      assert.match(JSON.stringify(reply), /not found/i, name);
    }
    assert.equal(calls.length, 0);
  });

  it("refuses resources and prompts", async () => {
    for (const [method, params] of [
      ["resources/list"],
      ["resources/read", { uri: "obsidian://vault" }],
      ["prompts/list"],
      ["prompts/get", { name: "obsidian-cli" }],
    ]) {
      assert.equal((await rpcError(method, params)).error.code, -32601, method);
    }
    assert.equal(calls.length, 0);
  });

  it("runs every served tool against the fixed vault with a read verb", async () => {
    const args = { file: "Note", query: "text" };
    for (const name of HTTP_TOOLS) {
      const res = await client.callTool({ name, arguments: args });
      assert.ok(!res.isError, name);
    }
    await client.callTool({ name: "obsidian_properties", arguments: { file: "Note", name: "status" } });
    assert.ok(calls.every((c) => c[0] === `vault=${VAULT}`));
    assert.deepEqual(calls.map((c) => c[1]), [
      "read", "search:context", "files", "backlinks", "outline", "tags", "properties", "recents",
      "property:read",
    ]);
  });

  it("cannot be talked into another vault or verb through arguments", async () => {
    await client.callTool({
      name: "obsidian_read",
      arguments: { file: "vault=other", path: "x delete path=y", vault: "other", command: "delete" },
    });
    await client.callTool({
      name: "obsidian_search",
      arguments: { query: "vault=other\ndelete path=y", path: "vault=other" },
    });
    await client.callTool({ name: "obsidian_recents", arguments: { vault: "other" } });
    assert.deepEqual(calls, [
      ["vault=example", "read", "file=vault=other", "path=x delete path=y"],
      ["vault=example", "search:context", "query=vault=other\ndelete path=y", "path=vault=other"],
      ["vault=example", "recents"],
    ]);
  });

  it("reports that Obsidian is not running and stays up", async () => {
    running = false;
    try {
      const res = await client.callTool({ name: "obsidian_read", arguments: { file: "x" } });
      assert.equal(res.isError, true);
      assert.match(res.content[0].text, /not running/);
    } finally {
      running = true;
    }
    assert.ok(!(await client.callTool({ name: "obsidian_read", arguments: { file: "x" } })).isError);
  });
});

describe("HTTP request log", () => {
  before(startApp);
  after(stopApp);

  it("names the method and protocol on a 4xx, and never logs secrets or content", async () => {
    const { clientId, verifier, id, code } = await api.approved();
    const tokens = await (await api.exchange(clientId, code, verifier)).json();
    const wrong = await api.start();
    await api.approve(wrong.id, "wrong-passcode-text");

    const call = {
      jsonrpc: "2.0", id: 1, method: "tools/call",
      params: { name: "obsidian_read", arguments: { file: "private-note" } },
    };
    await (await api.rpc(tokens.access_token, call)).text();
    const bad = await api.rpc(tokens.access_token, call, { "mcp-protocol-version": "1999-01-01" });
    assert.equal(bad.status, 400);
    assert.match(
      await logged(/ POST \/mcp 400 /),
      /^\d{4}-\S+Z POST \/mcp 400 rpc=tools\/call protocol=1999-01-01$/,
    );

    // A body that does not parse, and a hostile method name.
    assert.equal((await api.rpc(tokens.access_token, '{"private-body')).status, 400);
    await api.rpc(
      tokens.access_token,
      { ...call, method: "private words\nin a method" },
      { "mcp-protocol-version": "1999-01-01" },
    );
    await fetch(`${base}/nowhere?private-query=1`);
    await logged(/ GET \/nowhere 404$/);

    const all = lines.join("\n");
    for (const secret of [
      PASSCODE, "wrong-passcode-text", "private", "ran read", id, code, verifier, clientId,
      tokens.access_token, tokens.refresh_token, "?",
    ]) {
      assert.ok(!all.includes(secret), `log contains ${secret}`);
    }
    assert.ok(lines.every((l) => /^\d{4}-\d\d-\d\dT[\d:.]+Z [A-Z]+ \/\S* \d{3}( |$)/.test(l)), all);
  });
});

describe("guess throttle", () => {
  it("allows a burst, then one try per interval, and never locks for good", () => {
    let t = 0;
    const throttle = createGuessThrottle({ now: () => t });
    for (let i = 0; i < 5; i++) {
      assert.equal(throttle.waitMs("192.0.2.1"), 0);
      throttle.recordFailure("192.0.2.1");
    }
    assert.equal(throttle.waitMs("192.0.2.1"), 30_000);
    t = 30_000;
    assert.equal(throttle.waitMs("192.0.2.1"), 0);
    throttle.recordFailure("192.0.2.1");
    assert.equal(throttle.waitMs("192.0.2.1"), 30_000);
  });

  it("groups IPv6 callers by /56", () => {
    assert.equal(addressKey("2001:db8:0:1200::1"), addressKey("2001:db8::12ff:0:0:0:5"));
    assert.notEqual(addressKey("2001:db8:0:1200::1"), addressKey("2001:db8:0:1300::1"));
    assert.equal(addressKey("::ffff:192.0.2.1"), "192.0.2.1");
  });
});
