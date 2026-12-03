import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { consent, register } from "./assistant-auth.mjs";
import { trackingLink, adProviders } from "./ads-platforms.mjs";
import { POST as auth } from "../app/api/assistentes/[action]/route.js";
import { POST as mcp } from "../app/api/mcp/route.js";
import { POST as ads } from "../app/api/ads/[provider]/[action]/route.js";
const base = "https://finan-as-e-ads.vercel.app",
  redirect = "https://claude.ai/api/mcp/auth_callback";
const challenge = (v) => createHash("sha256").update(v).digest("base64url");
test("registration binds the client to the exact callback and supported scopes", () => {
  const p = {
    client_id: register([redirect]),
    redirect_uri: redirect,
    response_type: "code",
    code_challenge_method: "S256",
    code_challenge: challenge("v".repeat(48)),
    state: "test",
  };
  assert.ok(consent(p, base));
  for (const invalid of [
    { scope: "ads:write" },
    { redirect_uri: "http://localhost:3000/callback" },
    { resource: "https://elsewhere.invalid" },
    { code_challenge_method: "plain" },
  ])
    assert.equal(consent({ ...p, ...invalid }, base), null);
  assert.equal(register(["https://untrusted.invalid/callback"]), null);
});
test("campaign parameters preserve destination and platform macros", () => {
  for (const p of Object.keys(adProviders)) {
    const link = trackingLink(
      p,
      "https://example.org/?source=keep&utm_source=old#order",
    );
    assert.ok(link.includes(adProviders[p].params));
    assert.ok(link.endsWith("#order"));
    assert.ok(link.includes("source=keep"));
    assert.ok(!link.includes("=old"));
  }
  assert.throws(() => trackingLink("meta", "javascript:alert(0)"));
});
test("authorization, PKCE, scope, single-use exchange, rotation and revocation", async (t) => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "http://127.0.0.1:31099";
  process.env.SUPABASE_SECRET_KEY = "local-fixture-key";
  const rows = [];
  t.mock.method(globalThis, "fetch", async (input, init = {}) => {
    const req = new Request(input, init),
      url = new URL(req.url);
    assert.equal(url.hostname, "127.0.0.1");
    if (url.pathname === "/auth/v1/user")
      return Response.json({
        id: "owner",
        app_metadata: { pluggy_owner: true },
        identities: [],
      });
    if (url.pathname.endsWith("/financial_accounts"))
      return Response.json([{ current_balance: 15, available_balance: 12 }]);
    assert.ok(url.pathname.endsWith("/assistant_connections"));
    const values = req.body ? await req.json() : null;
    const found = rows.filter((row) =>
      [...url.searchParams].every(([key, expr]) => {
        if (key === "select" || key === "order") return true;
        if (expr.startsWith("gt.")) return row[key] > expr.slice(3);
        return String(row[key]) === expr.slice(3);
      }),
    );
    if (req.method === "POST") {
      rows.push({ ...values, id: randomUUID() });
      return new Response(null, { status: 201 });
    }
    if (req.method === "PATCH")
      found.forEach((row) => Object.assign(row, values));
    if (req.method === "DELETE")
      found.forEach((row) => rows.splice(rows.indexOf(row), 1));
    return Response.json(found);
  });
  const post = (action, body, form = false) =>
    auth(
      new Request(base + "/api/assistentes/" + action, {
        method: "POST",
        headers: form ? {} : { authorization: "Bearer owner-session" },
        body: form ? new URLSearchParams(body) : JSON.stringify(body),
      }),
      { params: { action } },
    );
  const { client_id } = await (
    await post("register", {
      redirect_uris: [redirect],
      token_endpoint_auth_method: "none",
    })
  ).json();
  const verifier = "v".repeat(48);
  const params = {
    client_id,
    redirect_uri: redirect,
    state: "abc",
    code_challenge: challenge(verifier),
    code_challenge_method: "S256",
    response_type: "code",
    resource: base + "/api/mcp",
  };
  const url = new URL(
    (
      await (
        await post("approve", { ...params, allowed: ["finance:read"] })
      ).json()
    ).url,
  );
  assert.equal(url.searchParams.get("iss"), base);
  const exchange = {
    grant_type: "authorization_code",
    client_id,
    redirect_uri: redirect,
    code: url.searchParams.get("code"),
    code_verifier: verifier,
  };
  assert.equal(
    (await post("token", { ...exchange, code_verifier: "w".repeat(48) }, true))
      .status,
    400,
  );
  const token = await (await post("token", exchange, true)).json();
  assert.equal(token.scope, "finance:read");
  assert.equal((await post("token", exchange, true)).status, 400);
  const invoke = (access, method, params = {}) =>
    mcp(
      new Request(base + "/api/mcp", {
        method: "POST",
        headers: { authorization: "Bearer " + access },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      }),
    );
  const tools = await (await invoke(token.access_token, "tools/list")).json();
  assert.deepEqual(
    tools.result.tools.map((t) => t.name),
    ["resumo_financeiro"],
  );
  assert.ok(
    (
      await (
        await invoke(token.access_token, "tools/call", { name: "resumo_ads" })
      ).json()
    ).error,
  );
  const data = await (
    await invoke(token.access_token, "tools/call", {
      name: "resumo_financeiro",
    })
  ).json();
  assert.equal(JSON.parse(data.result.content[0].text).saldo, 12);
  const refresh = {
    grant_type: "refresh_token",
    refresh_token: token.refresh_token,
    client_id,
  };
  const rotated = await (await post("token", refresh, true)).json();
  assert.ok(rotated.access_token);
  assert.equal((await post("token", refresh, true)).status, 400);
  assert.equal((await invoke(token.access_token, "ping")).status, 401);
  await post("revoke", { id: rows[0].id });
  assert.equal((await invoke(rotated.access_token, "ping")).status, 401);
});
test("campaign management requires permission and a current single-use preview", async (t) => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "http://127.0.0.1:31099";
  process.env.SUPABASE_SECRET_KEY = "test";
  const g = {
    user_id: "owner",
    provider: "meta",
    generation: "current",
    accounts: [{ id: "act_1", currency: "BRL" }],
    selected: ["act_1"],
    credential: { access: "fixture" },
    manage: false,
  };
  let intent = null,
    status = "ACTIVE",
    writes = 0;
  t.mock.method(globalThis, "fetch", async (input, init = {}) => {
    const req = new Request(input, init),
      url = new URL(req.url);
    if (url.hostname === "graph.facebook.com") {
      if (req.method === "GET" && url.pathname.endsWith("/campaigns"))
        return Response.json({
          data: [{ id: "cmp1", name: "Campanha de teste", status }],
        });
      if (req.method === "POST" && url.pathname.endsWith("/cmp1")) {
        status = new URLSearchParams(await req.text()).get("status");
        writes++;
        return Response.json({ success: true });
      }
    }
    assert.equal(url.hostname, "127.0.0.1");
    if (url.pathname === "/auth/v1/user")
      return Response.json({
        id: "owner",
        app_metadata: { pluggy_owner: true },
        identities: [],
      });
    if (url.pathname.endsWith("/ads_provider_grants"))
      return Response.json([g]);
    assert.ok(url.pathname.endsWith("/ads_provider_intents"));
    if (req.method === "POST") {
      intent = await req.json();
      return new Response(null, { status: 201 });
    }
    const match =
      intent &&
      url.searchParams.get("digest") === "eq." + intent.digest &&
      url.searchParams.get("payload") ===
        "cs." + JSON.stringify(intent.payload);
    if (match) intent = null;
    return Response.json(match ? [{ digest: "ok" }] : []);
  });
  const send = (action, body) =>
    ads(
      new Request(base + "/api/ads/meta/" + action, {
        method: "POST",
        headers: { Authorization: "Bearer fixture" },
        body: JSON.stringify({
          generation: "current",
          account: "act_1",
          campaign: "cmp1",
          ...body,
        }),
      }),
      { params: { provider: "meta", action } },
    );
  assert.equal((await send("preview")).status, 403);
  g.manage = true;
  assert.equal((await send("apply")).status, 403);
  const preview = await (await send("preview")).json();
  assert.equal(preview.desired, "PAUSED");
  assert.equal(writes, 0);
  assert.equal(
    (
      await send("apply", {
        confirmation: preview.confirmation,
        account: "foreign",
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await send("apply", {
        confirmation: preview.confirmation,
        generation: "old",
      })
    ).status,
    409,
  );
  assert.equal(
    (await send("apply", { confirmation: preview.confirmation })).status,
    200,
  );
  assert.equal(
    (await send("apply", { confirmation: preview.confirmation })).status,
    409,
  );
  assert.equal(writes, 1);
});
