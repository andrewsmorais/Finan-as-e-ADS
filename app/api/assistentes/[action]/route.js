import {
  db,
  owner,
  origin,
  random,
  hash,
  future,
  read,
  reply,
  problem,
  fail,
} from "../../../../lib/private-backend.mjs";
import { createHmac, timingSafeEqual } from "node:crypto";
import { consent, register } from "../../../../lib/assistant-auth.mjs";
function clientSecret(id) {
  const key =
    process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) fail("Configuração indisponível.", 503);
  return createHmac("sha256", key)
    .update("assistant-oauth-client-v1:" + id)
    .digest("base64url");
}
function authenticate(req, p) {
  let secret = p.client_secret,
    method = secret ? "client_secret_post" : "none";
  const header = req.headers.get("authorization");
  if (header) {
    if (secret || !header.startsWith("Basic ")) return false;
    const value = Buffer.from(header.slice(6), "base64").toString(),
      split = value.indexOf(":");
    if (split < 1) return false;
    const id = decodeURIComponent(value.slice(0, split));
    if (p.client_id && p.client_id !== id) return false;
    p.client_id = id;
    secret = decodeURIComponent(value.slice(split + 1));
    method = "client_secret_basic";
  }
  try {
    const [registered, instance, uris] = JSON.parse(
      Buffer.from(p.client_id.slice(7), "base64url"),
    );
    if (
      registered !== method ||
      register(uris, method, instance) !== p.client_id
    )
      return false;
    return (
      method === "none" ||
      timingSafeEqual(
        Buffer.from(hash(secret)),
        Buffer.from(hash(clientSecret(p.client_id))),
      )
    );
  } catch {
    return false;
  }
}
export async function POST(req, ctx) {
  try {
    const { action } = await ctx.params,
      base = origin(req),
      resource = base + "/api/mcp";
    if (action === "register") {
      const p = await req.json(),
        method = p.token_endpoint_auth_method || "client_secret_basic",
        id = register(p.redirect_uris, method, random());
      if (!id) return reply({ error: "invalid_client_metadata" }, 400);
      return reply(
        {
          client_id: id,
          redirect_uris: p.redirect_uris,
          grant_types: ["authorization_code", "refresh_token"],
          response_types: ["code"],
          token_endpoint_auth_method: method,
          ...(method !== "none" && {
            client_secret: clientSecret(id),
            client_secret_expires_at: 0,
          }),
        },
        201,
      );
    }
    const client = db(),
      table = () => client.from("assistant_connections");
    if (action === "token") {
      const p = Object.fromEntries(new URLSearchParams(await req.text()));
      if (!authenticate(req, p)) return reply({ error: "invalid_client" }, 401);
      const access = random(),
        refresh = random(),
        now = new Date().toISOString();
      const tokens = {
        access_hash: hash(access),
        refresh_hash: hash(refresh),
        code_hash: null,
        expires_at: future(3600),
        refresh_expires_at: future(30 * 86400),
      };
      if (!p.client_id || (p.resource && p.resource !== resource))
        return reply({ error: "invalid_grant" }, 400);
      let q = table()
        .update(tokens)
        .eq("client_id", p.client_id)
        .eq("resource", resource);
      if (
        p.grant_type === "authorization_code" &&
        p.code &&
        /^[A-Za-z0-9._~-]{43,128}$/.test(p.code_verifier || "") &&
        p.redirect_uri
      ) {
        q = q
          .eq("code_hash", hash(p.code))
          .eq("redirect_uri", p.redirect_uri)
          .eq("challenge", hash(p.code_verifier))
          .gt("expires_at", now);
      } else if (p.grant_type === "refresh_token" && p.refresh_token) {
        q = q
          .eq("refresh_hash", hash(p.refresh_token))
          .gt("refresh_expires_at", now);
      } else return reply({ error: "invalid_request" }, 400);
      const row = await read(q.select("scopes").maybeSingle());
      return row
        ? reply({
            access_token: access,
            token_type: "Bearer",
            expires_in: 3600,
            refresh_token: refresh,
            scope: row.scopes.join(" "),
          })
        : reply({ error: "invalid_grant" }, 400);
    }
    const uid = await owner(req, client),
      p = await req.json();
    if (action === "list")
      return reply(
        await read(
          table()
            .select("id,client_name,scopes,created_at")
            .eq("user_id", uid)
            .gt("refresh_expires_at", new Date().toISOString())
            .order("created_at", { ascending: false }),
        ),
      );
    if (action === "revoke") {
      await read(table().delete().eq("user_id", uid).eq("id", p.id));
      return reply({ ok: true });
    }
    const grant = consent(p, base);
    if (!grant || !["inspect", "approve", "deny"].includes(action))
      fail("Solicitação inválida. Reinicie a conexão no assistente.");
    if (action === "inspect") return reply(grant);
    const url = new URL(p.redirect_uri);
    url.searchParams.set("iss", base);
    url.searchParams.set("state", p.state);
    if (action === "deny") url.searchParams.set("error", "access_denied");
    else {
      const selected = grant.scopes.filter(
        (s) => Array.isArray(p.allowed) && p.allowed.includes(s),
      );
      if (!selected.length) fail("Escolha pelo menos uma permissão.");
      const code = random();
      await read(
        table().insert({
          user_id: uid,
          client_id: p.client_id,
          client_name: grant.name,
          redirect_uri: p.redirect_uri,
          resource,
          scopes: selected,
          challenge: p.code_challenge,
          code_hash: hash(code),
          expires_at: future(120),
        }),
      );
      url.searchParams.set("code", code);
    }
    return reply({ url: url.href });
  } catch (e) {
    return problem(e);
  }
}
