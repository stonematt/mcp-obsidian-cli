/**
 * Sign-in for HTTP mode: an in-memory OAuth provider for the MCP SDK's auth
 * router, plus the passcode page.
 *
 * Clients register themselves, but only with Claude's callback URLs. One
 * passcode approves a sign-in. All state is in memory, so a restart means
 * signing in again.
 *
 * Strangers can reach registration and the sign-in page. Nothing they do may
 * lock the owner out for good, so full stores drop their oldest entry instead
 * of refusing new ones, a client that has signed in is not dropped for one that
 * has not, and wrong passcodes only slow down the address that sent them.
 */

import express from "express";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { isIPv6 } from "node:net";
import {
  InvalidClientMetadataError,
  InvalidGrantError,
  InvalidTokenError,
} from "@modelcontextprotocol/sdk/server/auth/errors.js";

export const CALLBACK_URLS = [
  "https://claude.ai/api/mcp/auth_callback",
  "https://claude.com/api/mcp/auth_callback",
];

const ACCESS_TTL_MS = 60 * 60 * 1000;
const REFRESH_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const PENDING_TTL_MS = 10 * 60 * 1000;
const CODE_TTL_MS = 5 * 60 * 1000;
const MAX_CLIENTS = 500;
const MAX_CLIENT_BYTES = 4096;
const MAX_PENDING = 1000;

const newToken = () => randomBytes(32).toString("base64url");
const digest = (value) => createHash("sha256").update(String(value)).digest();

/** Delete expired entries, then the oldest ones until one more entry fits. */
function makeRoom(map, max, now) {
  for (const [key, entry] of map) if (entry.exp <= now) map.delete(key);
  while (map.size >= max) map.delete(map.keys().next().value);
}

/** One key per IPv4 address or IPv6 /56, the range one subscriber usually holds. */
export function addressKey(ip = "") {
  const address = ip.replace(/^::ffff:(?=\d+\.)/i, "");
  if (!isIPv6(address)) return address;
  const [head, tail] = address.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const zeros = tail === undefined ? 0 : 8 - left.length - right.length;
  const groups = [...left, ...Array(Math.max(zeros, 0)).fill("0"), ...right]
    .slice(0, 4)
    .map((g) => parseInt(g, 16) || 0);
  groups[3] &= 0xff00;
  return groups.map((g) => g.toString(16)).join(":");
}

/**
 * Throttle for wrong passcodes. Each address may fail `burst` times, then gets
 * one more try every `refillMs`. Waiting always restores it.
 */
export function createGuessThrottle({
  burst = 5,
  refillMs = 30_000,
  maxAddresses = 10_000,
  now = Date.now,
} = {}) {
  // address -> { exp }: when the address is back to a full burst.
  const debts = new Map();
  return {
    /** Milliseconds until this address may try again; 0 means now. */
    waitMs(ip) {
      const exp = debts.get(addressKey(ip))?.exp ?? 0;
      return Math.max(0, exp - now() - (burst - 1) * refillMs);
    },
    recordFailure(ip) {
      const key = addressKey(ip);
      const exp = Math.max(debts.get(key)?.exp ?? 0, now()) + refillMs;
      debts.delete(key);
      makeRoom(debts, maxAddresses, now());
      debts.set(key, { exp });
    },
  };
}

function sendPage(res, status, body) {
  res
    .status(status)
    .set({
      "Content-Security-Policy":
        "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'",
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
    })
    .type("html")
    .send(`<!doctype html><html lang="en"><meta name="viewport" content="width=device-width">
<title>Sign in</title><body style="font:18px system-ui;max-width:24em;margin:3em auto;padding:0 1em">
<h1>Sign in</h1>${body}</body></html>`);
}

// `id` is always a token made here, so it needs no escaping.
function sendForm(res, status, id, message) {
  sendPage(
    res,
    status,
    `<p>${message}</p>
<form method="post" action="/approve"><input type="hidden" name="id" value="${id}">
<input name="passcode" type="password" aria-label="Passcode" autofocus autocomplete="current-password" style="font-size:18px">
<button style="font-size:18px">Continue</button></form>`,
  );
}

/**
 * @param {{passcode: string, now?: () => number}} opts
 * @returns {{provider: object, approve: import("express").RequestHandler[]}}
 *   `provider` goes to the SDK's `mcpAuthRouter`; `approve` handles the
 *   passcode form at `POST /approve`.
 */
export function createAuth({ passcode, now = Date.now }) {
  const passcodeDigest = digest(passcode);
  const throttle = createGuessThrottle({ now });

  const clients = new Map(); // id -> { info, signedInUntil }
  const pending = new Map(); // id -> { clientId, params, exp }
  const codes = new Map(); // code -> { clientId, params, exp }
  const access = new Map(); // token -> { clientId, scopes, exp }
  const refresh = new Map(); // token -> { clientId, scopes, exp }

  function keepClient(clientId) {
    const client = clients.get(clientId);
    if (client) client.signedInUntil = now() + REFRESH_TTL_MS;
  }

  function makeRoomForClient() {
    if (clients.size < MAX_CLIENTS) return;
    let victim = clients.keys().next().value;
    for (const [id, client] of clients) {
      if (client.signedInUntil <= now()) {
        victim = id;
        break;
      }
    }
    clients.delete(victim);
  }

  function issueTokens(clientId, scopes) {
    const accessToken = newToken();
    const refreshToken = newToken();
    makeRoom(access, Infinity, now());
    makeRoom(refresh, Infinity, now());
    access.set(accessToken, { clientId, scopes, exp: now() + ACCESS_TTL_MS });
    refresh.set(refreshToken, { clientId, scopes, exp: now() + REFRESH_TTL_MS });
    keepClient(clientId);
    return {
      access_token: accessToken,
      refresh_token: refreshToken,
      token_type: "bearer",
      expires_in: ACCESS_TTL_MS / 1000,
      scope: scopes.join(" "),
    };
  }

  /** Entry for `key` if it belongs to the client and is still valid. */
  function grant(map, key, client) {
    const entry = map.get(key);
    if (!entry || entry.clientId !== client.client_id || entry.exp <= now()) {
      throw new InvalidGrantError("Invalid or expired grant");
    }
    return entry;
  }

  const provider = {
    clientsStore: {
      getClient: (id) => clients.get(id)?.info,
      registerClient(info) {
        const uris = info.redirect_uris;
        if (uris.length === 0 || !uris.every((uri) => CALLBACK_URLS.includes(uri))) {
          throw new InvalidClientMetadataError("redirect_uri not allowed");
        }
        if (JSON.stringify(info).length > MAX_CLIENT_BYTES) {
          throw new InvalidClientMetadataError("client metadata too large");
        }
        makeRoomForClient();
        clients.set(info.client_id, { info, signedInUntil: 0 });
        return info;
      },
    },
    async authorize(client, params, res) {
      const id = newToken();
      makeRoom(pending, MAX_PENDING, now());
      pending.set(id, { clientId: client.client_id, params, exp: now() + PENDING_TTL_MS });
      sendForm(
        res,
        200,
        id,
        "Enter the passcode to continue. If you did not just start this yourself, close this page.",
      );
    },
    async challengeForAuthorizationCode(client, code) {
      return grant(codes, code, client).params.codeChallenge;
    },
    async exchangeAuthorizationCode(client, code, _verifier, redirectUri) {
      const { params } = grant(codes, code, client);
      if (redirectUri && redirectUri !== params.redirectUri) {
        throw new InvalidGrantError("redirect_uri mismatch");
      }
      codes.delete(code);
      return issueTokens(client.client_id, params.scopes ?? []);
    },
    async exchangeRefreshToken(client, token) {
      const { scopes } = grant(refresh, token, client);
      refresh.delete(token);
      return issueTokens(client.client_id, scopes);
    },
    async verifyAccessToken(token) {
      const entry = access.get(token);
      if (!entry || entry.exp <= now()) throw new InvalidTokenError("Invalid or expired token");
      return {
        token,
        clientId: entry.clientId,
        scopes: entry.scopes,
        expiresAt: Math.floor(entry.exp / 1000),
      };
    },
  };

  function handleApprove(req, res) {
    const id = req.body?.id;
    const entry = pending.get(id);
    if (!entry || entry.exp <= now()) {
      sendPage(res, 400, "<p>This sign-in has expired. Go back to the app and connect again.</p>");
      return;
    }

    const wait = Math.ceil(throttle.waitMs(req.ip) / 1000);
    if (wait > 0) {
      res.set("Retry-After", String(wait));
      sendForm(res, 429, id, `Too many tries. Wait ${wait} seconds, then try again.`);
      return;
    }
    if (!timingSafeEqual(digest(req.body.passcode), passcodeDigest)) {
      throttle.recordFailure(req.ip);
      sendForm(res, 403, id, "Wrong passcode. Try again.");
      return;
    }

    pending.delete(id);
    const code = newToken();
    makeRoom(codes, Infinity, now());
    codes.set(code, { ...entry, exp: now() + CODE_TTL_MS });
    keepClient(entry.clientId);

    const target = new URL(entry.params.redirectUri);
    target.searchParams.set("code", code);
    if (entry.params.state !== undefined) target.searchParams.set("state", entry.params.state);
    res.set({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" });
    res.redirect(302, target.href);
  }

  return {
    provider,
    approve: [express.urlencoded({ extended: false, limit: "10kb" }), handleApprove],
  };
}
