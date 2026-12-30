// Sign-in steps for the HTTP tests. The server advertises its public https
// address, so every call here goes to the local address with the same path.
import { createHash, randomBytes } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

export const CALLBACK = "https://claude.ai/api/mcp/auth_callback";
export const PASSCODE = "example-passcode-1234";

export function httpClient(base) {
  const post = (path, body, headers = {}) =>
    fetch(base + path, { method: "POST", redirect: "manual", body, headers });

  const api = {
    register: (redirectUri = CALLBACK, headers = {}) =>
      post(
        "/register",
        JSON.stringify({ redirect_uris: [redirectUri], token_endpoint_auth_method: "none" }),
        { "content-type": "application/json", ...headers },
      ),
    authorize(clientId, verifier, extra = {}, headers = {}) {
      const query = new URLSearchParams({
        response_type: "code",
        client_id: clientId,
        redirect_uri: CALLBACK,
        code_challenge: createHash("sha256").update(verifier).digest("base64url"),
        code_challenge_method: "S256",
        state: "state-1",
        ...extra,
      });
      return fetch(`${base}/authorize?${query}`, { redirect: "manual", headers });
    },
    approve: (id, passcode = PASSCODE, headers = {}) =>
      post("/approve", new URLSearchParams({ id, passcode }), headers),
    token: (fields) => post("/token", new URLSearchParams(fields)),
    exchange: (clientId, code, verifier) =>
      api.token({
        grant_type: "authorization_code",
        client_id: clientId,
        code,
        code_verifier: verifier,
        redirect_uri: CALLBACK,
      }),

    /** Register and open the sign-in page. */
    async start() {
      const clientId = (await (await api.register()).json()).client_id;
      const verifier = randomBytes(32).toString("base64url");
      const page = await (await api.authorize(clientId, verifier)).text();
      return { clientId, verifier, page, id: page.match(/name="id" value="([^"]+)"/)[1] };
    },
    /** Start, then give the right passcode. */
    async approved() {
      const signIn = await api.start();
      const res = await api.approve(signIn.id);
      const location = new URL(res.headers.get("location"));
      return { ...signIn, location, code: location.searchParams.get("code") };
    },
    async signIn() {
      const { clientId, verifier, code } = await api.approved();
      return { clientId, ...(await (await api.exchange(clientId, code, verifier)).json()) };
    },
    async connect(accessToken) {
      const client = new Client({ name: "test", version: "0" });
      await client.connect(
        new StreamableHTTPClientTransport(new URL(`${base}/mcp`), {
          requestInit: { headers: { Authorization: `Bearer ${accessToken}` } },
        }),
      );
      return client;
    },
    rpc: (accessToken, body, headers = {}) =>
      post("/mcp", typeof body === "string" ? body : JSON.stringify(body), {
        authorization: `Bearer ${accessToken}`,
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        ...headers,
      }),
  };
  return api;
}
